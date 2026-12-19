import { PollyClient, SynthesizeSpeechCommand } from "@aws-sdk/client-polly";
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { buildDriverBrief, windows, type CorridorDiff, type Lang, type VehicleProfile } from "@passshift/shared";
import { s3 } from "./s3";
import { env } from "./logger";
import { emitMetric } from "./logger";
import { digest, type EvidenceIds } from "./evidence";
import { enforceCooldown } from "./cooldown";
import { killSwitchEnabled } from "./killSwitches";
import { recordAudioMetric } from "./budget";

const polly = new PollyClient({});

export class KillSwitchError extends Error {
  override name = "KillSwitchError";
  constructor(message = "Polly speech is temporarily disabled.") {
    super(message);
  }
}

function speechOptions(lang:Lang) {
  return {VoiceId:"Aditi", Engine:"standard", LanguageCode:lang === "hi" ? "hi-IN" : "en-IN",
    OutputFormat:"mp3", TextType:"text"} as const;
}

export function audioKey(diff:CorridorDiff & Partial<EvidenceIds>,lang:Lang,scriptText:string) {
  const fingerprint = digest({decision:diff.decisionDigest ?? digest(diff),lang,voice:speechOptions(lang),scriptText});
  return ["audio",diff.mode,diff.runTimeUtc,windows[diff.slot]!.id,lang,fingerprint+".mp3"].join("/");
}

export async function audioBrief(diff: CorridorDiff & Partial<EvidenceIds>, lang: Lang, vehicle?:VehicleProfile,
  caller?:{sourceIp?:string}) {
  const Bucket = env("BUCKET_NAME");
  const scriptText = buildDriverBrief(diff,lang,vehicle);
  const s3Key = audioKey(diff,lang,scriptText);
  const existing = await s3.send(new ListObjectsV2Command({ Bucket, Prefix:s3Key, MaxKeys:1 }));
  let cacheHit = existing.Contents?.[0]?.Key === s3Key;
  emitMetric("PollyCacheHitRatio", cacheHit ? 1 : 0, "None", {language:lang});
  if (!cacheHit) {
    // Cached audio remains playable; only new synthesis is gated by the SSM kill switch.
    if (!(await killSwitchEnabled("ENABLE_POLLY"))) {
      await recordAudioMetric(false);
      throw new KillSwitchError();
    }
    if (caller) await enforceCooldown("POLLY",caller.sourceIp);
    const voice = await polly.send(new SynthesizeSpeechCommand({
      ...speechOptions(lang), Text:scriptText
    }));
    const mp3 = await voice.AudioStream?.transformToByteArray();
    if (!mp3?.length) throw new Error("Empty Polly response");
    try {
      await s3.send(new PutObjectCommand({ Bucket, Key:s3Key, Body:mp3, ContentType:"audio/mpeg", IfNoneMatch:"*" }));
    } catch (e) {
      if (!(e instanceof Error && e.name === "PreconditionFailed")) throw e;
      cacheHit = true;
    }
  }
  await recordAudioMetric(cacheHit);
  const audioUrl = await getSignedUrl(s3,new GetObjectCommand({ Bucket,Key:s3Key }),{ expiresIn:300 });
  return { audioUrl,cacheHit,s3Key,scriptText,runTimeUtc:diff.runTimeUtc,mode:diff.mode };
}
