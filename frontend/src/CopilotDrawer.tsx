import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, ChevronDown, LoaderCircle, Mic, Send, Volume2, X } from "lucide-react";
import {
  CopilotRequestSchema, VEHICLE_PROFILES, buildDeterministicCopilotResponse, corridorCheckpoint,
  formatIstClock, getScenario, parseScenarioId, type CopilotGroundTruth, type CopilotLanguage, type CopilotRequest,
  type CopilotResponse, type CorridorCheckpointId, type HourlyCorridorForecast, type ScenarioId,
  type VehicleClassId
} from "@passshift/shared";
import { submitHazardReport } from "./hazardsClient";
import "./copilot-polish.css";
import { windows } from "@passshift/shared/driver";
import { Piku, RadioRidge, type PikuMood } from "./Piku";

const apiBase = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

function prompts(hi:boolean, destination:string) {
  return hi ? [
    {label:"अभी निकलें या रुकें?",text:"क्या अभी निकलना ठीक है?"},
    {label:"कब निकलना बेहतर है?",text:"सुरंग पार करने का सबसे अच्छा समय क्या है?"},
    {label:"पोर्टल पर बर्फ़ है?",text:"साउथ पोर्टल पर कितनी बर्फ़ का अनुमान है?"},
    {label:"सोलंग में कीचड़ दर्ज करें",text:"Solang mein heavy slush hai, log kar do"}
  ] : [
    {label:"Go now or wait?",text:"Should I leave for "+destination+" in this window or wait?"},
    {label:"Best time to leave?",text:"What is the best crossing window for my vehicle?"},
    {label:"Snow at the tunnel?",text:"How much snow is forecast at South Portal?"},
    {label:"Log Solang slush hazard",text:"Solang mein heavy slush hai, log kar do"}
  ];
}

interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  response: CopilotResponse | null;
  applied: string[];
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function speechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export type CopilotForecastContext =
  | { mode: "LIVE"; date: string; slot: number; runTimeUtc?: string }
  | { mode: "REPLAY" | "WHIPSAW"; date: string; slot: number; replayId?: string; runTimeUtc?: string };

type CopilotRequestPayload = Omit<CopilotRequest, "context"> & {
  context?: CopilotForecastContext;
};

async function requestCopilot(payload: CopilotRequestPayload): Promise<CopilotResponse> {
  let failureMessage: string | undefined;
  try {
    const response = await fetch(apiBase + "/api/copilot", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(14000)
    });
    if (response.ok) {
      const data = await response.json() as Partial<CopilotResponse>;
      if (data && typeof data.reply === "string" && Array.isArray(data.clientActions) &&
        typeof data.verified === "boolean") return data as CopilotResponse;
      failureMessage = "Copilot returned an unexpected response.";
    } else {
      const body = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
      failureMessage = typeof body?.error === "string" ? body.error
        : typeof body?.message === "string" ? body.message : undefined;
    }
  } catch { /* fall through to deterministic local response */ }
  if (payload.context || !payload.scenarioId) {
    throw new Error(failureMessage ?? "Copilot could not answer.");
  }
  const forecast = getScenario(parseScenarioId(payload.scenarioId));
  const fallbackRequest: Omit<CopilotRequest, "context"> = payload;
  return buildDeterministicCopilotResponse(forecast, fallbackRequest, "DETERMINISTIC_LOCAL_FALLBACK", {
    audioUrl: null, audioS3Key: null, audioCacheHit: null, audioVoice: null
  });
}

function sourceLabel(source: CopilotResponse["source"], verified: boolean) {
  const label = source === "BEDROCK_VERIFIED" ? "Bedrock + guardrails"
    : source === "GROQ_VERIFIED" ? "Groq"
    : source === "DETERMINISTIC_FALLBACK" ? "Rule-based fallback"
    : "Rule-based local";
  return verified ? `${label} · Verified` : label;
}

