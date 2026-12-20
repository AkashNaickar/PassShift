import { z } from "zod";
import {
  CORRIDOR_CHECKPOINTS, CORRIDOR_ORDER, EMERGENCY_CONTACTS, FUEL_WARNINGS, VEHICLE_PROFILES, corridorCheckpoint,
  type CorridorCheckpointId, type VehicleClassId
} from "./constants";
import {
  STATUS_SEVERITY, blackIceRiskFor, evaluateCheckpointRisk, findHourPoint, formatIstClock, formatIstRange,
  hourIso, worstStatus,
  type BestCrossingWindow, type BlackIceRisk, type CheckpointStatus, type HourCorridorRisk,
  type ProviderSpread
} from "./rules";
import type { HourlyCorridorForecast, HourlyCorridorPoint } from "./types";
import { visibilityReported } from "./copilotForecast";
import {
  HAZARD_TTL_SECONDS, HAZARD_TYPE_LABELS, HazardCheckpointId, type HazardType
} from "./hazards";
import { SCENARIO_IDS, type ScenarioId } from "./scenarios";
import { VEHICLE_PROFILE_IDS } from "./constants";

export type CopilotLanguage = "en" | "hi";
export type DetectedLanguage = "en" | "hi" | "hinglish";
export type CopilotIntentType = "CHECK_CROSSING" | "FIND_BEST_WINDOW" | "LOG_HAZARD_REPORT" | "EMERGENCY_INFO";

export interface CopilotIntent {
  type: CopilotIntentType;
  detectedLanguage: DetectedLanguage;
  vehicleProfile: VehicleClassId;
  checkpointId: CorridorCheckpointId;
  hourOffset: number;
  hazardType: HazardType | null;
  hazardNote: string | null;
}

export type CopilotClientAction =
  | { type: "SET_VEHICLE_CLASS"; vehicleClass: VehicleClassId }
  | { type: "SELECT_CHECKPOINT"; checkpointId: CorridorCheckpointId }
  | { type: "SET_SCRUB_HOUR"; hourOffset: number }
  | { type: "LOG_HAZARD_REPORT"; report: { checkpointId: CorridorCheckpointId; hazardType: HazardType; note?: string } };

export interface CopilotGroundTruth {
  intent: CopilotIntentType;
  detectedLanguage: DetectedLanguage;
  scenarioId: string;
  scenarioLabel: string;
  language: CopilotLanguage;
  vehicleProfile: VehicleClassId;
  vehicleLabel: string;
  checkpointId: CorridorCheckpointId;
  checkpointName: string;
  checkpointShortName: string;
  checkpointElevationM: number;
  checkpointKm: number;
  hourOffset: number;
  timeIst: string;
  status: CheckpointStatus;
  corridorWorstStatus: CheckpointStatus;
  blackIceRisk: BlackIceRisk;
  providerSpread: ProviderSpread;
  snowCmPerHr: number;
  recentSnow24hCm: number;
  tempC: number;
  windKmh: number;
  visibilityM: number;
  /** False when the source snapshot does not report visibility (live heads). */
  visibilityAvailable?: boolean;
  /** True when the asked checkpoint is absent from the loaded snapshot (for example Dhundi on LIVE). */
  checkpointUnavailable?: boolean;
  /** Number of checkpoints actually reported by the source forecast. */
  reportedCheckpointCount?: number;
  /** Actual 3-hour portal snow accumulation for this window (max across reported portals), matching the hero. */
  portalSnowAccumulationCm?: number;
  /** Actual 3-hour snow accumulation at the asked checkpoint for this window. */
  windowSnowAccumulationCm?: number;
  humanEquivalent: string;
  bestWindow: {
    status: CheckpointStatus;
    headline: string;
    reason: string;
    hasPlanableWindow: boolean;
    startIso: string;
    endIso: string;
    startHourOffset: number;
    worstCheckpoint: CorridorCheckpointId | null;
  } | null;
  emergency: {
    contacts: { label: string; number: string }[];
    fuelWarning: string;
  } | null;
  hazard: {
    checkpointId: CorridorCheckpointId;
    checkpointName: string;
    hazardType: HazardType;
    hazardLabel: string;
    note: string | null;
    ttlHours: number;
  } | null;
  clientActions: CopilotClientAction[];
}

const checkpointAliases: Record<CorridorCheckpointId, RegExp> = {
  manali: /manali|मनाली/i,
  solang: /solang|सोलंग/i,
  dhundi: /dhundi|ढुंडी|ढुण्डी/i,
  south_portal: /\bsouth(?:\s+portal)?\b|दक्षिणी\s*पोर्टल|साउथ\s*पोर्टल/i,
  north_portal: /\bnorth(?:\s+portal)?\b|उत्तरी\s*पोर्टल|नॉर्थ\s*पोर्टल/i,
  sissu: /sissu|सिस्सू/i
};

function detectLanguage(text: string): DetectedLanguage {
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  const markers = text.toLowerCase().match(/\b(kya|kal|subah|shaam|raat|dopahar|mein|hai|hoon|sakta|sakte|karo|kar do|se|ka|ki|ko|kitna|kaisa|batao|wala|wale)\b/g);
  return (markers?.length ?? 0) >= 2 ? "hinglish" : "en";
}

