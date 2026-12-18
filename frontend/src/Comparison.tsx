import { ArrowRight } from "lucide-react";
import { revisionPath, signed, windows } from "@passshift/shared/driver";
import type { Head } from "./api";
import type { Corridor } from "./useCorridor";

export function Comparison({model,peek,setPeek}:{
  model:Corridor;peek:boolean;setPeek:(value:boolean)=>void
}) {
  const {head,choices,setSlot} = model;
  if (!head) return null;
  const count = head.comparisonRuns.length;
  const pick = peek ? choices?.single : choices?.history;
  return <div className="compareBar">
    <div role="group" className="viewSwitch" aria-label="Forecast columns">
      <button aria-pressed={!peek} onClick={()=>setPeek(false)}>{count} {count===1?"run":"runs"}</button>
      <button aria-pressed={peek} disabled={count<2} onClick={()=>setPeek(true)}>Latest only</button>
    </div>
    {pick !== undefined && <button className="pick" disabled={model.playingRuns} onClick={()=>setSlot(pick)}
      title={windows[pick]!.time+" IST · "+(peek ? "Latest forecast alone" : "Forecasts with history")}>
      {peek ? "Latest only picks" : "Best:"} <b>{windows[pick]!.time}</b>{!peek && <ArrowRight size={14}/>}
    </button>}
  </div>;
}

export function HiddenInsight({head}:{head:Head}) {
  const path = revisionPath(head);
  const insight = path.total > Math.abs(path.net) ? path.total.toFixed(2)+" cm swing hidden" :
    path.net > 0 ? signed(path.net)+" cm surge invisible" :
    path.net < 0 ? path.net.toFixed(2)+" cm change hidden" : "Snow unchanged";
  return <div className="hiddenInsight" role="status">
    <strong>Prior runs hidden</strong> · <span>{insight}</span>
  </div>;
}
