import { useEffect, useRef, useState } from "react";
import { canPlan, compareChoices, initialSlot, nextBoundary, windowPhase } from "@passshift/shared/driver";
import type { Mode } from "@passshift/shared";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import { execute, race, read, status, wait, type Execution, type Head, type Input } from "./api";
import { horizonDates } from "./history";

type Action = "play" | "live" | "fault" | "fence" | "race";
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
  const [initializing,setInitializing] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [age, setAge] = useState(Date.now());
  const [day,setDay] = useState(0);
  const [dated,setDated] = useState(false);
  const [horizon,setHorizon] = useState<(Head|null)[]>([]);
  const [raceStates,setRaceStates] = useState<Execution[]>([]);
  const selecting = useRef(0);
  const dates = horizonDates(age);
  const primaryDate = dates[0]!;
  const horizonDate = useRef(primaryDate);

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
    const request = ++selecting.current;
    setMode(next);
    setHorizon([]);
    setDay(0);
    setDated(false);
    setRaceStates([]);
    setSlot(0);
    setSession(undefined);
    setHead(null);
    setPublication(null);
    setTrigger(null);
    setBusy("Loading forecast");
    return guarded(async () => {
      let today:Head|null = null;
      const selectionDate = horizonDates(Date.now())[0]!;
      if (next==="LIVE") {
        horizonDate.current = selectionDate;
        const results = await Promise.allSettled(horizonDates(Date.now()).map(date=>read("LIVE",undefined,date)));
        if (request!==selecting.current) return;
        const heads = results.map(result=>result.status==="fulfilled" ? result.value : null);
        setHorizon(heads);
        today = heads[0] ?? null;
      }
      // Keep the existing date-less serving head as the fallback for today's legacy deployments.
      let verified = next==="LIVE" ? today : await read(next);
      const isDated = next==="LIVE" && !!verified;
      if (!verified && next==="LIVE") {
        const fallback = await read(next);
        if (fallback?.windowDate===selectionDate) verified = fallback;
      }
      if (request!==selecting.current) return;
      setDated(isDated);
      if (verified) changeSlot(initialSlot(verified.windows,Date.now()));
      setHead(verified);
      if (verified) setPublication(await status(verified.executionArn));
      if (next==="LIVE" && verified?.windowDate===horizonDates(Date.now())[0]) {
        setHorizon(heads=>[verified,...heads.slice(1)]);
      }
    });
  }

  function selectDay(index:number) {
    if (busy || mode!=="LIVE" || index===day) return;
    setDay(index);
    setTrigger(null);
    setPublication(null);
    setHead(null);
    setBusy("Loading forecast");
    return guarded(async()=>{
      let current = await read("LIVE",undefined,dates[index]).catch(error=>{
        if (index===0) return null;
        throw error;
      });
      const hasDatedHead = !!current;
      if (!current && index===0) {
        const fallback = await read("LIVE");
        if (fallback?.windowDate===dates[0]) current = fallback;
      }
      setDated(hasDatedHead);
      setHead(current);
      if (current) {
        changeSlot(initialSlot(current.windows,Date.now()));
        setPublication(await status(current.executionArn));
      }
    });
  }

  useEffect(() => {
    void Promise.allSettled([
      select("REPLAY"),
      document.fonts.load('600 12px "Manrope Variable"'),
      document.fonts.load('500 12px "IBM Plex Mono"')
    ]).then(()=>setInitializing(false));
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

  useEffect(()=>{
    if (mode==="LIVE" && !busy && horizonDate.current!==primaryDate) void select("LIVE");
  },[primaryDate,mode,busy]);

  // In an open tab, expire at the boundary even between freshness ticks.
  useEffect(()=>{
    if (!head || head.mode !== "LIVE") return;
    const boundary = nextBoundary(head.windows,age);
    if (boundary === undefined) return;
    const timer=setTimeout(()=>setAge(Date.now()),Math.max(0,boundary-Date.now()));
    return ()=>clearTimeout(timer);
  },[age,head]);

  function act(action: Action) {
    if (busy || ((action === "fault" || action === "fence" || action === "race") && mode !== "REPLAY")) return;
    setRaceStates([]);
    return guarded(async () => {
      setPlayingRuns(action==="play");
      const target = action === "live" ? "LIVE" : mode === "WHIPSAW" ? "WHIPSAW" : "REPLAY";
      const fresh = action === "play" || action === "race" || (action !== "live" && (!session || !head || (action === "fault" && head.isStale)));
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
        const current = await read(target,id,target==="LIVE" && dated ? dates[day] : undefined);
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
      if (action === "race") {
        await run({...request,runStep:1},"Preparing isolated predecessor");
        setBusy("Running concurrent replay writes");
        setTrigger(null);
        await wait(2200);
        const lanes = await race({...request,runStep:2},setRaceStates);
        const winner = lanes.find(lane=>lane.output?.status==="PUBLISHED");
        const loser = lanes.find(lane=>lane.output?.status==="REJECTED_CONCURRENT_HEAD");
        const current = await read("REPLAY",id);
        setHead(current);
        if (winner && loser && current?.executionArn===winner.executionArn) {
          setPublication(winner);
          setNotice("One write published. DynamoDB rejected the competing write.");
        } else {
          setNotice("The concurrent outcomes could not be verified against the published head.");
        }
        return;
      }
      if (fresh) {
        for (const step of [1, 2, 3] as const) {
          await run({ ...request, runStep: step }, "Replaying " + (target === "WHIPSAW" ? (6+step) + " Dec 5:30 AM" : cycles[step - 1]) + " IST · " + step + "/3");
          if (step < 3) await wait(1250);
        }
      }
      if (fresh && (action==="fault" || action==="fence")) await wait(2200);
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
    select, initializing, selectDay, day, dates, horizon, dated, act, execution, trigger, outcome, error, busy, notice, minutes, raceStates,
    published:head };
}
export type Corridor = ReturnType<typeof useCorridor>;