function parseVehicle(text: string, fallback: VehicleClassId): VehicleClassId {
  const lower = text.toLowerCase();
  if (/chains|chain\b|चेन|awd/.test(lower) && !/taxi|bolero|gypsy/.test(lower)) return "AWD_4X4_CHAINS";
  if (/local\s*taxi|taxi|bolero|gypsy|टैक्सी/.test(lower)) return "LOCAL_TAXI_4X4";
  if (/hatchback|hatch\b|alto|swift|wagon|हैचबैक/.test(lower)) return "2WD_HATCHBACK";
  if (/suv|creta|scorpio|brezza/.test(lower)) return "2WD_SUV";
  if (/4\s*[x×]\s*4|four[\s-]?wheel/.test(lower)) return "AWD_4X4_CHAINS";
  return fallback;
}

function parseCheckpoint(text: string, fallback: CorridorCheckpointId): CorridorCheckpointId {
  // When a route mentions both ends ("Manali to Sissu", "सोलंग से सिस्सू"), the destination is the last match.
  let chosen: CorridorCheckpointId | null = null;
  let furthest = -1;
  for (const point of CORRIDOR_CHECKPOINTS) {
    const match = checkpointAliases[point.id].exec(text);
    if (match && match.index >= furthest) { furthest = match.index; chosen = point.id; }
  }
  return chosen ?? fallback;
}

function parseHourOffset(text: string, fallback: number): number {
  const lower = text.toLowerCase();
  const tomorrow = /\bkal\b|tomorrow|कल/.test(lower);
  let base: number | null = null;
  const explicitWithSuffix = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje|बजे)/i.exec(lower);
  const explicitClock = /\b(\d{1,2}):(\d{2})\b/.exec(lower);
  let hours: number | null = null;
  let minutes = 0;
  let suffix = "";
  if (explicitWithSuffix) {
    hours = Number(explicitWithSuffix[1]);
    minutes = Number(explicitWithSuffix[2] ?? "0");
    suffix = (explicitWithSuffix[3] ?? "").toLowerCase();
  } else if (explicitClock) {
    hours = Number(explicitClock[1]);
    minutes = Number(explicitClock[2]);
  }
  if (hours !== null && Number.isFinite(hours) && hours <= 23 && minutes <= 59) {
    if (suffix === "pm" && hours < 12) hours += 12;
    if (suffix === "am" && hours === 12) hours = 0;
    let diff = hours * 60 + minutes - 330; // IST minutes after the 05:30 base
    if (diff < -24 * 60) diff += 1440 * 2;
    base = Math.round(diff / 60);
  }
  if (base === null) {
    if (/subah|morning|सुबह/.test(lower)) base = 2;
    else if (/dopahar|afternoon|दोपहर/.test(lower)) base = 8;
    else if (/shaam|evening|शाम/.test(lower)) base = 12;
    else if (/raat|night|रात/.test(lower)) base = 16;
  }
  let offset = base ?? (tomorrow ? fallback + 24 : fallback);
  if (base !== null && tomorrow) offset += 24;
  if (tomorrow && base === null) offset = Math.min(35, fallback + 24);
  if (offset < 0) offset += 24;
  return Math.max(0, Math.min(35, Math.round(offset)));
}

function parseHazardType(text: string): HazardType {
  const lower = text.toLowerCase();
  if (/black\s*ice|काली\s*बर्फ|ब्लैक\s*आइस/.test(lower)) return "BLACK_ICE";
  if (/heavy\s*slush|slush|स्लश|कीचड़/.test(lower)) return "HEAVY_SLUSH";
  if (/whiteout|white\s*out|zero\s*visibility|व्हाइटआउट/.test(lower)) return "WHITEOUT";
  if (/queue|closure|closed|jam|blocked|बंद|कतार/.test(lower)) return "TUNNEL_QUEUE_CLOSURE";
  if (/landslide|rockfall|भूस्खलन|पत्थर/.test(lower)) return "LANDSLIDE_ROCKFALL";
  return "HEAVY_SLUSH";
}

function parseNote(text: string): string | null {
  const match = /(?:note|टिप्पणी)\s*[:-]\s*(.+)$/i.exec(text);
  if (!match?.[1]) return null;
  const note = match[1].trim().slice(0, 240);
  return note.length ? note : null;
}

export function parseCopilotIntent(query: string, defaults: {
  vehicleProfile: VehicleClassId; checkpointId: CorridorCheckpointId; hourOffset: number;
}): CopilotIntent {
  const text = query.trim();
  const detectedLanguage = detectLanguage(text);
  const vehicleProfile = parseVehicle(text, defaults.vehicleProfile);
  const checkpointId = parseCheckpoint(text, defaults.checkpointId);
  const hourOffset = parseHourOffset(text, defaults.hourOffset);
  const hazardMention = /black\s*ice|slush|whiteout|queue|closure|landslide|rockfall|स्लश|कीचड़|बर्फ|पत्थर/i.test(text);
  const logCommand = /\b(log|report|register|mark|file)\b|darj|दर्ज|रिपोर्ट|लॉग|(?:kar|कर)\s*(?:do|दो)|karo|daal\s*do|डाल\s*दो/i.test(text);
  let type: CopilotIntentType = "CHECK_CROSSING";
  if (logCommand && hazardMention) type = "LOG_HAZARD_REPORT";
  else if (/emergency|sos|ambulance|police|helpline|fuel|petrol|tandi|aapda|आपात|एम्बुलेंस|पुलिस|ईंधन|पेट्रोल|मदद/i.test(text)) type = "EMERGENCY_INFO";
  else if (/\b(best|when|kab|window|safe\s+time|which\s+time)\b|कब|सबसे\s*अच्छा|कौन\s*सा\s*समय/i.test(text)) type = "FIND_BEST_WINDOW";
  return {
    type, detectedLanguage, vehicleProfile, checkpointId, hourOffset,
    hazardType: type === "LOG_HAZARD_REPORT" ? parseHazardType(text) : null,
    hazardNote: type === "LOG_HAZARD_REPORT" ? parseNote(text) : null
  };
}

