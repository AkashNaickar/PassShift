import type { Metrics } from "./diff";
import type { Signal, Snapshot } from "./schema";

// Version the base forecast policy independently of UI overlays and deployment times.
export const RULES_VERSION = "corridor-1";
export const SCHEMA_VERSION = 1;
export const limits = {
  flipCm: 3, heavyCm: 4, combinedSnowCm: 2, combinedLowC: -4,
  riseCm: 1, temperatureChangeC: 3, lowC: -2, advisoryCm: 1.5
} as const;
export const twoWheelLimits = { snow:1, low:0, heavy:2.5, combined:1.5, cold:-2 } as const;

type Limits = { [K in keyof typeof limits]: number };
export type Condition = {
  metric: keyof Metrics; operator: ">=" | "<="; cutoff: number; absolute?: true;
};
type Rule = { code:string; signal:Signal; reason:string; conditions:Condition[] };

const snow = (cutoff: number): Condition => ({metric:"maxPortalSnowfallCm",operator:">=",cutoff});
const low = (cutoff: number): Condition => ({metric:"minPortalTempC",operator:"<=",cutoff});
const rise = (cutoff: number): Condition => ({metric:"maxSnowfallDeltaCm",operator:">=",cutoff});

function baseRules(rule: Limits): Rule[] {
  return [
    {code:"SNOW_JUMP",signal:"HOLD",reason:"VOLATILE FLIP",conditions:[rise(rule.flipCm)]},
    {code:"HEAVY_SNOW",signal:"HOLD",reason:"HEAVY PORTAL SNOW",conditions:[snow(rule.heavyCm)]},
    {code:"COLD_SNOW",signal:"HOLD",reason:"COLD + SNOW",conditions:[snow(rule.combinedSnowCm),low(rule.combinedLowC)]},
    {code:"SNOW_RISE",signal:"CAUTION",reason:"SHIFTING",conditions:[rise(rule.riseCm)]},
    {code:"TEMP_CHANGE",signal:"CAUTION",reason:"SHIFTING",conditions:[
      {metric:"tempDeltaC",operator:">=",cutoff:rule.temperatureChangeC,absolute:true}
    ]},
    {code:"PORTAL_COLD",signal:"CAUTION",reason:"SUB-ZERO",conditions:[low(rule.lowC)]},
    {code:"PORTAL_SNOW",signal:"CAUTION",reason:"SNOW ADVISORY",conditions:[snow(rule.advisoryCm)]}
  ];
}

const twoWheelRules: Rule[] = [
  {code:"2WD_HEAVY_SNOW",signal:"HOLD",reason:"PORTAL SNOW",conditions:[snow(twoWheelLimits.heavy)]},
  {code:"2WD_COLD_SNOW",signal:"HOLD",reason:"COLD + SNOW",conditions:[snow(twoWheelLimits.combined),low(twoWheelLimits.cold)]},
  {code:"2WD_SNOW",signal:"CAUTION",reason:"PORTAL SNOW",conditions:[snow(twoWheelLimits.snow)]},
  {code:"2WD_COLD",signal:"CAUTION",reason:"COLD AIR",conditions:[low(twoWheelLimits.low)]}
];
const valueFor = (m: Metrics, c: Condition) => c.absolute ? Math.abs(m[c.metric]) : m[c.metric];
const reached = (m: Metrics, c: Condition) => {
  const value = valueFor(m, c);
  return c.operator === ">=" ? value >= c.cutoff : value <= c.cutoff;
};
const matching = (m: Metrics, rules: Rule[]) => rules.filter(r => r.conditions.every(c => reached(m, c)));
export const matchedTwoWheelRule = (m: Metrics) => matching(m, twoWheelRules)[0];

// Snow-only thresholds shown by the distance-to-flip gauge. 2WD rules tighten both limits.
export function portalSnowThresholds(profile: "2WD" | "4X4") {
  return profile === "2WD"
    ? { caution: twoWheelLimits.snow, hold: twoWheelLimits.heavy }
    : { caution: limits.advisoryCm, hold: limits.heavyCm };
}

export const isVolatileFlip = (m:Metrics) => m.maxSnowfallDeltaCm >= limits.flipCm;
export const isShifting = (m:Metrics) =>
  m.maxSnowfallDeltaCm >= limits.riseCm || Math.abs(m.tempDeltaC) >= limits.temperatureChangeC;

// First match sets the primary explanation. Retain every other matching rule as evidence.
export function evaluateRules(m: Metrics, thresholds: Limits = limits) {
  const {maxPortalSnowfallCm:snow, minPortalTempC:air} = m;
  if (![snow, air, m.tempDeltaC, m.maxSnowfallDeltaCm].every(Number.isFinite) || snow < 0)
    throw new Error("Invalid metrics");
  const matches = matching(m, baseRules(thresholds)).map(({code, signal, reason, conditions}) =>
    ({code, signal, reason, metrics:conditions.map(c => c.metric)}));
  const first = matches[0];
  return {signal:first?.signal ?? "GO", reason:first?.reason ?? "STABLE", matches};
}

export function thresholdMargins(m: Metrics, profile: "2WD" | "4X4") {
  const rules = profile === "2WD" ? [...baseRules(limits), ...twoWheelRules] : baseRules(limits);
  return rules.map(({code, signal, conditions}) => ({
    code, signal,
    active: conditions.every(c => reached(m, c)),
    conditions: conditions.map(c => {
      const value = valueFor(m, c);
      const clearance = c.operator === ">=" ? c.cutoff - value : value - c.cutoff;
      return {...c, value, clearance:Number(clearance.toPrecision(12)), reached:reached(m, c),
        unit:c.metric === "minPortalTempC" || c.metric === "tempDeltaC" ? "°C" as const : "cm" as const};
    })
  }));
}

type ThresholdMargin = ReturnType<typeof thresholdMargins>[number];
const metricNames: Record<keyof Metrics, string> = {
  maxPortalSnowfallCm:"portal snow", maxSnowfallDeltaCm:"snow revision",
  minPortalTempC:"portal air", tempDeltaC:"temperature revision magnitude"
};

export function formatThresholdMargin(margin: ThresholdMargin) {
  const conditions = margin.active ? margin.conditions : margin.conditions.filter(c => !c.reached);
  const details = conditions.map(condition => {
    const {metric, cutoff, operator, unit, clearance} = condition;
    const decimal = (value: number) => String(value).replace("-", "−");
    const format = (value: number) => decimal(value) + (unit === "cm" ? " " : "") + unit;
    const boundary = metricNames[metric] + (operator === ">=" ? " ≥ " : " ≤ ") + format(cutoff);
    return margin.active ? boundary : format(clearance) + " to " + boundary;
  });
  return margin.signal + " · " + (margin.active ? "At or beyond " : "") + details.join(" and ");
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