function formatVisibleVerdicts(text: string) {
  return text.replace(/\bNO_GO\b/g, "NO-GO").replace(/\bNO GO\b/g, "NO-GO");
}

function hindiClearancePhrase(truth: CopilotGroundTruth): string {
  const profile = VEHICLE_PROFILES[truth.vehicleProfile];
  const rate = Math.max(0, truth.snowCmPerHr);
  const recent = Math.max(0, truth.recentSnow24hCm);
  const effectiveSnow = Number(Math.max(recent, rate * 3).toFixed(2));
  const temp = truth.tempC.toFixed(1).replace("-", "−");
  const wind = Math.max(0, truth.windKmh);
  const visibility = Math.max(0, truth.visibilityM);
  if (truth.status === "CLOSED_LIKELY") {
    if (visibility < 120) {
      return `${Math.round(visibility)} मीटर दृश्यता = व्हाइटआउट; ${profile.label} के लिए पोर्टल बंद होने की संभावना है।`;
    }
    return `${effectiveSnow.toFixed(0)} सेमी ताज़ी बर्फ = पोर्टल बंद होने की संभावना; ${profile.label} आगे नहीं बढ़ सकता।`;
  }
  if (effectiveSnow > profile.maxSnowCm && truth.blackIceRisk === "HIGH") {
    return `${effectiveSnow.toFixed(1)} सेमी ताज़ी बर्फ और ${temp}°C = हैचबैक के लिए व्हील-हब गहरी बर्फ और ब्लैक आइस; ${profile.label} की सीमा ${profile.maxSnowCm} सेमी है।`;
  }
  if (truth.blackIceRisk === "HIGH") {
    const depth = effectiveSnow > 0 ? `${effectiveSnow.toFixed(1)} सेमी बर्फ` : "0 सेमी सक्रिय बर्फ";
    const safety = profile.blackIceSafe ? "केवल चेन और 4×4" : `${profile.label} के लिए असुरक्षित`;
    return `${depth}, ${temp}°C पर रिफ्रीज़/नमी के साथ = आईने जैसी फिसलन वाली ब्लैक आइस; ${safety}।`;
  }
  if (effectiveSnow > profile.maxSnowCm) {
    const depth = effectiveSnow >= 10 ? "हैचबैक के लिए व्हील-हब गहरी" : "बंपर तक गहरी";
    return `${effectiveSnow.toFixed(1)} सेमी ताज़ी बर्फ = ${depth}; ${profile.label} की सीमा ${profile.maxSnowCm} सेमी है।`;
  }
  if (wind >= profile.maxWindKmh * 0.75) {
    return `${wind.toFixed(0)} किमी/घंटा झोंके = ${profile.label} के लिए क्रॉसविंड और उड़ती बर्फ का जोखिम (सीमा ${profile.maxWindKmh} किमी/घंटा)।`;
  }
  if (effectiveSnow > 0 || rate > 0) {
    const accumulation = rate >= 1.5 ? "तेज़ जमाव" : "हल्की परत";
    return `${Math.max(effectiveSnow, rate * 3).toFixed(1)} सेमी ताज़ी बर्फ ${temp}°C पर = ${profile.label} के लिए ${accumulation}।`;
  }
  if (truth.providerSpread === "WHIPSAW") {
    return `इस घंटे प्रदाताओं के अनुमान उलट-फेर दिखा रहे हैं; ${profile.label} को सत्यापित अपडेट की प्रतीक्षा करनी चाहिए।`;
  }
  return `0 सेमी सक्रिय बर्फ, ${temp}°C — ${profile.label} के लिए सूखा कॉरिडोर।`;
}

