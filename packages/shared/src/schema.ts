import { z } from "zod";

export const Mode = z.enum(["LIVE", "REPLAY", "WHIPSAW"]);
export type Mode = z.infer<typeof Mode>;
export const Signal = z.enum(["GO", "CAUTION", "HOLD"]);
export type Signal = z.infer<typeof Signal>;
export const Fault = z.enum(["NONE", "429", "TIMEOUT"]);
export const ReplayId = z.uuidv4();
export const TargetDate = z.iso.date();
export const Trigger = z.strictObject({
  mode: Mode,
  replayId: ReplayId.optional(),
  runStep: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  injectFault: Fault.default("NONE"),
  race: z.boolean().optional(),
  simulateOutOfOrder: z.boolean().default(false)
}).refine(t => t.mode !== "LIVE" || (t.runStep === undefined && t.replayId === undefined),
  "LIVE cannot select a replay step or session")
  .refine(t => !(t.simulateOutOfOrder && t.injectFault !== "NONE"), "Choose one proof at a time")
  .refine(t => !t.race || (t.mode === "REPLAY" && !!t.replayId &&
    t.injectFault === "NONE" && !t.simulateOutOfOrder), "Race requires an isolated REPLAY session");
export type Trigger = z.infer<typeof Trigger>;

export const CheckpointId = z.enum(["manali", "solang", "south", "north", "sissu"]);
const Hour = z.strictObject({
  snow: z.number().nonnegative(), air: z.number(), gust: z.number().nonnegative()
});
export const Reading = z.strictObject({
  id: CheckpointId,
  hours: z.tuple([Hour, Hour, Hour]),
  grid: z.tuple([z.number(), z.number()]),
  modelGrid: z.strictObject({
    latitude: z.number(), longitude: z.number(), elevationM: z.number(),
    roadMinusGridM: z.number(), sharedWith: z.array(CheckpointId)
  }).optional(),
  snowfallCm: z.number().nonnegative(),
  tempC: z.number(),
  blackIceRisk: z.boolean(),
  sharesGridWith: z.literal("north_portal").optional(),
  gustKmh: z.number().nonnegative()
});
export type Reading = z.infer<typeof Reading>;
export const RunTime = z.iso.datetime({ precision: 0 });
export const Snapshot = z.strictObject({
  mode: Mode,
  runTimeUtc: RunTime,
  slot: z.number().int().min(0).max(3),
  windowDate: z.iso.date(),
  checkpoints: z.tuple([Reading, Reading, Reading, Reading, Reading])
    .refine(rows => rows.every((row, i) => row.id === CheckpointId.options[i]),
      "Expected Manali, Solang, South, North and Sissu in order")
});
export type Snapshot = z.infer<typeof Snapshot>;
