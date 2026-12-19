import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { artifact, type Head } from "./api";
import { hourRange, names, signed } from "@passshift/shared/driver";

import { formatRunIST } from "@passshift/shared/traveler";
import { ElevationProfile } from "./InstrumentViews";
import "./detail-modal.css";

export { names };

export function RunLabel({ time }: { time: string }) {
  const run = formatRunIST(time);
  return <><strong><span>{run.date}</span>{run.time}<em> IST</em></strong>
    <small>{run.utc}</small></>;
}

function focusable(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element.isConnected && !element.matches(":disabled,[inert]") &&
    element.getClientRects().length > 0;
}

export function Modal({ title, close, action, children, checkpoint = false }: {
  title: string; close: () => void; action: ReactNode; children: ReactNode; checkpoint?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const active = document.activeElement;
    const checkpointControl = checkpoint ? document.querySelector('button[aria-controls="hourly-detail"]') : null;
    const opener = active !== document.body && focusable(active) ? active : checkpointControl;
    dialog.showModal();
    titleRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (focusable(opener)) opener.focus({ preventScroll: true });
      else {
        const fallback = document.querySelector('[aria-label="Forecast mode"] button[aria-pressed="true"]:not(:disabled)');
        if (focusable(fallback)) fallback.focus({ preventScroll: true });
        else document.getElementById("crossing")?.focus({ preventScroll: true });
      }
    };
  }, [checkpoint]);
  return <dialog ref={ref} className={`detailModal${checkpoint ? " checkpointModal" : ""}`}
    id={checkpoint ? "hourly-detail" : undefined} onCancel={event => { event.preventDefault(); close(); }} aria-labelledby={titleId}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="inside">
      <div className="detailModalHeader flex items-center justify-between gap-2">
        <h2 ref={titleRef} id={titleId} tabIndex={-1}>{title}</h2>
        {action}
        <button type="button" className="close" aria-label={checkpoint ? "Close hourly details" : "Close"} onClick={close}><X size={20}/></button>
      </div>
      {children}
    </div>
  </dialog>;
}

const hours = [0,1,2];

function AirProfile({values,slot}:{values:number[];slot:number}) {
  const high=Math.max(0,...values)+1;
  const low=Math.min(0,...values)-1;
  const y=(v:number)=>24+(high-v)*52/(high-low);
  const readings=values.map((v,i)=>({
    x:48+i*112, y:y(v), label:v.toFixed(1).replace("-","−")+"°",
    time:hourRange(slot,i).slice(-5)
  }));
  const line=readings.map(p=>p.x+","+p.y).join(" ");
  return <figure className="airProfile">
    <figcaption>Latest air temperature <span>IST · End of hour</span></figcaption>
    <svg viewBox="0 0 320 106" role="img" aria-label={readings.map(p=>p.time+" "+p.label+"C").join(", ")}>
      <path d={`M0 ${y(0)}H320V82H0Z`} fill="#e7f4fc"/>
      <path d={`M0 ${y(0)}H320`} stroke="#5093ac" strokeDasharray="4 4"/>
      <text x="5" y={y(0)-5} fill="#356781">0°</text>
      <polyline points={line} fill="none" stroke="#183b57" strokeWidth="2.5" strokeLinejoin="round"/>
      {readings.map(p=><g key={p.time} textAnchor="middle">
        <circle cx={p.x} cy={p.y} r="5" fill={p.label.startsWith("−") ? "#2876a1" : "#cd731d"} stroke="white" strokeWidth="2"/>
        <text x={p.x} y={p.y-11} fill="#0f263e" fontWeight="700">{p.label}</text>
        <text x={p.x} y="100" fill="#475569">{p.time}</text>
      </g>)}
    </svg>
  </figure>;
}

