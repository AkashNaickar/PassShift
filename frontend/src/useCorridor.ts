import { useEffect, useState } from "react";
import { canPlan, compareChoices, initialSlot, nextBoundary, windowPhase } from "@passshift/shared/driver";
import type { Mode } from "@passshift/shared";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import { execute, read, status, wait, type Execution, type Head, type Input } from "./api";

type Action = "play" | "live" | "fault" | "fence";
const cycles = ["6 Dec 5:30 PM", "6 Dec 11:30 PM", "7 Dec 5:30 AM"];

export function useCorridor() {
  const [mode, setMode] = useState<Mode>("REPLAY");
  const [slot, changeSlot] = useState(0);
  const [playingRuns, setPlayingRuns] = useState(false);
  const setSlot = (next:number) => { if (!playingRuns) changeSlot(next); };
  const [vehicle, setVehicle] = useState<VehicleProfile>("2WD");
  const [session, setSession] = useState<string>();
  const [head, setHead] = useState<Head | null>(null);
  const [publication, setPublication] = useState<Execution | null>(null);
  const [trigger, setTrigger] = useState<Execution | null>(null);
  const [busy, setBusy] = useState("Loading forecast");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [age, setAge] = useState(Date.now());

  async function guarded(task: () => Promise<void>) {
    setError("");
    setNotice("");
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read the forecast.");
    } finally {
      setPlayingRuns(false);
      setBusy("");
      setAge(Date.now());
    }
  }

  function select(next: Mode) {
    setMode(next);
    setSlot(0);
    setSession(undefined);
    setHead(null);
    setPublication(null);
    setTrigger(null);
    setBusy("Loading forecast");
    return guarded(async () => {
      const verified = await read(next);
      if (verified) setSlot(initialSlot(verified.windows,Date.now()));
      setHead(verified);
      if (verified) setPublication(await status(verified.executionArn));
    });
  }

  useEffect(() => {
    void select("REPLAY");
    const tick = () => setAge(Date.now());
    const clock = setInterval(tick, 30000);
    document.addEventListener("visibilitychange",tick);
    window.addEventListener("focus",tick);
    return () => {
      clearInterval(clock);
      document.removeEventListener("visibilitychange",tick);
      window.removeEventListener("focus",tick);
    };
  }, []);

  // In an open tab, expire at the boundary even between freshness ticks.
  useEffect(()=>{
    if (!head || head.mode !== "LIVE") return;
    const boundary = nextBoundary(head.windows,age);
    if (boundary === undefined) return;
    const timer=setTimeout(()=>setAge(Date.now()),Math.max(0,boundary-Date.now()));
    return ()=>clearTimeout(timer);
  },[age,head]);

  function act(action: Action) {
    if (busy || ((action === "fault" || action === "fence") && mode !== "REPLAY")) return;
    return guarded(async () => {
      setPlayingRuns(action==="play");
      const target = action === "live" ? "LIVE" : mode === "WHIPSAW" ? "WHIPSAW" : "REPLAY";
      const fresh = action === "play" || (action !== "live" && (!session || !head || (action === "fault" && head.isStale)));
      const id = target === "LIVE" ? undefined : fresh ? crypto.randomUUID() : session;
      const request: Input = { mode: target, ...(id ? { replayId: id } : {}) };
      if (target !== mode || fresh) {
        setHead(null);
        setPublication(null);
        setTrigger(null);
      }
      setMode(target);
      setSession(id);
      async function run(input: Input, label: string) {
        setBusy(label);
        setNotice("");
        setTrigger(null);
        const output = await execute(input, setTrigger);
        const current = await read(target, id);
        if (current && target === "LIVE" && (head?.windowDate !== current.windowDate ||
          !canPlan(current.windows[slot]!,Date.now()))) setSlot(initialSlot(current.windows,Date.now()));
        setHead(current);
        if (output.status === "REJECTED_OUT_OF_ORDER") {
          setNotice(action === "live" ? "Already current · duplicate run rejected" :
            "Older run rejected · " + output.errorCode + " · LATEST unchanged");
        } else if (output.status === "STALE_LKG") {
          setNotice("Retry limit reached · last verified forecast preserved");
        } else if (output.status === "BACKFILLED") {
          setNotice("Missing history restored · latest run unchanged");
        } else if (output.status === "PUBLISHED") {
          setNotice("Published to DynamoDB · " + current?.runTimeUtc.slice(11, 13) + "Z");
        }
      }
      if (fresh) {
        for (const step of [1, 2, 3] as const) {
          await run({ ...request, runStep: step }, "Replaying " + (target === "WHIPSAW" ? (6+step) + " Dec 5:30 AM" : cycles[step - 1]) + " IST · " + step + "/3");
          if (step < 3) await wait(1250);
        }
      }
      if (action === "fault") await run({ ...request, injectFault: "429" }, "Testing 429 retries");
      if (action === "live") await run(request, "Fetching ECMWF");
      if (action === "fence") await run({ ...request, simulateOutOfOrder: true }, "Checking fence");
    });
  }
  const minutes = head ? Math.max(0, Math.floor((age - Date.parse(head.publishedAtUtc)) / 60000)) : 0;
  // Derive the view from the original API data on every toggle. Keep the AWS record intact.
  const baseline = head?.windows[slot];
  const windows = head?.windows.map(d => head.isStale ? d : {
    ...d, ...evaluateCorridorForVehicle(d, vehicle)
  });
  const selected = windows?.[slot];
  const view = head && windows && selected ? { ...head, ...selected, windows } : head;
  const adjusted = baseline?.signal !== view?.signal;
  // An AWS task can finish successfully while DynamoDB correctly rejects its write.
  const execution = trigger ?? publication;
  const result = execution?.output?.status;
  const outcome = busy ? "RUNNING" : error ? "CHECK" :
    head?.isStale && !trigger ? "STALE_LKG" : result ??
    (execution?.status === "SUCCEEDED" ? "UNKNOWN" : execution?.status ?? "UNAVAILABLE");
  const choices = head ? compareChoices(head.windows,vehicle,age,head.isStale) : undefined;
  const phase = baseline && windowPhase(baseline,age);
  const elapsed = !!baseline && !canPlan(baseline,age);
  const remaining = head?.windows.some(d=>canPlan(d,age)) ?? false;
  return { playingRuns, choices, phase, elapsed, remaining, head:view, vehicle, setVehicle, adjusted, baseline, slot, setSlot, now:age, mode, session,
    select, act, execution, trigger, outcome, error, busy, notice, minutes };
}
export type Corridor = ReturnType<typeof useCorridor>;
