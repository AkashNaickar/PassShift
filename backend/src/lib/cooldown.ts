import { createHash } from "node:crypto";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { db, table } from "./dynamo";

export class CooldownError extends Error { override name = "CooldownError"; }

export async function enforceCooldown(scope: "INGEST" | "REPLAY" | "POLLY" | "WATCH" | "HAZARD", sourceIp?:string, now = Date.now()) {
  const ipDigest = createHash("sha256").update(sourceIp || "unattributed").digest("hex");
  const interval = scope === "REPLAY" ? 2 : scope === "POLLY" ? 5 : scope === "HAZARD" ? 8 : 10;
  const seconds = Math.floor(now / 1000);
  try {
    await db.send(new UpdateCommand({
      TableName:table(), Key:{PK:"COOLDOWN#" + scope + "#" + ipDigest, SK:"LIMIT"},
      ConditionExpression:"attribute_not_exists(allowedAt) OR allowedAt <= :now",
      UpdateExpression:"SET allowedAt = :next, expiresAt = :next",
      ExpressionAttributeValues:{":now":seconds,":next":seconds + interval}
    }));
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") throw new CooldownError();
    throw error;
  }
}