const HINDI_STATUS: Record<CopilotGroundTruth["status"], string> = {
  GO: "यात्रा के अनुकूल", CAUTION: "सावधानी आवश्यक", NO_GO: "यात्रा वर्जित", CLOSED_LIKELY: "बंद होने की संभावना"
};
const HINDI_ICE: Record<CopilotGroundTruth["blackIceRisk"], string> = { LOW: "कम", MODERATE: "मध्यम", HIGH: "उच्च" };
const HINDI_HAZARD: Record<string, string> = {
  BLACK_ICE: "ब्लैक आइस", HEAVY_SLUSH: "भारी स्लश", WHITEOUT: "व्हाइटआउट",
  TUNNEL_QUEUE_CLOSURE: "सुरंग में कतार या बंदी", LANDSLIDE_ROCKFALL: "भूस्खलन या पत्थर गिरना"
};
const HINDI_CONTACT: Record<string, string> = {
  "National Emergency": "राष्ट्रीय आपातकाल", "Police": "पुलिस", "Ambulance": "एम्बुलेंस",
  "Himachal Disaster / DEOC": "हिमाचल आपदा / DEOC",
  "Kullu District Emergency Ops (DEOC)": "कुल्लू जिला आपातकालीन संचालन (DEOC)",
  "SP Kullu": "कुल्लू पुलिस अधीक्षक", "SP Lahaul & Spiti (Keylong)": "लाहौल-स्पीति पुलिस अधीक्षक (केलांग)"
};

function hindiBestWindow(truth: CopilotGroundTruth) {
  const window = truth.bestWindow;
  if (!window) return undefined;
  const hours = Math.max(1, Math.round((Date.parse(window.endIso) - Date.parse(window.startIso)) / 3_600_000));
  const worst = window.worstCheckpoint ? corridorCheckpoint(window.worstCheckpoint).shortName : "कॉरिडोर";
  return {
    headline: window.hasPlanableWindow
      ? `${formatIstClock(window.startIso)}–${formatIstClock(window.endIso)} IST · ${HINDI_STATUS[window.status]}`
      : `कोई सुरक्षित विंडो नहीं · ${HINDI_STATUS[window.status]}`,
    reason: window.hasPlanableWindow
      ? window.status === "GO"
        ? `सभी छह चेकपॉइंट लगातार ${hours} घंटे यात्रा के अनुकूल रहेंगे।`
        : `पूरी अवधि यात्रा के अनुकूल नहीं; ${worst} पर ${hours} घंटे सावधानी रहेगी।`
      : `यात्रा के अनुकूल विंडो नहीं; ${worst} पर स्थिति ${HINDI_STATUS[window.status]} है।`
  };
}

export function displayCopilotText(text: string, response: CopilotResponse) {
  const visible = formatVisibleVerdicts(text);
  const truth = response.groundTruth;
  if (response.language !== "hi") return visible;
  let localized = truth?.humanEquivalent
    ? visible.split(truth.humanEquivalent).join(hindiClearancePhrase(truth))
    : visible;
  const best = hindiBestWindow(truth);
  if (truth?.bestWindow && best) {
    localized = localized.split(truth.bestWindow.headline).join(best.headline)
      .split(truth.bestWindow.reason).join(best.reason);
  }
  if (truth?.hazard) {
    const label = HINDI_HAZARD[truth.hazard.hazardType];
    if (label) localized = localized.split(truth.hazard.hazardLabel).join(label);
  }
  if (truth?.emergency) {
    for (const contact of truth.emergency.contacts) {
      const label = HINDI_CONTACT[contact.label];
      if (label) localized = localized.split(contact.label).join(label);
    }
  }
  return localized
    .replace(/\bCLOSED[_ ]LIKELY\b/g, HINDI_STATUS.CLOSED_LIKELY)
    .replace(/\bNO[_ -]GO\b/g, HINDI_STATUS.NO_GO)
    .replace(/\bCAUTION\b/g, HINDI_STATUS.CAUTION)
    .replace(/\bGO\b/g, HINDI_STATUS.GO)
    .replace(/\bHIGH\b/g, HINDI_ICE.HIGH)
    .replace(/\bMODERATE\b/g, HINDI_ICE.MODERATE)
    .replace(/\bLOW\b/g, HINDI_ICE.LOW)
    .replace(/इसे DynamoDB में सुरक्षित रूप से दर्ज किया जाएगा/g, "इसे सुरक्षित संग्रह में दर्ज किया जाएगा");
}

