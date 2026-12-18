import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { artifact, type Head } from "./api";
import { hourRange, names } from "@passshift/shared/driver";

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
  const sameCell = head.checkpoints[4]!.sharesGridWith === "north_portal";
  return <div id="hourly-detail" tabIndex={-1} className="expanded" role="region" aria-label={names[index] + " by hour"}>
    <button className="float-right close" onClick={close} aria-label="Close hourly details"><X size={18}/></button>
    <b>{names[index]} · Hourly forecast</b>
    <p>{head.mode === "LIVE" ? "Live" : "Historical replay"} · {head.windowDate} · IST · Gusts in km/h</p>
    <table className="hourly">
      <thead><tr><th>Hour</th>{runs.map(r => <th key={r.runTimeUtc}><RunLabel time={r.runTimeUtc}/></th>)}</tr></thead>
      <tbody>{hours.map((time, i) => <tr key={time}><th>{hourRange(head.slot,time)}</th>
        {runs.map(r => {
          const h = r.checkpoints[index]!.hours[i]!;
          return <td key={r.runTimeUtc}><b>{h.snow.toFixed(2)} cm</b>
            <div className="meter"><i style={{width: (100*h.snow/Math.max(1,...runs.flatMap(r=>r.checkpoints[index]!.hours.map(v=>v.snow))))+"%"}}/></div>
            <small>{h.air.toFixed(1)}°C</small><small><span className="gustPrefix">Gust </span>{h.gust.toFixed(1)} km/h</small></td>;
        })}</tr>)}
        <tr><th>Total snow</th>{runs.map(r =>
          <td key={r.runTimeUtc}>{r.checkpoints[index]!.snowfallCm.toFixed(2)} cm</td>)}</tr>
      </tbody>
    </table>
    <p>Snowfall covers each hour. Air temperature and wind gusts are sampled at the end of each hour.</p>
    <p>Model grid centre · {point.grid[0].toFixed(4)}° N, {point.grid[1].toFixed(4)}° E
      {index >= 3 && (sameCell ? " · North Portal and Sissu share this ~9 km ECMWF grid cell." :
        " · North Portal and Sissu use different cells in this run.")}</p>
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
    {error ? <p role="alert">{error}</p> : <pre tabIndex={0}>{text || "Reading from Amazon S3…"}</pre>}
  </Modal>;
}