export function Hourly({ head, index, close, latestOnly }: { head: Head; latestOnly:boolean; index: number; close: () => void }) {
  const runs = latestOnly ? head.comparisonRuns.slice(-1) : head.comparisonRuns;
  const point = head.checkpoints[index]!;
  const grid = point.modelGrid;
  const temps = point.hours.map(hour=>hour.air);
  const temp = (value:number)=>value.toFixed(1).replace("-","−");
  const shared = grid?.sharedWith.map(id=>head.checkpoints.findIndex(reading=>reading.id===id)).filter(i=>i!==-1).map(i=>names[i]).join(", ");
  return <Modal title={names[index] + " · Hourly forecast"} close={close} checkpoint action={null}>
    <div className="expanded">
    <p>{head.mode === "LIVE" ? "Live" : "Historical replay"} · {head.windowDate} · IST · Gusts in km/h</p>
    <div className="hourMetrics">
      <div><small>Window snow</small><b>{point.snowfallCm.toFixed(2)} cm</b></div>
      <div><small>Temp range</small><b>{temp(Math.min(...temps))} to {temp(Math.max(...temps))} °C</b></div>
      <div data-gust={point.gustKmh>=40}><small>Peak gust</small><b>{point.gustKmh.toFixed(1)} km/h</b></div>
    </div>
    <AirProfile values={temps} slot={head.slot}/>
    <p className="gridNote">Model grid · {point.grid[0].toFixed(4)}° N, {point.grid[1].toFixed(4)}° E
      {grid ? " · Model elevation "+grid.elevationM.toLocaleString("en-US")+" m · Road minus model "+signed(grid.roadMinusGridM)+" m" : " · Elevation bias unavailable"}
      {shared && " · Shared cell with "+shared}</p>
    {grid && <ElevationProfile roadM={grid.elevationM + grid.roadMinusGridM} gridM={grid.elevationM}/>}
    {runs.length>1 && <div className="hourHistory" aria-label="Window snow by forecast run">{runs.map(run=>{
      const {date,time} = formatRunIST(run.runTimeUtc);
      return <span key={run.runTimeUtc}>{date} {time} · <b>{run.checkpoints[index]!.snowfallCm.toFixed(2)} cm</b></span>;
    })}</div>}
    <div className="hourlyScroll" tabIndex={0} role="region" aria-label="Hourly forecast table"><table className="hourly">
      <thead><tr><th>Hour</th>{runs.map(r => <th data-latest={r.runTimeUtc===head.runTimeUtc} key={r.runTimeUtc}><RunLabel time={r.runTimeUtc}/></th>)}</tr></thead>
      <tbody>{hours.map((time, i) => <tr key={time}><th>{hourRange(head.slot,time)}</th>
        {runs.map(r => {
          const h = r.checkpoints[index]!.hours[i]!;
          return <td data-latest={r.runTimeUtc===head.runTimeUtc} key={r.runTimeUtc}><b>{h.snow.toFixed(2)} cm</b>
            {h.snow>0 && <div className="meter"><i style={{width: (100*h.snow/Math.max(1,...runs.flatMap(r=>r.checkpoints[index]!.hours.map(v=>v.snow))))+"%"}}/></div>}
            <small>{temp(h.air)}°C</small><small><span className="gustPrefix">Gust </span>{h.gust.toFixed(1)} km/h</small></td>;
        })}</tr>)}
        <tr><th>Total snow</th>{runs.map(r =>
          <td key={r.runTimeUtc}>{r.checkpoints[index]!.snowfallCm.toFixed(2)} cm</td>)}</tr>
      </tbody>
    </table></div>
    <p>Snowfall covers each hour. Air temperature and wind gusts are sampled at the end of each hour.</p>

    </div>
    <div className="checkpointActions"><button type="button" onClick={close}>Back to plan</button></div>
  </Modal>;
}

export type Kind = "snapshot" | "diff" | "original";
export function JsonViewer({ head, kind, close }: {
  head: Head; kind: Kind; close: () => void
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  async function copyJson() {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copied!");
    } catch {
      setCopyStatus("Clipboard unavailable. Select the JSON to copy it.");
    }
  }
  const tokens = text.split(/("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/gi);
  const key = kind === "snapshot" ? head.s3RawKey : kind === "original" ? head.originalDiffKey! : head.s3DiffKey;
  useEffect(() => {
    let active = true;
    artifact(key).then(result => {
      if (active) setText(JSON.stringify(result, null, 2));
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [key]);
  return <Modal title={"S3 " + kind + " · JSON"} close={close}
    action={<button className="copyJson" type="button" disabled={!text} onClick={copyJson}>Copy JSON</button>}>
    <div className="jsonActions">
      <code className="objectKey">{key}</code>
    </div>
    <span role="status">{copyStatus}</span>
    {error ? <p role="alert">{error}</p> : <pre tabIndex={0}>{text ? tokens.map((part,index)=>index%2===0 ? part :
      <span key={index} className={!part.startsWith('"') ? "jsonNumber" :
        tokens[index+1]?.trimStart().startsWith(":") ? "jsonKey" : "jsonString"}>{part}</span>) :
      "Reading from Amazon S3…"}</pre>}
  </Modal>;
}
