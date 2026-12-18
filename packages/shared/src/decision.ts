import type { Metrics } from "./diff";
import type { Signal, Snapshot } from "./schema";

// Version the base forecast policy independently of UI overlays and deployment times.
export const RULES_VERSION = "corridor-1";
export const SCHEMA_VERSION = 1;
export const limits = {
  flipCm: 3, heavyCm: 4, combinedSnowCm: 2, combinedLowC: -4,
  riseCm: 1, temperatureChangeC: 3, lowC: -2, advisoryCm: 1.5
} as const;

export const isVolatileFlip = (m:Metrics) => m.maxSnowfallDeltaCm >= limits.flipCm;
export const isShifting = (m:Metrics) =>
  m.maxSnowfallDeltaCm >= limits.riseCm || Math.abs(m.tempDeltaC) >= limits.temperatureChangeC;

// First match sets the primary explanation. Retain every other matching rule as evidence.
export function evaluateRules(m: Metrics) {
  const {maxPortalSnowfallCm:snow, minPortalTempC:air} = m;
  if (![snow, air, m.tempDeltaC, m.maxSnowfallDeltaCm].every(Number.isFinite) || snow < 0)
    throw new Error("Invalid metrics");
  const matches: {code:string; signal:Signal; reason:string; metrics:(keyof Metrics)[]}[] = [];
  if (isVolatileFlip(m)) matches.push({code:"SNOW_JUMP",signal:"HOLD",reason:"VOLATILE FLIP",metrics:["maxSnowfallDeltaCm"]});
  if (snow >= limits.heavyCm) matches.push({code:"HEAVY_SNOW",signal:"HOLD",reason:"HEAVY PORTAL SNOW",metrics:["maxPortalSnowfallCm"]});
  if (snow >= limits.combinedSnowCm && air <= limits.combinedLowC)
    matches.push({code:"COLD_SNOW",signal:"HOLD",reason:"COLD + SNOW",metrics:["maxPortalSnowfallCm","minPortalTempC"]});
  if (m.maxSnowfallDeltaCm >= limits.riseCm)
    matches.push({code:"SNOW_RISE",signal:"CAUTION",reason:"SHIFTING",metrics:["maxSnowfallDeltaCm"]});
  if (Math.abs(m.tempDeltaC) >= limits.temperatureChangeC)
    matches.push({code:"TEMP_CHANGE",signal:"CAUTION",reason:"SHIFTING",metrics:["tempDeltaC"]});
  if (air <= limits.lowC) matches.push({code:"PORTAL_COLD",signal:"CAUTION",reason:"SUB-ZERO",metrics:["minPortalTempC"]});
  if (snow >= limits.advisoryCm) matches.push({code:"PORTAL_SNOW",signal:"CAUTION",reason:"SNOW ADVISORY",metrics:["maxPortalSnowfallCm"]});
  const first = matches[0];
  return {signal:first?.signal ?? "GO", reason:first?.reason ?? "STABLE", matches};
}

type Check = Snapshot["checkpoints"][number] & { snowfallDeltaCm:number|null; tempDeltaC:number|null };

export function decisionEvidence(metrics: Metrics, points: Check[], runs: readonly Snapshot[]) {
  const policy = evaluateRules(metrics);
  const portals = points.slice(2,4);
  const ids = (rows:Check[]) => rows.map(point => point.id);
  const support = {
    maxPortalSnowfallCm: ids(portals.filter(p => p.snowfallCm === metrics.maxPortalSnowfallCm)),
    minPortalTempC: ids(portals.filter(p => p.tempC === metrics.minPortalTempC)),
    maxSnowfallDeltaCm: ids(points.filter(p => p.snowfallDeltaCm === metrics.maxSnowfallDeltaCm)),
    tempDeltaC: ids(points.filter(p => p.tempDeltaC === metrics.tempDeltaC))
  };
  return {
    schemaVersion:SCHEMA_VERSION, rulesVersion:RULES_VERSION, thresholds:limits,
    primaryRule:policy.matches[0]?.code ?? "BELOW_THRESHOLDS",
    history:runs.length === 1 ? "SINGLE_RUN" : "COMPARABLE",
    triggers:policy.matches, support
  };
}