export function CopilotDrawer({ open, setOpen, scenarioForecast, forecastContext, contextLabel,
  traveler, route, destination, tripState, initialLanguage, vehicleClass, setVehicleClass, checkpointId, setCheckpointId, hourOffset, setHourOffset }: {
  traveler: string;
  route: string;
  destination: string;
  tripState: "GO"|"CAUTION"|"HOLD"|"STALE"|"REVIEW"|undefined;
  initialLanguage: CopilotLanguage;
  open: boolean;
  setOpen: (next: boolean) => void;
  scenarioForecast: HourlyCorridorForecast | null;
  forecastContext?: CopilotForecastContext | undefined;
  contextLabel?: string | undefined;
  vehicleClass: VehicleClassId;
  setVehicleClass: (next: VehicleClassId) => void;
  checkpointId: CorridorCheckpointId;
  setCheckpointId: (next: CorridorCheckpointId) => void;
  hourOffset: number;
  setHourOffset: (next: number) => void;
}) {
  const [language, setLanguage] = useState<CopilotLanguage>(initialLanguage);
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [listening, setListening] = useState(false);
  const [playingUrl,setPlayingUrl]=useState("");
  const audioPlaying=!!playingUrl;
  const [openTraces, setOpenTraces] = useState<Record<string, boolean>>({});
  const audioRef = useRef<HTMLAudioElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const activeContext = scenarioForecast ? undefined : forecastContext;
  const scenarioId: ScenarioId | undefined = scenarioForecast ? parseScenarioId(scenarioForecast.id) : undefined;
  const activeLabel = scenarioForecast ? scenarioForecast.label
    : contextLabel ?? (activeContext
      ? `${activeContext.mode === "LIVE" ? "Live forecast" : "Replay forecast"} · ${activeContext.date}`
      : "Forecast unavailable");
  const hi=language==="hi";
  const name=traveler==="Guest" || traveler==="Traveler" ? "" : traveler.trim().split(/\s+/)[0];
  const greeting=hi ? "नमस्ते" : "Hi";
  const mood:PikuMood=listening?"listening":audioPlaying?"speaking":pending?"thinking":query.trim()?"attentive":"idle";
  const statusText=listening ? (hi?"सुन रहा हूँ…":"Listening…") : audioPlaying ? (hi?"बोल रहा हूँ…":"Reading aloud…") :
    pending ? (hi?"जाँच रहा हूँ…":"Checking the route…") : (hi?"पीकू · पहाड़ी गाइड":"Piku · Route guide");
  const cautious=tripState==="HOLD" || tripState==="STALE" || tripState==="REVIEW";
  const intro=hi
    ? tripState==="STALE" ? "मौसम की जानकारी पुरानी है। निकलने से पहले ताज़ा खबर लें।"
      : tripState==="HOLD" ? "अभी रुकना बेहतर है। दूसरा समय देखें?"
      : tripState==="REVIEW" ? "यह समय शुरू हो चुका है। आगे का समय देखें?"
      : "कब निकलें? रास्ते का मौसम देखते हैं।"
    : tripState==="STALE" ? "The forecast is out of date. Check current conditions before leaving."
      : tripState==="HOLD" ? "I’d wait on this crossing. Want to compare later times?"
      : tripState==="REVIEW" ? "That time has already started. Let’s look at what’s next."
      : tripState==="CAUTION" ? "Let’s check what could slow you down near the tunnel."
      : "Heading to "+destination+"? Let’s check the pass before you pack.";
  const contextKey = activeContext
    ? `${activeContext.mode}|${activeContext.date}|${activeContext.slot}|${"replayId" in activeContext ? activeContext.replayId ?? "" : ""}`
    : scenarioForecast ? `scenario:${scenarioForecast.id}` : "none";

  useEffect(() => {
    setNotice("");
  }, [contextKey]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "auto" });
  }, [messages, pending]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  useEffect(()=>{
    if (!open) {
      recognitionRef.current?.stop();
      audioRef.current?.pause();
    }
  },[open]);

  useEffect(() => () => {
    try { recognitionRef.current?.stop(); } catch { /* ignore */ }
    audioRef.current?.pause();
  }, []);

  async function playAudio(url: string | null) {
    const audio = audioRef.current;
    if (!audio || !url) return;
    if (audio.src.endsWith(url) && !audio.paused) { audio.pause(); return; }
    audio.src = url;
    audio.currentTime = 0;
    try { await audio.play(); setPlayingUrl(audio.src); }
    catch { setPlayingUrl(""); }
  }

  async function send(text: string) {
    const question = text.trim();
    if (!question || pending) return;
    const userMessage: Message = { id: crypto.randomUUID(), role: "user", text: question, response: null, applied: [] };
    setMessages(current => [...current, userMessage]);
    setQuery("");
    setNotice("");
    setPending(true);
    const baseRequest = {
      query: question, language, ...(scenarioId ? { scenarioId } : {}),
      vehicleProfile: vehicleClass, checkpointId, hourOffset,
      ...(activeContext ? { context: activeContext } : {})
    };
    const payloadResult = CopilotRequestSchema.safeParse(baseRequest);
    const payload: CopilotRequestPayload = payloadResult.success
      ? { ...(payloadResult.data as Omit<CopilotRequest, "context">), ...(activeContext ? { context: activeContext } : {}) }
      : baseRequest;
    try {
      const response = await requestCopilot(payload);
      const applied: string[] = [];
      for (const action of response.clientActions) {
        if (action.type === "SET_VEHICLE_CLASS") {
          setVehicleClass(action.vehicleClass);
          applied.push(`Vehicle → ${VEHICLE_PROFILES[action.vehicleClass].label}`);
        } else if (action.type === "SELECT_CHECKPOINT") {
          setCheckpointId(action.checkpointId);
          applied.push(`Checkpoint → ${corridorCheckpoint(action.checkpointId).shortName}`);
        } else if (action.type === "SET_SCRUB_HOUR") {
          setHourOffset(action.hourOffset);
          applied.push(`Forecast hour → +${action.hourOffset}h`);
        } else if (action.type === "LOG_HAZARD_REPORT") {
          const result = await submitHazardReport(action.report);
          applied.push(`Hazard pin → ${corridorCheckpoint(result.report.checkpointId).shortName}${result.offline ? " (local replay)" : ""}`);
        }
      }
      const assistant: Message = {
        id: crypto.randomUUID(), role: "assistant", text: response.reply,
        response, applied
      };
      setMessages(current => [...current, assistant]);
      if (response.audioUrl && logRef.current?.closest("aside")?.hidden===false) await playAudio(response.audioUrl);
    } catch (error) {
      const detail = error instanceof Error ? error.message.trim() : "";
      setNotice(detail && detail !== "Copilot could not answer."
        ? `Copilot could not answer. ${detail}`
        : "Copilot could not answer. Check the question and try again.");
    } finally {
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(query);
  }

  function toggleMic() {
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* ignore */ }
      setListening(false);
      return;
    }
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      setNotice("Voice input isn't supported in this browser — type your question below.");
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.lang = language === "hi" ? "hi-IN" : "en-IN";
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = event => {
        const transcript = event.results[0]?.[0]?.transcript;
        if (transcript) setQuery(transcript);
      };
      recognition.onerror = () => setNotice("Microphone unavailable — type your question below.");
      recognition.onend = () => setListening(false);
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setNotice("");
    } catch {
      setListening(false);
      setNotice("Microphone unavailable — type your question below.");
    }
  }

  return <>
    <button type="button" className="copilotFab dispatchLauncher" aria-label={open ? "Close PassShift Dispatch" : "Open PassShift Dispatch"}
      aria-expanded={open} aria-controls="copilot-drawer" onClick={() => setOpen(!open)}>
      <Piku mood={open?mood:"idle"} size={34}/><span>Dispatch</span>
    </button>
    <aside id="copilot-drawer" className="copilotDrawer" aria-label="PassShift Dispatch" hidden={!open}>
      <header className="copilotHead">
        <div className="copilotHeadTitle">
          <Piku size={44} mood={mood}/>
          <div><h2>Dispatch</h2><small role="status">{statusText}</small></div>
        </div>
        <div className="copilotHeadActions">
          <div className="copilotLang" role="group" aria-label="Copilot response language">
            <button type="button" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>EN</button>
            <button type="button" aria-pressed={language === "hi"} onClick={() => setLanguage("hi")}>हिन्दी</button>
          </div>
          <button type="button" className="copilotClose" aria-label="Close Dispatch" title="Close Dispatch" onClick={() => setOpen(false)}><X size={18}/></button>
        </div>
      </header>
      <div className="copilotBody copilotLog" ref={logRef} aria-live="polite">
        <div className="dispatchTrip">
          <strong>{route} · {VEHICLE_PROFILES[vehicleClass].shortLabel}</strong>
          <span>{scenarioForecast?"Simulation · ":""}{activeLabel}{activeContext && " · "+windows[activeContext.slot]?.time+" IST"}</span>
        </div>
        {!messages.length && <div className="dispatchHello" lang={language}>
          <div className="dispatchScene"><RadioRidge/><Piku mood={mood==="idle" && !cautious?"hello":mood} size={94}/></div>
          <h3>{greeting}{name?", "+name:""}! {hi?"मैं पीकू हूँ।":"I’m Piku."}</h3>
          <p>{!scenarioForecast && !activeContext ? (hi?"अभी मौसम की जानकारी उपलब्ध नहीं है।":"I can’t see a forecast for this trip yet.") : intro}</p>
        </div>}
        <div className="copilotSamples" aria-label="Sample prompts">
          {prompts(hi,destination).map(sample => <button key={sample.label} type="button" disabled={pending}
            onClick={() => void send(sample.text)}>{sample.label}</button>)}
        </div>
        <div className="copilotMessages">
        {messages.map(message => {
          if (message.role === "user") return <div key={message.id} className="copilotMsg user" data-role="user">{message.text}</div>;
          const response = message.response;
          return <div key={message.id} className="copilotMsg assistant" data-role="assistant"
            data-source={response?.source ?? "UNKNOWN"} data-verified={response?.verified ?? false}>
            <div className="dispatchByline"><Piku size={28} mood={playingUrl && playingUrl===response?.audioUrl?"speaking":"idle"}/>Piku</div>
            <p lang={response?.language === "hi" ? "hi" : "en"}>
              {response ? displayCopilotText(message.text, response) : formatVisibleVerdicts(message.text)}
            </p>
            {response && <div className="copilotFooter">
              {response.verified && <span className="copilotVerified"><Check size={12} aria-hidden="true"/>Verified</span>}
              {response.audioUrl && <button type="button" className="copilotReplay"
                aria-label={playingUrl===response.audioUrl ? "Pause Audio" : "Play Audio"}
                onClick={() => void playAudio(response.audioUrl)}>
                <Volume2 size={13} aria-hidden="true"/>{playingUrl===response.audioUrl ? "Pause Audio" : "Play Audio"}
              </button>}
              <button type="button" className="copilotTraceToggle" aria-expanded={openTraces[message.id] === true}
                aria-controls={`copilot-trace-${message.id}`}
                onClick={() => {
                  setOpenTraces(current => ({ ...current, [message.id]: !current[message.id] }));
                  if (!openTraces[message.id]) requestAnimationFrame(() => {
                    const trace = document.getElementById(`copilot-trace-${message.id}`);
                    const log = logRef.current;
                    if (!trace || !log) return;
                    log.scrollBy({
                      top: trace.getBoundingClientRect().bottom - log.getBoundingClientRect().bottom + 20,
                      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
                    });
                  });
                }}>
                {hi?"जवाब का आधार":"How I checked"} <ChevronDown size={12} aria-hidden="true"/>
              </button>
            </div>}
            {response && openTraces[message.id] && <div className="copilotTrace" id={`copilot-trace-${message.id}`}>
              <div className="copilotTraceBody">
                {response.verified && <p className="copilotTraceChecks">Rules checked ✓ · Numbers verified ✓</p>}
                <div className="copilotTraceMeta">
                  <span className="copilotSource">{sourceLabel(response.source, response.verified)}</span>
                  {response.bedrockAttempt && <>
                    <span className="copilotSource">
                      Bedrock {response.bedrockAttempt.status === "THROTTLED" ? "throttled" : "unavailable"}
                      {response.source === "GROQ_VERIFIED" ? " · fell back to Groq" : ""}
                    </span>
                    <code>Attempted model · {response.bedrockAttempt.modelId}</code>
                    <code>Requested guardrail · {response.bedrockAttempt.guardrailId} · v{response.bedrockAttempt.guardrailVersion}</code>
                  </>}
                  {response.modelId && <code>Model · {response.modelId}</code>}
                  {response.guardrailId && <code>Guardrail · {response.guardrailId} · v{response.guardrailVersion}</code>}
                  <span className="copilotDetected">Detected {response.detectedLanguage} · {response.intent.replaceAll("_", " ").toLowerCase()}</span>
                </div>
                {message.applied.length > 0 && <ul className="copilotApplied">
                  {message.applied.map(action => <li key={action}><Check size={12} aria-hidden="true"/>{action}</li>)}
                </ul>}
                {response.audioUrl && <div className="copilotAudioRow">
                  <small>{response.audioVoice ?? "Polly"} · {response.audioCacheHit ? "S3 cache HIT" : "synthesized"} · {response.language === "hi" ? "हिन्दी" : "English"}</small>
                </div>}
              </div>
            </div>}
          </div>;
        })}
        {pending && <div className="copilotMsg assistant pending" role="status"><Piku mood="thinking" size={32}/>{hi?"रास्ते का मौसम देख रहा हूँ":"Checking the forecast"}<span className="dispatchBeats" aria-hidden="true"><i/><i/><i/></span></div>}
        </div>
      </div>
      {notice && <p className="copilotNotice" role="status">{notice}</p>}
      <form className="copilotForm" onSubmit={onSubmit}>
        <button type="button" className="copilotMic" aria-label="Push to talk" aria-pressed={listening}
          data-listening={listening} onClick={toggleMic}><Mic size={17} aria-hidden="true"/></button>
        <input type="text" value={query} aria-label="Ask the copilot" maxLength={600}
          placeholder={language === "hi" ? "सवाल लिखें या माइक दबाएँ…" : "Ask Piku about your trip…"}
          onChange={event => setQuery(event.target.value)} />
        <button type="submit" className="copilotSend" aria-label="Send question" disabled={pending || !query.trim()}>
          {pending ? <LoaderCircle className="spin" size={16} aria-hidden="true"/> : <Send size={16} aria-hidden="true"/>}
        </button>
      </form>
      <audio ref={audioRef} hidden preload="none"
        onPlaying={event => setPlayingUrl(event.currentTarget.src)} onPause={() => setPlayingUrl("")}
        onEnded={() => setPlayingUrl("")} onError={() => setPlayingUrl("")} />
    </aside>
  </>;
}