function availableCheckpointIds(forecast: HourlyCorridorForecast): CorridorCheckpointId[] {
  const present = new Set(forecast.hours.map(point => point.checkpointId));
  return CORRIDOR_ORDER.filter(id => present.has(id));
}

// These two helpers mirror the rules.ts corridor evaluation but only consider checkpoints
// actually reported by the forecast. Published LIVE heads omit Dhundi, so this avoids
// throwing or inventing numbers for it. Behavior for six-checkpoint scenarios is identical.
function evaluateCorridorHourForCheckpoints(forecast: HourlyCorridorForecast, hourOffset: number,
  vehicleClass: VehicleClassId, checkpointIds: readonly CorridorCheckpointId[]): HourCorridorRisk {
  const roundedHour = Math.round(hourOffset);
  if (!checkpointIds.length) throw new Error("Forecast has no corridor checkpoints");
  const checkpoints = checkpointIds.map(checkpointId => {
    const point = findHourPoint(forecast, checkpointId, roundedHour);
    return { checkpointId, point, risk: evaluateCheckpointRisk(point, vehicleClass) };
  });
  let worst = checkpoints[0]!;
  for (const item of checkpoints) {
    if (STATUS_SEVERITY[item.risk.status] > STATUS_SEVERITY[worst.risk.status] ||
      (item.risk.status === worst.risk.status && item.point.snowCmPerHr > worst.point.snowCmPerHr)) worst = item;
  }
  const iceRank: Record<BlackIceRisk, number> = { LOW: 0, MODERATE: 1, HIGH: 2 };
  const worstIce = checkpoints.reduce<BlackIceRisk>((worstIce, item) =>
    iceRank[item.risk.blackIceRisk] > iceRank[worstIce] ? item.risk.blackIceRisk : worstIce, "LOW");
  const spreadRank: Record<ProviderSpread, number> = { AGREE: 0, DIVERGENT: 1, WHIPSAW: 2 };
  const worstSpread = checkpoints.reduce<ProviderSpread>((worstSpread, item) =>
    spreadRank[item.risk.providerSpreadScore] > spreadRank[worstSpread] ? item.risk.providerSpreadScore : worstSpread, "AGREE");
  return {
    hourOffset: roundedHour, timeIso: hourIso(forecast.baseTimeIso, roundedHour),
    checkpoints, worstStatus: worst.risk.status, worstCheckpoint: worst.checkpointId,
    blackIceRisk: worstIce, providerSpreadScore: worstSpread
  };
}

function computeBestCrossingWindowForCheckpoints(forecast: HourlyCorridorForecast,
  vehicleClass: VehicleClassId, checkpointIds: readonly CorridorCheckpointId[], forwardHours = 36): BestCrossingWindow {
  const maxOffset = forecast.hours.reduce((max, point) => Math.max(max, point.hourOffset), 0);
  const horizon = Math.max(1, Math.min(forwardHours, Math.floor(maxOffset) + 1));
  const hours = Array.from({ length: horizon }, (_, hourOffset) => hourOffset);
  const evaluations = hours.map(hourOffset =>
    evaluateCorridorHourForCheckpoints(forecast, hourOffset, vehicleClass, checkpointIds));
  const worstByHour = evaluations.map(item => STATUS_SEVERITY[item.worstStatus]);

  function longestSegment(predicate: (hourOffset: number) => boolean) {
    let best: { start: number; end: number } | null = null;
    let start = -1;
    for (let i = 0; i <= hours.length; i++) {
      const ok = i < hours.length && predicate(hours[i]!);
      if (ok && start < 0) start = i;
      if (!ok && start >= 0) {
        const end = i - 1;
        if (!best || end - start > best.end - best.start) best = { start, end };
        start = -1;
      }
    }
    return best as { start: number; end: number } | null;
  }

  const goSegment = longestSegment(hour => worstByHour[hour] === 0);
  const cautionSegment = longestSegment(hour => worstByHour[hour] === 1);
  let segment: { start: number; end: number } | null = goSegment ?? cautionSegment;
  let status: CheckpointStatus = goSegment ? "GO" : cautionSegment ? "CAUTION" : "NO_GO";
  if (!segment) {
    const minimum = Math.min(...worstByHour);
    segment = longestSegment(hour => worstByHour[hour] === minimum);
    const evaluation = evaluations[segment!.start];
    status = evaluation?.worstStatus ?? "CLOSED_LIKELY";
  }
  const chosen = segment!;
  const windowEvals = evaluations.slice(chosen.start, chosen.end + 1);
  const startHourOffset = chosen.start;
  const endHourOffset = chosen.end + 1;
  const startIso = hourIso(forecast.baseTimeIso, startHourOffset);
  const endIso = hourIso(forecast.baseTimeIso, endHourOffset);
  const windowWorst = worstStatus(windowEvals.map(item => item.worstStatus));

  const counts = new Map<CorridorCheckpointId, { count: number; snow: number }>();
  for (const evaluation of windowEvals) {
    for (const item of evaluation.checkpoints) {
      if (item.risk.status !== windowWorst) continue;
      const current = counts.get(item.checkpointId) ?? { count: 0, snow: 0 };
      current.count += 1;
      current.snow = Math.max(current.snow, item.point.snowCmPerHr);
      counts.set(item.checkpointId, current);
    }
  }
  let worstCheckpoint: CorridorCheckpointId | null = null;
  if (counts.size) {
    const ranked = [...counts.entries()].sort((a, b) => b[1].count - a[1].count || b[1].snow - a[1].snow);
    worstCheckpoint = ranked[0]![0];
  }
  const spreadRank: Record<ProviderSpread, number> = { AGREE: 0, DIVERGENT: 1, WHIPSAW: 2 };
  const providerAgreement = windowEvals.reduce<ProviderSpread>((worstSpread, evaluation) =>
    spreadRank[evaluation.providerSpreadScore] > spreadRank[worstSpread] ? evaluation.providerSpreadScore : worstSpread, "AGREE");
  const anyHighIce = windowEvals.some(evaluation => evaluation.blackIceRisk === "HIGH");
  const anyLowVisibility = windowEvals.some(evaluation =>
    Math.min(...evaluation.checkpoints.map(item => item.point.visibilityM)) < 500);
  const confidence = Math.max(0, Math.min(1, Number((1
    - (providerAgreement === "WHIPSAW" ? 0.3 : providerAgreement === "DIVERGENT" ? 0.15 : 0)
    - (anyHighIce ? 0.2 : 0)
    - (anyLowVisibility ? 0.1 : 0)
    - (status === "CAUTION" ? 0.15 : status === "NO_GO" ? 0.35 : status === "CLOSED_LIKELY" ? 0.5 : 0)).toFixed(2))));

  const planable = status === "GO" || status === "CAUTION";
  const checkpointLabel = worstCheckpoint ? corridorCheckpoint(worstCheckpoint).shortName : null;
  const countLabel = checkpointIds.length === 6 ? "All six checkpoints" : `All ${checkpointIds.length} reported checkpoints`;
  const reason = planable
    ? status === "GO"
      ? `${countLabel} stay GO for ${endHourOffset - startHourOffset} consecutive hours.`
      : `No full GO window; caution at ${checkpointLabel ?? "the corridor"} for ${endHourOffset - startHourOffset} consecutive hours.`
    : `No GO or CAUTION corridor window; ${checkpointLabel ?? "portals"} reaches ${windowWorst}. Check official advisories.`;
  return {
    status: planable ? status : windowWorst,
    startIso, endIso, startHourOffset, endHourOffset,
    headline: planable ? `${formatIstRange(startIso, endIso)} IST · ${status.replace("_", "-")}`
      : `No safe window · ${windowWorst.replace("_", " ")}`,
    reason, worstCheckpoint, confidence, providerAgreement, hasPlanableWindow: planable
  };
}

