import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { artifact, type Head } from "./api";
import { hourRange, names, signed } from "@passshift/shared/driver";

import { formatRunIST } from "@passshift/shared/traveler";

export { names };

export function RunLabel({ time }: { time: string }) {
  const run = formatRunIST(time);
  return <><strong><span>{run.date}</span>{run.time}<em> IST</em></strong>
    <small>{run.utc}</small></>;
}

export function Modal({ title, close, action, children }: { title: string; close: () => void; action:ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} onCancel={close} aria-labelledby="detail-title"
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="inside">
      <div className="flex items-center justify-between gap-2">
        <h2 id="detail-title">{title}</h2>
        {action}
        <button className="close" aria-label="Close" onClick={close}><X size={20}/></button>
      </div>
      {children}
    </div>
  </dialog>;
}

const hours = [0,1,2];

export function Hourly({ head, index, close, latestOnly }: { head: Head; latestOnly:boolean; index: number; close: () => void }) {
  const runs = latestOnly ? head.comparisonRuns.slice(-1) : head.comparisonRuns;
  const point = head.checkpoints[index]!;
  const grid = point.modelGrid;
  const temps = point.hours.map(hour=>hour.air);
  const temp = (value:number)=>value.toFixed(1).replace("-","−");
  const shared = grid?.sharedWith.map(id=>head.checkpoints.findIndex(reading=>reading.id===id)).filter(i=>i!==-1).map(i=>names[i]).join(", ");
  return <div id="hourly-detail" tabIndex={-1} className="expanded" role="region" aria-label={names[index] + " by hour"}>
    <button className="float-right close" onClick={close} aria-label="Close hourly details"><X size={18}/></button>
    <b>{names[index]} · Hourly forecast</b>
    <p>{head.mode === "LIVE" ? "Live" : "Historical replay"} · {head.windowDate} · IST · Gusts in km/h</p>
    <div className="hourMetrics">
      <div><small>Window snow</small><b>{point.snowfallCm.toFixed(2)} cm</b></div>
      <div><small>Temp range</small><b>{temp(Math.min(...temps))} to {temp(Math.max(...temps))} °C</b></div>
      <div data-gust={point.gustKmh>=40}><small>Peak gust</small><b>{point.gustKmh.toFixed(1)} km/h</b></div>
    </div>
    <p className="gridNote">Model grid · {point.grid[0].toFixed(4)}° N, {point.grid[1].toFixed(4)}° E
      {grid ? " · Model elevation "+grid.elevationM.toLocaleString("en-US")+" m · Road minus model "+signed(grid.roadMinusGridM)+" m" : " · Elevation bias unavailable"}
      {shared && " · Shared cell with "+shared}</p>
    {runs.length>1 && <div className="hourHistory" aria-label="Window snow by forecast run">{runs.map(run=>
      <div key={run.runTimeUtc}><RunLabel time={run.runTimeUtc}/><b>{run.checkpoints[index]!.snowfallCm.toFixed(2)} cm</b></div>
    )}</div>}
    <table className="hourly">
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
    </table>
    <p>Snowfall covers each hour. Air temperature and wind gusts are sampled at the end of each hour.</p>

  </div>;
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
  const tokens = text.split(/("(?:[^"\\]|\\.)*")/g);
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
      <span key={index} className={tokens[index+1]?.trimStart().startsWith(":") ? "jsonKey" : "jsonValue"}>{part}</span>) :
      "Reading from Amazon S3…"}</pre>}
  </Modal>;
}
