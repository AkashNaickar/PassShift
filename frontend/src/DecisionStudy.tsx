import study from "./decision-study.json";
import cases from "../../docs/decision-study/cases.csv?raw";
import "./decision-study.css";

const labels: Record<string,string> = {
  town:"Manali alone", endpoints:"Manali + Sissu", latest:"Portals only", passshift:"PassShift"
};

export function DecisionStudy() {
  const town = study.counts.find(row=>row.key==="town")!;
  return <section className="decisionStudy" aria-labelledby="study-title">
    <h3 id="study-title">How the forecasts compare</h3>
    <p>We checked each time period twice, once for 2WD and once for 4×4. That gave us {study.evaluations} decisions.</p>
    <div className="studyFindings">
      <div><strong>{study.vehicleChanges} of {study.windows} periods</strong> had a different recommendation for 2WD and 4×4.</div>
      <div><strong>{town.goToHold} of {study.evaluations} decisions</strong> got a HOLD from PassShift even though Manali alone suggested GO.</div>
      <div><strong>{study.better} of {study.eligible}</strong> CAUTION or HOLD decisions had a better forecast later that day. We counted only trips with a later departure available.</div>
    </div>
    <details>
      <summary>Compare all four approaches</summary>
      <table><thead><tr><th scope="col">Forecast inputs</th><th scope="col">GO</th><th scope="col">Caution</th><th scope="col">Hold</th></tr></thead>
        <tbody>{study.counts.map(row=><tr key={row.key}><th scope="row">{labels[row.key]}</th><td>{row.go}</td><td>{row.caution}</td><td>{row.hold}</td></tr>)}</tbody>
      </table>
      <p>PassShift gave a stronger warning than Manali alone {town.stricter} times and a milder warning {town.milder} times. Checking how forecasts changed across five locations changed {study.revised} decisions. In {study.reasonOnly} other cases, only the reason changed.</p>
      <p>Each window uses the three preceding daily 00 UTC model runs. Live updates follow a six-hour cycle. Both vehicle types use the same weather data.</p>
      <a href={"data:text/csv;charset=utf-8,"+encodeURIComponent(cases)} download="passshift-crossings.csv">Download {study.evaluations} comparisons (CSV)</a>
    </details>
    <p>Archived ECMWF forecasts via <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>. The study compares planning rules. It cannot establish road clearance or safety.</p>
  </section>;
}