export function buildCopilotGroundTruth(forecast: HourlyCorridorForecast, intent: CopilotIntent,
  language: CopilotLanguage): CopilotGroundTruth {
  const available = availableCheckpointIds(forecast);
  if (!available.length) throw new Error("Forecast has no corridor checkpoints");
  const visibilityAvailable = visibilityReported(forecast);
  const hourRisk = evaluateCorridorHourForCheckpoints(forecast, intent.hourOffset, intent.vehicleProfile, available);
  const checkpointAvailable = available.includes(intent.checkpointId);
  const best = checkpointAvailable
    ? computeBestCrossingWindowForCheckpoints(forecast, intent.vehicleProfile, available)
    : null;
  const pointInfo = corridorCheckpoint(intent.checkpointId);
  const profile = VEHICLE_PROFILES[intent.vehicleProfile];
  const timeIst = formatIstClock(hourIso(forecast.baseTimeIso, intent.hourOffset));
  const actions: CopilotClientAction[] = [
    { type: "SET_VEHICLE_CLASS", vehicleClass: intent.vehicleProfile },
    { type: "SELECT_CHECKPOINT", checkpointId: intent.checkpointId }
  ];
  if (intent.type === "FIND_BEST_WINDOW" && best) {
    actions.push({ type: "SET_SCRUB_HOUR", hourOffset: best.startHourOffset });
    if (best.worstCheckpoint) actions.push({ type: "SELECT_CHECKPOINT", checkpointId: best.worstCheckpoint });
  } else {
    actions.push({ type: "SET_SCRUB_HOUR", hourOffset: intent.hourOffset });
  }
  if (intent.type === "LOG_HAZARD_REPORT" && intent.hazardType) {
    actions.push({
      type: "LOG_HAZARD_REPORT",
      report: {
        checkpointId: intent.checkpointId, hazardType: intent.hazardType,
        ...(intent.hazardNote ? { note: intent.hazardNote } : {})
      }
    });
  }
  const emergency = intent.type === "EMERGENCY_INFO" ? {
    contacts: EMERGENCY_CONTACTS.map(contact => ({ label: contact.label, number: contact.number })),
    fuelWarning: FUEL_WARNINGS.join(" ")
  } : null;
  const hazard = intent.type === "LOG_HAZARD_REPORT" && intent.hazardType ? {
    checkpointId: intent.checkpointId, checkpointName: pointInfo.name,
    hazardType: intent.hazardType, hazardLabel: HAZARD_TYPE_LABELS[intent.hazardType],
    note: intent.hazardNote, ttlHours: HAZARD_TTL_SECONDS / 3600
  } : null;

  if (!checkpointAvailable) {
    // Never invent weather for a checkpoint the snapshot does not report (Dhundi on LIVE).
    return {
      intent: intent.type, detectedLanguage: intent.detectedLanguage,
      scenarioId: forecast.id, scenarioLabel: forecast.label, language,
      vehicleProfile: intent.vehicleProfile, vehicleLabel: profile.label,
      checkpointId: intent.checkpointId, checkpointName: pointInfo.name,
      checkpointShortName: pointInfo.shortName, checkpointElevationM: pointInfo.elevationM,
      checkpointKm: pointInfo.km, hourOffset: intent.hourOffset, timeIst,
      status: hourRisk.worstStatus, corridorWorstStatus: hourRisk.worstStatus,
      blackIceRisk: hourRisk.blackIceRisk, providerSpread: hourRisk.providerSpreadScore,
      snowCmPerHr: 0, recentSnow24hCm: 0, tempC: 0, windKmh: 0, visibilityM: 0,
      humanEquivalent: `${pointInfo.name} is not reported in this forecast snapshot.`,
      bestWindow: null, emergency, hazard, clientActions: actions,
      visibilityAvailable, checkpointUnavailable: true, reportedCheckpointCount: available.length
    };
  }

  const point: HourlyCorridorPoint = findHourPoint(forecast, intent.checkpointId, intent.hourOffset);
  const risk = evaluateCheckpointRisk(point, intent.vehicleProfile);
  const bestWindow = best!;
  return {
    intent: intent.type,
    detectedLanguage: intent.detectedLanguage,
    scenarioId: forecast.id,
    scenarioLabel: forecast.label,
    language,
    vehicleProfile: intent.vehicleProfile,
    vehicleLabel: profile.label,
    checkpointId: intent.checkpointId,
    checkpointName: pointInfo.name,
    checkpointShortName: pointInfo.shortName,
    checkpointElevationM: pointInfo.elevationM,
    checkpointKm: pointInfo.km,
    hourOffset: intent.hourOffset,
    timeIst,
    status: risk.status,
    corridorWorstStatus: hourRisk.worstStatus,
    blackIceRisk: blackIceRiskFor(point),
    providerSpread: risk.providerSpreadScore,
    snowCmPerHr: point.snowCmPerHr,
    recentSnow24hCm: point.recentSnow24hCm,
    tempC: point.tempC,
    windKmh: point.windKmh,
    visibilityM: point.visibilityM,
    visibilityAvailable,
    reportedCheckpointCount: available.length,
    humanEquivalent: risk.humanEquivalent,
    bestWindow: {
      status: bestWindow.status, headline: bestWindow.headline, reason: bestWindow.reason,
      hasPlanableWindow: bestWindow.hasPlanableWindow, startIso: bestWindow.startIso, endIso: bestWindow.endIso,
      startHourOffset: bestWindow.startHourOffset, worstCheckpoint: bestWindow.worstCheckpoint
    },
    emergency,
    hazard,
    clientActions: actions
  };
}

