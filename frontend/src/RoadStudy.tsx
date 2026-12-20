import { windows } from "@passshift/shared/driver";
import study from "./decision-study.json";
import "./road-study.css";

const days=study.roadDays;
const counts=(key:"town"|"passshift",first=false)=>days.filter(day=>
  day.slots.some((slot,i)=>(!first || i===0) && (slot[key]==="CAUTION" || slot[key]==="HOLD"))).length;
const dateFormat=new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});

export function RoadStudy() {
  return <section className="roadStudy" aria-labelledby="reported-road-title">
    <p className="townKicker">Road reports · December 2026 · 2WD tourists</p>
    <h3 id="reported-road-title">What happened on the road?</h3>
    <p>We found {days.length} dates when news reports described a closure or a 4×4 restriction on the Atal Tunnel route. On how many did the weather forecast flag at least one crossing?</p>
    <div className="reportScores">
      <div>Manali alone <strong>{counts("town")} of {days.length} days</strong></div>
      <div>PassShift <strong>{counts("passshift")} of {days.length} days</strong></div>
    </div>
    <p>Counting only the first window at 05:30 IST, PassShift flagged {counts("passshift",true)} dates and Manali alone flagged {counts("town",true)}. A flag means CAUTION or HOLD.</p>
    <details>
      <summary>See all {days.length*4} windows and road reports</summary>
      {days.map(day=><article key={day.date}>
        <h4>{dateFormat.format(new Date(day.date+"T00:00Z"))} · {day.event}</h4>
        <a href={day.url} target="_blank" rel="noopener noreferrer">{day.publisher} ↗</a>
        <table aria-label={"Weather decisions for "+day.date}>
          <thead><tr><th scope="col">Start · IST</th>{day.slots.map((_,i)=><th key={i} scope="col">{windows[i]!.time.slice(0,5)}</th>)}</tr></thead>
          <tbody>{(["town","passshift"] as const).map(key=><tr key={key}>
            <th scope="row">{key==="town"?"Manali":"PassShift"}</th>
            {day.slots.map((slot,i)=><td key={i} data-grade={slot[key]}>{slot[key]}</td>)}
          </tr>)}</tbody>
        </table>
      </article>)}
      <p>We replayed archived forecasts through the previous day’s 00 UTC cycle. These are reconstructed weather decisions, not alerts sent to drivers. Manali alone uses the same rules with town weather only.</p>
    </details>
    <p className="reportLimit">These selected dates are not an accuracy test. Restrictions could change during the day. A GO forecast never confirms the road is open.</p>
  </section>;
}
