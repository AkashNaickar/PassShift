import { CheckpointArt } from "./CheckpointArt";
import { formatRunIST } from "@passshift/shared/traveler";
import { Fragment } from "react";
import { ChevronRight, Snowflake } from "lucide-react";
import { Hourly, names, RunLabel } from "./Details";
import { Comparison, HiddenInsight } from "./Comparison";
import { StabilityExplanation } from "./Evidence";
import { RevisionTrack } from "./InstrumentViews";
import { signed } from "@passshift/shared/driver";
import type { Head } from "./api";
import type { Corridor } from "./useCorridor";

function Temperature({value}:{value:number}) {
  return <small className={value < -5 ? "cold frost" : value<=0 ? "cold" : ""}>
    {value<=0 && <Snowflake aria-hidden="true" size={11}/>}{value.toFixed(1).replace("-","−")}°<em>C</em>
  </small>;
}

interface Interaction {
  focused:number | undefined;
  order:number[];
  peek:boolean;
  index:number | undefined;
  inspect:(index?:number)=>void;
  hover:(index?:number)=>void;
}

function Rows({ order, head, focused, index, inspect, hover, peek, elapsed }: Interaction & {head:Head;elapsed:boolean}) {
  const runs = head.comparisonRuns;
  const comparing = runs.length > 1;
  const neutralSpine = head.isStale || elapsed;
  const rises = head.checkpoints.map(p=>Math.max(p.snowfallChangeCm ?? 0,p.snowfallDeltaCm ?? 0));
  const peak = Math.max(...rises);
  const highlight = peak >= 1 ? rises.indexOf(peak) : -1;
  return <div className={"gridTable count" + runs.length + (peek ? " peek" : "")}
    role="table" aria-label="Snowfall in centimetres and air temperature in Celsius">
    <div className="columns labels" role="row">
      <span role="columnheader">Checkpoint</span>
      {runs.map(({runTimeUtc}) => {
        const prior = runTimeUtc !== head.runTimeUtc;
        return <span role="columnheader" key={runTimeUtc} className={prior ? "prior" : "latest"} aria-hidden={peek && prior}>
          {!prior && <span className="currentIssue">Latest</span>}<RunLabel time={runTimeUtc}/>
        </span>;
      })}
      {comparing && <><span className="trend" role="columnheader" aria-hidden={peek}>Snow trend</span>
        <span className="changeLabel" role="columnheader" aria-hidden={peek}>Change<small>First to latest</small></span></>}
    </div>
    {order.map((i,row) => {
      const point = head.checkpoints[i]!;
      const change = point.snowfallChangeCm;
      const shared = point.sharesGridWith === "north_portal";
      const active = index===i;
      const following = order[row+1];
      const snow = runs.map(run=>run.checkpoints[i]!.snowfallCm);
      const swing = snow.slice(1).reduce((total,next,j)=>total+Math.abs(next-snow[j]!),0);
      const whipsaw = change!==null && swing>=2 && Math.abs(change)<1;
      return <Fragment key={point.id}>
        <div data-focused={focused===i} className={"columns row" + (active ? " inspecting" : "") + (i===highlight && !peek ? " high" : "")} role="row"
          onMouseEnter={()=>hover(i)} onMouseLeave={()=>hover()} onFocus={()=>hover(i)} onBlur={()=>hover()}
          onClick={() => inspect(active ? undefined : i)}>
          <div role="rowheader" className="place">
            <i className="spine" aria-hidden="true" data-tunnel={[i,following].includes(2) && [i,following].includes(3)} data-end={following===undefined} data-signal={neutralSpine ? undefined : point.snowfallCm>=3 ? "HOLD" : point.snowfallCm>0 || point.tempC<=0 ? "CAUTION" : "GO"}/>
            <button title="Open hourly forecast" aria-expanded={active}
              aria-controls={active ? "hourly-detail" : undefined}>
              <CheckpointArt index={i} snow={point.snowfallCm>0}/>
              <span className="stopName">{names[i]}<small>{point.elevation.toLocaleString("en-US")} m
                {shared && <span title="Shares the ~9 km ECMWF grid cell with North Portal."> · Shared grid</span>}
              </small></span>
            </button>
          </div>
          {runs.map((run, j) => {
            const value = run.checkpoints[i]!;
            const prior = j < runs.length - 1;
            const stamp = formatRunIST(run.runTimeUtc);
            return <div role="cell" key={run.runTimeUtc} className={prior ? "value prior" : "value latest"} aria-hidden={peek && prior}>
              <span className="issueStamp" title={stamp.utc}>{prior ? stamp.date : "Latest"}<br/>{stamp.time} IST</span>
              <b title={value.snowfallCm.toFixed(2)+" cm of forecast snow"} data-snow={value.snowfallCm===0 ? "zero" : !prior && value.snowfallCm>=3 ? "severe" : "present"}>{value.snowfallCm===0 ? "No snow" : <>{value.snowfallCm.toFixed(2)}<em> cm</em></>}</b>
              <Temperature value={value.tempC}/>
            </div>;
          })}
          {change !== null && <><div role="cell" className="trend" aria-hidden={peek}>
            {swing>0 ? <RevisionTrack snow={snow}/> : <span className="steadyTrack" aria-hidden="true"/>}
          </div>
          <div role="cell" data-change={change} className={change>=3 ? "delta severe" : change>=1 ? "delta moderate" : "delta"} aria-hidden={peek}>
            <b title={signed(change)+" cm from first to latest"}>{swing===0 ? "Steady" : change===0 ? "Back to start" : <>{signed(change)}<em> cm</em></>}</b>
            {swing>0 && !whipsaw && change!==0 && <small>{change>0 ? "More snow" : "Less snow"}</small>}
            {whipsaw && <small>Latest step {signed(snow.at(-1)!-snow.at(-2)!)} cm <span className="hiddenSwing">{swing.toFixed(2)} cm swing</span></small>}
          </div></>}
          <ChevronRight className="rowArrow" size={16} aria-hidden="true"/>
        </div>
        {active && <Hourly head={head} latestOnly={peek} index={i} close={() => inspect(undefined)}/>}
      </Fragment>;
    })}
  </div>;
}

export function Matrix({ model, setPeek, ...interaction }: Interaction & {
  model:Corridor;setPeek:(value:boolean)=>void
}) {
  const { busy, head, elapsed } = model;
  return <section className="panel matrix checkpointForecast">
    <div className="matrixTop">
      <div className="matrixTitle">
        <h2>Forecast changes</h2>
        <p>Select a checkpoint to see snow and temperature hour by hour.</p>
      </div>
      <Comparison model={model} peek={interaction.peek} setPeek={setPeek}/>
    </div>
    {head ? <>
      <StabilityExplanation model={model}/>
      {interaction.peek && <HiddenInsight head={head}/>}
      <Rows key={head.mode} head={head} elapsed={elapsed} {...interaction}/>
      <p className="iceNote"><Snowflake size={13}/>A snowflake marks air at or below 0°C. It doesn’t confirm ice on the road.</p>
    </> : <div className="placeholder">{busy || "No published forecast"}</div>}
  </section>;
}