const fixed1 = (value: number) => value.toFixed(1).replace("-", "−");
const fixed2 = (value: number) => value.toFixed(2).replace("-", "−");

const HINDI_STATUS_LABEL: Record<CheckpointStatus, string> = {
  GO: "यात्रा के अनुकूल",
  CAUTION: "सावधानी आवश्यक",
  NO_GO: "यात्रा वर्जित",
  CLOSED_LIKELY: "बंद होने की संभावना"
};
const HINDI_ICE_RISK: Record<BlackIceRisk, string> = { LOW: "कम", MODERATE: "मध्यम", HIGH: "उच्च" };
const HINDI_HAZARD_LABEL: Record<HazardType, string> = {
  BLACK_ICE: "ब्लैक आइस",
  HEAVY_SLUSH: "भारी स्लश",
  WHITEOUT: "व्हाइटआउट",
  TUNNEL_QUEUE_CLOSURE: "सुरंग में कतार या बंदी",
  LANDSLIDE_ROCKFALL: "भूस्खलन या पत्थर गिरना"
};
const HINDI_CONTACT_LABEL: Record<string, string> = {
  "National Emergency": "राष्ट्रीय आपातकाल",
  "Police": "पुलिस",
  "Ambulance": "एम्बुलेंस",
  "Himachal Disaster / DEOC": "हिमाचल आपदा / DEOC",
  "Kullu District Emergency Ops (DEOC)": "कुल्लू जिला आपातकालीन संचालन (DEOC)",
  "SP Kullu": "कुल्लू पुलिस अधीक्षक",
  "SP Lahaul & Spiti (Keylong)": "लाहौल-स्पीति पुलिस अधीक्षक (केलांग)"
};

function hindiBestWindow(window: NonNullable<CopilotGroundTruth["bestWindow"]>, checkpointCount = 6) {
  const hours = Math.max(1, Math.round((Date.parse(window.endIso) - Date.parse(window.startIso)) / 3_600_000));
  const worst = window.worstCheckpoint ? corridorCheckpoint(window.worstCheckpoint).shortName : "कॉरिडोर";
  const checkpointLabel = checkpointCount === 6
    ? "सभी छह चेकपॉइंट"
    : `सभी ${checkpointCount} रिपोर्ट किए गए चेकपॉइंट`;
  const headline = window.hasPlanableWindow
    ? `${formatIstClock(window.startIso)}–${formatIstClock(window.endIso)} IST · ${HINDI_STATUS_LABEL[window.status]}`
    : `कोई सुरक्षित विंडो नहीं · ${HINDI_STATUS_LABEL[window.status]}`;
  const reason = window.hasPlanableWindow
    ? window.status === "GO"
      ? `${checkpointLabel} लगातार ${hours} घंटे यात्रा के अनुकूल रहेंगे।`
      : `पूरी अवधि यात्रा के अनुकूल नहीं; ${worst} पर ${hours} घंटे सावधानी रहेगी।`
    : `यात्रा के अनुकूल विंडो नहीं; ${worst} पर स्थिति ${HINDI_STATUS_LABEL[window.status]} है।`;
  return { headline, reason };
}

