import { useEffect, useRef, useState } from "react";
import { canPlan, compareChoices, initialSlot, nextBoundary, windowPhase } from "@passshift/shared/driver";
import type { Mode } from "@passshift/shared";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import { execute, race, read, status, wait, type Execution, type Head, type Input } from "./api";
import { horizonDates } from "./history";
import { chooseLiveDay, chooseLiveSlot } from "./liveSelection";
import { createForecastRecovery, needsForecastRecovery, type ForecastRecovery } from "./forecastRecovery";
import type { CorridorSelection } from "./tripContext";

type Action = "play" | "live" | "fault" | "fence" | "race";
const cycles = ["6 Dec 5:30 PM", "6 Dec 11:30 PM", "7 Dec 5:30 AM"];

export function useCorridor(initial:CorridorSelection = {}) {
  const [mode, setMode] = useState<Mode>(initial.mode ?? "LIVE");
  const [slot, changeSlot] = useState(0);
  const [playingRuns, setPlayingRuns] = useState(false);
  const setSlot = (next:number) => { if (!playingRuns) changeSlot(next); };
  const [vehicle, setVehicle] = useState<VehicleProfile>(initial.vehicle ?? "2WD");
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
  const autoDay = useRef(initial.autoDay ?? initial.slot === undefined);
  const dates = horizonDates(age);
  const primaryDate = dates[0]!;
  const horizonDate = useRef(primaryDate);
  const recoveryKey = mode === "LIVE" ? dates[day] ?? "" : mode;

  async function guarded(task: () => Promise<void>, request = ++selecting.current) {
    setError("");
    setNotice("");
    try {
      await task();
    } catch (err) {
      if (request===selecting.current) setError(err instanceof Error ? err.message : "Unable to read the forecast.");
    } finally {
      if (request===selecting.current) {
        setPlayingRuns(false);
        setBusy("");
        setAge(Date.now());
      }
    }
  }

  function selectionSlot(current:Head, requested?:number) {
    return requested!==undefined && current.windows.some(window=>window.slot===requested) ? requested : initialSlot(current.windows,Date.now());
  }

  function select(next: Mode, requested:CorridorSelection = {}, retry=false) {
    const request = ++selecting.current;
    const availableDates = horizonDates(Date.now());
    const requestedDay = next==="LIVE" ? availableDates.indexOf(requested.date ?? "") : 0;
    const nextDay = Math.max(0,requestedDay);
    // Implicit defaults and stored preferences resolve to an available day. Explicit shared
    // links (with a slot) and saved-trip resumes set autoDay=false to preserve their selection.
    const autoLive = next==="LIVE" && (requested.autoDay ?? requested.slot===undefined);
    if (next==="LIVE") autoDay.current = autoLive;
    const same = retry && next===mode && nextDay===day && head?.windowDate===requested.date;
    setMode(next);
    setDay(nextDay);
    if (!same) {
      setHorizon([]);
      setDated(false);
      setRaceStates([]);
      changeSlot(requested.slot ?? 0);
      setSession(undefined);
      setHead(null);
      setPublication(null);
    }
    setTrigger(null);
    setBusy("Loading forecast");
    return guarded(async () => {
      let verified: Head | null;
      let isDated = false;
      if (next==="LIVE") {
        horizonDate.current = availableDates[0]!;
        const results = await Promise.allSettled(availableDates.map(date=>read("LIVE",undefined,date)));
        if (request!==selecting.current) return;
        const heads = results.map((result,index)=>result.status==="fulfilled" && result.value?.windowDate===availableDates[index] ? result.value : null);
        let choice = chooseLiveDay(heads,nextDay,autoLive,Date.now());
        if (!choice.head && choice.day===0) {
          const fallback = await read("LIVE").catch(()=>null);
          if (fallback?.windowDate===availableDates[0]) {
            heads[0]=fallback;
            choice = chooseLiveDay(heads,nextDay,autoLive,Date.now());
          }
        }
        if (request!==selecting.current) return;
        verified = choice.head;
        const targetDay = choice.day;
        isDated = !!verified;
        const rejected = results[targetDay];
        if (!verified && rejected?.status==="rejected") {
          heads[targetDay]=same ? head : null;
          setHorizon(heads);
          setDay(targetDay);
          throw rejected.reason;
        }
        heads[targetDay]=verified;
        setHorizon(heads);
        setDay(targetDay);
        if (verified) {
          const requestedSlot = requestedDay>=0 && !choice.substituted ? requested.slot : undefined;
          setDated(isDated);
          setHead(verified);
          changeSlot(chooseLiveSlot(verified,requestedSlot,autoLive,Date.now()));
          const evidence=await status(verified.executionArn);
          if (request===selecting.current) {
            setPublication(evidence);
            if (requestedDay<0 && requested.date) setNotice("Saved date is outside the forecast horizon. Review the available forecast.");
          }
          return;
        }
      } else {
        verified = await read(next,retry ? session : undefined);
      }
      if (request!==selecting.current) return;
      setDated(isDated);
      setHead(verified);
      if (verified) {
        changeSlot(selectionSlot(verified,requested.slot));
        const evidence=await status(verified.executionArn);
        if (request===selecting.current) setPublication(evidence);
      } else {
        setPublication(null);
        setError("No verified forecast is available for this date. Retry the forecast request.");
      }
      if (next==="LIVE" && requestedDay<0 && requested.date) setNotice("Saved date is outside the forecast horizon. Review the available forecast.");
    }, request);
  }

  function selectDay(index:number) {
    if (busy || mode!=="LIVE" || index===day || !dates[index]) return;
    const request=++selecting.current;
    autoDay.current=false;
    const requestedSlot=slot;
    setDay(index);
    setTrigger(null);
    setPublication(null);
    setHead(null);
    setDated(false);
    setBusy("Loading forecast");
    return guarded(async()=>{
      let current = await read("LIVE",undefined,dates[index]).catch(error=>{
        if (index===0) return null;
        if (request===selecting.current) setHorizon(heads=>dates.map((_,i)=>i===index ? null : heads[i] ?? null));
        throw error;
      });
      if (current?.windowDate!==dates[index]) current=null;
      const hasDatedHead = !!current;
      if (!current && index===0) {
        const fallback = await read("LIVE");
        if (fallback?.windowDate===dates[0]) current = fallback;
      }
      if (request!==selecting.current) return;
      setDated(hasDatedHead);
      setHead(current);
      setHorizon(heads=>dates.map((_,i)=>i===index ? current : heads[i] ?? null));
      if (current) {
        changeSlot(selectionSlot(current,requestedSlot));
        const evidence=await status(current.executionArn);
        if (request===selecting.current) setPublication(evidence);
      } else setError("No verified forecast is available for this date. Retry the forecast request.");
    },request);
  }

  function retry() {
    const date=mode==="LIVE" ? dates[day] : head?.windowDate;
    if (!busy) return select(mode,{...(date ? {date} : {}),slot,autoDay:autoDay.current},true);
  }

  const retryRef = useRef(retry);
  retryRef.current = retry;
  const recoveryRef = useRef<ForecastRecovery | null>(null);

  useEffect(() => {
    const recovery = createForecastRecovery({
      retry: () => retryRef.current(),
      now: () => Date.now(),
      isVisible: () => document.visibilityState !== "hidden",
      isOnline: () => navigator.onLine !== false
    });
    recoveryRef.current = recovery;
    const check = () => recovery.check();
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      document.removeEventListener("visibilitychange", check);
      if (recoveryRef.current === recovery) recoveryRef.current = null;
      recovery.dispose();
    };
  }, []);

  useEffect(() => {
    recoveryRef.current?.update({
      active: needsForecastRecovery(mode, !initializing, head),
      key: recoveryKey,
      busy: !!busy
    });
  }, [mode, initializing, head, busy, recoveryKey]);

  useEffect(() => {
    void Promise.allSettled([
      select(initial.mode ?? "LIVE",initial),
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
      // Keep the previous published context until the new context has a verified head.
      async function run(input: Input, label: string) {
        setBusy(label);
        setNotice("");
        setTrigger(null);
        const output = await execute(input, setTrigger);
        let current = await read(target,id,target==="LIVE" && dated ? dates[day] : undefined);
        if (target==="LIVE" && (!current || current.windowDate!==dates[day])) current=await read("LIVE",undefined,dates[day]);
        if (!current || target==="LIVE" && current.windowDate!==dates[day]) throw new Error("Publication completed but the selected forecast is unavailable. Retry the forecast request.");
        setMode(target);
        setSession(id);
        setHead(current);
        if (target==="LIVE" && current.windowDate===dates[day] && !dated) {
          const dateHead=await read("LIVE",undefined,dates[day]).catch(()=>null);
          setDated(dateHead?.executionArn===current.executionArn);
        }
        if (current.executionArn!==head?.executionArn) setPublication(null);
        if (target==="LIVE") {
          setHorizon(heads=>dates.map((_,i)=>i===day ? current : heads[i] ?? null));
          if (head?.windowDate!==current.windowDate || !current.windows[slot] ||
            !canPlan(current.windows[slot]!,Date.now())) changeSlot(initialSlot(current.windows,Date.now()));
        }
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
        if (current) setHead(current);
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
  const view = head && windows && selected ? { ...head, ...selected, windows } : null;
  const adjusted = !!baseline && baseline.signal !== view?.signal;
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
    select, retry, initializing, selectDay, day, dates, horizon, dated, act, execution, trigger, outcome, error, busy, notice, minutes, raceStates,
    published:head };
}
export type Corridor = ReturnType<typeof useCorridor>;
