import { ArrowRight } from "lucide-react";
import { names, revisionPath, signed, windows } from "@passshift/shared/driver";
import type { Head } from "./api";
import type { Corridor } from "./useCorridor";

export function Comparison({model,peek,setPeek}:{
  model:Corridor;peek:boolean;setPeek:(value:boolean)=>void
}) {
  const {head,choices,setSlot} = model;
  if (!head) return null;
  const count = head.comparisonRuns.length;
  const pick = peek ? choices?.single : choices?.history;
  const mispick = peek && pick!==undefined && choices?.history!==undefined && pick!==choices.history;
  const earlier=pick!==undefined && pick<model.slot;
  return <div className="compareBar">
    <div role="group" className="viewSwitch" aria-label="Forecast columns">
      <button aria-pressed={!peek} onClick={()=>setPeek(false)}>{count} {count===1?"forecast":"forecasts"}</button>
      <button aria-pressed={peek} disabled={count<2} onClick={()=>setPeek(true)}>Latest only</button>
    </div>
    {pick !== undefined && (pick!==model.slot || mispick) && <button className="pick" data-mispick={mispick} disabled={model.playingRuns} onClick={()=>setSlot(pick)}
      title={windows[pick]!.time+" IST · "+(peek ? "Latest forecast alone" : "Forecasts with history")}>
      {mispick ? "⚠ Latest only picks" : peek ? "Latest only picks" : earlier ? "Earlier option" : "Suggested"} <b>{mispick ? windows[pick]!.name : windows[pick]!.time}</b>{!peek && <ArrowRight size={14}/>}
    </button>}
  </div>;
}

export function HiddenInsight({head}:{head:Head}) {
  const path = revisionPath(head);
  const insight = path.total > Math.abs(path.net) ? path.total.toFixed(2)+" cm swing hidden" :
    path.net > 0 ? signed(path.net)+" cm surge invisible" :
    path.net < 0 ? path.net.toFixed(2)+" cm change hidden" : "Snow unchanged";
  return <div className="hiddenInsight" role="status">
    <strong>Earlier forecasts hidden</strong> · <span>{path.total>0 && names[path.index]+" "}{insight}</span>
  </div>;
}