function unavailableCheckpointReply(truth: CopilotGroundTruth): string {
  if (truth.language === "hi") {
    return truth.checkpointId === "dhundi"
      ? "ढुंडी केवल सिम्युलेटेड परिदृश्य पूर्वानुमानों में उपलब्ध है, इस प्रकाशित स्नैपशॉट में नहीं। इस स्नैपशॉट में मनाली, सोलंग, साउथ पोर्टल, नॉर्थ पोर्टल और सिस्सू शामिल हैं; इनमें से किसी चेकपॉइंट के बारे में पूछें।"
      : `${truth.checkpointName} इस पूर्वानुमान स्नैपशॉट में शामिल नहीं है।`;
  }
  return truth.checkpointId === "dhundi"
    ? "Dhundi is only available in simulated scenario forecasts, not in this published snapshot. This snapshot covers Manali, Solang, South Portal, North Portal and Sissu; ask about one of those checkpoints."
    : `${truth.checkpointName} is not reported in this forecast snapshot.`;
}

export function copilotTemplateReply(truth: CopilotGroundTruth): string {
  if (truth.language === "hi") {
    if (truth.intent === "EMERGENCY_INFO" && truth.emergency) {
      const numbers = truth.emergency.contacts
        .map(contact => `${HINDI_CONTACT_LABEL[contact.label] ?? contact.label} ${contact.number}`).join(", ");
      return `आपातकालीन संपर्क: ${numbers}. मनाली के बाद लाहौल की ओर अगला ईंधन पंप तांडी है, जो नॉर्थ पोर्टल से लगभग 35 किमी आगे है। स्थानीय प्रशासन और पुलिस की सलाह जाँचें।`;
    }
    if (truth.intent === "LOG_HAZARD_REPORT" && truth.hazard) {
      return `${truth.hazard.checkpointName} पर ${HINDI_HAZARD_LABEL[truth.hazard.hazardType]} की फील्ड रिपोर्ट दर्ज करने के लिए तैयार है। रिपोर्ट ${truth.hazard.ttlHours} घंटे तक रहेगी और सुरक्षित रूप से दर्ज की जाएगी। यह मौसम की आधिकारिक पुष्टि नहीं है।`;
    }
    if (truth.checkpointUnavailable) return unavailableCheckpointReply(truth);
    if (truth.intent === "FIND_BEST_WINDOW" && truth.bestWindow) {
      const best = hindiBestWindow(truth.bestWindow, truth.reportedCheckpointCount ?? 6);
      return `${truth.vehicleLabel} के लिए सबसे अच्छा विंडो: ${best.headline}. ${best.reason} सबसे कम तापमान ${truth.checkpointName} पर ${fixed1(truth.tempC)}°C और हवा ${Math.round(truth.windKmh)} किमी/घंटा है। निकलने से पहले आधिकारिक सड़क सूचना जाँचें।`;
    }
    const visibilityClause = truth.visibilityAvailable === false
      ? "दृश्यता इस लाइव स्नैपशॉट में दर्ज नहीं है"
      : `दृश्यता ${Math.round(truth.visibilityM)} मीटर है`;
    return `${truth.checkpointName} पर ${truth.vehicleLabel} के लिए स्थिति ${HINDI_STATUS_LABEL[truth.status]} है (${truth.timeIst} IST)। बर्फबारी ${fixed2(truth.snowCmPerHr)} सेमी/घंटा, तापमान ${fixed1(truth.tempC)}°C, हवा ${Math.round(truth.windKmh)} किमी/घंटा और ${visibilityClause}। ब्लैक आइस जोखिम ${HINDI_ICE_RISK[truth.blackIceRisk]} है। ${truth.humanEquivalent} आधिकारिक सड़क सलाह जाँचें।`;
  }
  if (truth.intent === "EMERGENCY_INFO" && truth.emergency) {
    const numbers = truth.emergency.contacts.map(contact => `${contact.label} ${contact.number}`).join(", ");
    return `Emergency contacts: ${numbers}. After Manali, the next fuel on the Lahaul side is Tandi, about 35 km past North Portal. Check district road status and police advisories.`;
  }
  if (truth.intent === "LOG_HAZARD_REPORT" && truth.hazard) {
    return `Hazard report ready for ${truth.hazard.checkpointName}: ${truth.hazard.hazardLabel}. It is stored with a ${truth.hazard.ttlHours}-hour TTL and will appear as a field pin on the corridor map. This is a community field report, not an official road status.`;
  }
  if (truth.checkpointUnavailable) return unavailableCheckpointReply(truth);
  if (truth.intent === "FIND_BEST_WINDOW" && truth.bestWindow) {
    return `Best crossing window for ${truth.vehicleLabel}: ${truth.bestWindow.headline}. ${truth.bestWindow.reason} Corridor low at ${truth.checkpointName} is ${fixed1(truth.tempC)}°C with wind ${Math.round(truth.windKmh)} km/h. Check official advisories before departure.`;
  }
  const weatherSentence = truth.visibilityAvailable === false
    ? `${truth.checkpointName} at ${truth.timeIst} IST is ${truth.status.replace("_", " ")} for ${truth.vehicleLabel}. Snowfall ${fixed2(truth.snowCmPerHr)} cm/hr, temperature ${fixed1(truth.tempC)}°C, wind ${Math.round(truth.windKmh)} km/h. Visibility not reported in live snapshot.`
    : `${truth.checkpointName} at ${truth.timeIst} IST is ${truth.status.replace("_", " ")} for ${truth.vehicleLabel}. Snowfall ${fixed2(truth.snowCmPerHr)} cm/hr, temperature ${fixed1(truth.tempC)}°C, wind ${Math.round(truth.windKmh)} km/h, visibility ${Math.round(truth.visibilityM)} m.`;
  return `${weatherSentence} Black ice risk is ${truth.blackIceRisk}; providers ${truth.providerSpread}. ${truth.humanEquivalent} Check official road advisories before departure.`;
}

// ---------------------------------------------------------------------------
// Stage 3 — deterministic numeric & verdict verifier
// ---------------------------------------------------------------------------

const devanagariDigits: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9"
};

function normalizeDigits(text: string) {
  return text.replace(/[०-९]/g, digit => devanagariDigits[digit] ?? digit);
}

function numericTokens(text: string): string[] {
  return normalizeDigits(text).match(/(?:(?<![0-9A-Za-z])[-−])?\d[\d,]*(?:\.\d+)?/g) ?? [];
}

function addStringNumbers(value: string, allowed: Set<number>) {
  for (const token of numericTokens(value)) {
    const parsed = Number(token.replace(/[−,]/g, m => m === "," ? "" : "-"));
    if (Number.isFinite(parsed)) allowed.add(parsed);
  }
}

export function allowedNumbersFromGroundTruth(groundTruth: unknown): Set<number> {
  const allowed = new Set<number>();
  function visit(value: unknown, depth = 0) {
    if (depth > 8 || value === null || value === undefined) return;
    if (typeof value === "number") {
      if (Number.isFinite(value)) {
        allowed.add(value);
        if (value < 0) allowed.add(Math.abs(value));
        allowed.add(Math.round(value));
        allowed.add(Number(value.toFixed(1)));
        allowed.add(Number(value.toFixed(2)));
      }
      return;
    }
    if (typeof value === "string") { addStringNumbers(value, allowed); return; }
    if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1)); return; }
    if (typeof value === "object") Object.values(value as Record<string, unknown>).forEach(item => visit(item, depth + 1));
  }
  visit(groundTruth);
  return allowed;
}

function valueFromToken(token: string) {
  return Number(token.replace(/[−,]/g, m => m === "," ? "" : "-"));
}

const impededPositivePatterns: RegExp[] = [
  /\b(?:is|are|it's|it is)\s+safe\s+to\s+(?:drive|travel|cross|go)\b/i,
  /\bsafe\s+to\s+(?:drive|travel|cross|go)\b/i,
  /\b(?:you|we|one)\s+can\s+(?:drive|travel|cross|go|proceed)\b/i,
  /\bgo\s+ahead\b/i,
  /\ball\s+clear\b/i,
  /\bno\s+(?:risk|problem|danger|hazard)\b/i,
  /\b(?:fine|okay|ok)\s+to\s+(?:drive|travel|cross|go)\b/i,
  /\bja\s+sakta\s+(?:hai|ho)\b/i,
  /\bja\s+sakte\s+(?:hain|ho)\b/i,
  /\bsafe\s+hai\b/i,
  /कोई\s+खतरा\s+नहीं/i,
  /जा\s+सकते\s+हैं/i,
  /जा\s+सकता\s+है/i,
  /सुरक्षित\s+है(?:ं)?/i
];
const negationBefore = /(?:not|never|cannot|can't|can\s+not|don't|do\s+not|unsafe|नहीं|मत|no)\s*$/i;
const goNegativePatterns: RegExp[] = [
  /\bnot\s+safe\b/i, /\bunsafe\b/i, /\bdo\s+not\s+(?:drive|travel|cross)\b/i,
  /\bdon't\s+(?:drive|travel|cross)\b/i, /\bavoid\s+(?:driving|travel|travelling|traveling|crossing)\b/i,
  /\bno[- ]?go\b/i, /\bdo\s+not\s+enter\b/i, /\bclosed\s+likely\b/i,
  /सुरक्षित\s+नहीं/i, /मत\s+जाएं/i, /खतरनाक/i
];

function hasUnnegated(text: string, patterns: RegExp[]) {
  for (const pattern of patterns) {
    const flags = pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g";
    const regex = new RegExp(pattern.source, flags);
    for (let found = regex.exec(text); found !== null; found = regex.exec(text)) {
      const start = found.index;
      const before = text.slice(Math.max(0, start - 26), start);
      if (!negationBefore.test(before)) return true;
      if (regex.lastIndex === found.index) regex.lastIndex++;
    }
  }
  return false;
}

export interface CopilotVerification {
  verified: boolean;
  reasons: string[];
  disallowedNumbers: number[];
  polarityViolation: boolean;
  allowedNumbers: number[];
}

export function verifyCopilotOutput(llmText: string, groundTruth: unknown): CopilotVerification {
  const reasons: string[] = [];
  const allowed = allowedNumbersFromGroundTruth(groundTruth);
  const disallowed = new Set<number>();
  const text = typeof llmText === "string" ? llmText.trim() : "";
  if (!text) reasons.push("empty response");
  for (const token of numericTokens(text)) {
    const value = valueFromToken(token);
    if (!Number.isFinite(value) || !allowed.has(value)) disallowed.add(value);
  }
  const status = (groundTruth as { status?: unknown } | null)?.status;
  let polarityViolation = false;
  if (status === "NO_GO" || status === "CLOSED_LIKELY" || status === "HOLD") {
    if (hasUnnegated(text, impededPositivePatterns)) {
      polarityViolation = true;
      reasons.push("positive safety phrasing contradicts " + status);
    }
  } else if (status === "GO" || status === "CAUTION") {
    if (hasUnnegated(text, goNegativePatterns)) {
      polarityViolation = true;
      reasons.push("negative safety phrasing contradicts " + status);
    }
  }
  if (disallowed.size) reasons.push("numbers not present in ground truth: " + [...disallowed].join(", "));
  return {
    verified: reasons.length === 0, reasons,
    disallowedNumbers: [...disallowed], polarityViolation,
    allowedNumbers: [...allowed].sort((a, b) => a - b)
  };
}

export const COPILOT_SOURCES = ["BEDROCK_VERIFIED", "GROQ_VERIFIED", "DETERMINISTIC_FALLBACK", "DETERMINISTIC_LOCAL_FALLBACK"] as const;
export type CopilotSource = typeof COPILOT_SOURCES[number];

export const CopilotForecastContextSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("LIVE"),
    date: z.iso.date(),
    slot: z.number().int().min(0).max(3),
    runTimeUtc: z.string().optional()
  }),
  z.strictObject({
    mode: z.enum(["REPLAY", "WHIPSAW"]),
    date: z.iso.date(),
    slot: z.number().int().min(0).max(3),
    replayId: z.uuid().optional(),
    runTimeUtc: z.string().optional()
  })
]);
export type CopilotForecastContext = z.infer<typeof CopilotForecastContextSchema>;

export const CopilotRequestSchema = z.strictObject({
  query: z.string().trim().min(2).max(600),
  language: z.enum(["en", "hi"]).optional(),
  scenarioId: z.enum(SCENARIO_IDS).optional(),
  context: CopilotForecastContextSchema.optional(),
  vehicleProfile: z.enum(VEHICLE_PROFILE_IDS).optional(),
  checkpointId: HazardCheckpointId.optional(),
  hourOffset: z.number().int().min(0).max(35).optional()
});
export type CopilotRequest = z.infer<typeof CopilotRequestSchema>;

export type CopilotBedrockAttemptStatus = "THROTTLED" | "UNAVAILABLE";

/** Request-local record of a real Bedrock Converse call that failed before fallback. */
export interface CopilotBedrockAttempt {
  status: CopilotBedrockAttemptStatus;
  modelId: string;
  guardrailId: string;
  guardrailVersion: string;
}

export interface CopilotResponse {
  reply: string;
  language: CopilotLanguage;
  detectedLanguage: DetectedLanguage;
  intent: CopilotIntentType;
  verified: boolean;
  source: CopilotSource;
  /** Actual phrasing model used for a verified LLM reply; null for deterministic fallback. */
  modelId?: string | null;
  /** Bedrock guardrail applied to a verified Bedrock reply; null for Groq/deterministic. */
  guardrailId?: string | null;
  /** Bedrock guardrail version applied to a verified Bedrock reply; null for Groq/deterministic. */
  guardrailVersion?: string | null;
  /** Present only when a real Bedrock Converse call failed and fallback was considered. */
  bedrockAttempt?: CopilotBedrockAttempt;
  verification: CopilotVerification;
  groundTruth: CopilotGroundTruth;
  clientActions: CopilotClientAction[];
  audioUrl: string | null;
  audioS3Key: string | null;
  audioCacheHit: boolean | null;
  audioVoice: string | null;
}

export interface CopilotDeterministicResult {
  intent: CopilotIntent;
  groundTruth: CopilotGroundTruth;
  reply: string;
  verification: CopilotVerification;
}

export function resolveCopilotDeterministic(forecast: HourlyCorridorForecast, query: string, options: {
  language?: CopilotLanguage;
  vehicleProfile?: VehicleClassId;
  checkpointId?: CorridorCheckpointId;
  hourOffset?: number;
} = {}): CopilotDeterministicResult {
  const defaults = {
    vehicleProfile: options.vehicleProfile ?? ("AWD_4X4_CHAINS" as VehicleClassId),
    checkpointId: options.checkpointId ?? ("south_portal" as CorridorCheckpointId),
    hourOffset: options.hourOffset ?? 0
  };
  const intent = parseCopilotIntent(query, defaults);
  const language = options.language ?? (intent.detectedLanguage === "hi" ? "hi" : "en");
  const groundTruth = buildCopilotGroundTruth(forecast, intent, language);
  const reply = copilotTemplateReply(groundTruth);
  const verification = verifyCopilotOutput(reply, groundTruth);
  return { intent, groundTruth, reply, verification };
}

/** Convenience so local fallbacks and tests share one response shape. */
export function buildDeterministicCopilotResponse(forecast: HourlyCorridorForecast, request: CopilotRequest,
  source: CopilotSource = "DETERMINISTIC_FALLBACK",
  audio: { audioUrl?: string | null; audioS3Key?: string | null; audioCacheHit?: boolean | null; audioVoice?: string | null } = {}): CopilotResponse {
  const options: Parameters<typeof resolveCopilotDeterministic>[2] = {};
  if (request.language !== undefined) options.language = request.language;
  if (request.vehicleProfile !== undefined) options.vehicleProfile = request.vehicleProfile;
  if (request.checkpointId !== undefined) options.checkpointId = request.checkpointId;
  if (request.hourOffset !== undefined) options.hourOffset = request.hourOffset;
  const result = resolveCopilotDeterministic(forecast, request.query, options);
  return {
    reply: result.reply, language: result.groundTruth.language,
    detectedLanguage: result.intent.detectedLanguage, intent: result.intent.type,
    verified: result.verification.verified, source,
    modelId: null, guardrailId: null, guardrailVersion: null,
    verification: result.verification, groundTruth: result.groundTruth,
    clientActions: result.groundTruth.clientActions,
    audioUrl: audio.audioUrl ?? null,
    audioS3Key: audio.audioS3Key ?? null,
    audioCacheHit: audio.audioCacheHit ?? null,
    audioVoice: audio.audioVoice ?? null
  };
}

export function parseScenarioId(value: string | undefined | null): ScenarioId {
  return SCENARIO_IDS.includes(value as ScenarioId) ? value as ScenarioId : "FORECAST_WHIPSAW";
}
