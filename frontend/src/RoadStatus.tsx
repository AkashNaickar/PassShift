import { ArrowUpRight, ShieldQuestion } from "lucide-react";
import { roadStatus } from "./driverContent";
import "./road-status.css";

const advisories = [
  ["Kullu Police / DDMA", "Solang barrier, South Portal closures & 4×4 / snow-chain rules",
    "https://hpkullu.nic.in/disaster-management/"],
  ["Lahaul & Spiti Police", "North Portal, Sissu access & winter traffic advisories",
    "https://hplahaulspiti.nic.in/lahaul-spiti-police/"],
  ["NH-3 / Atal Tunnel Notices", "Official clearance & tunnel maintenance updates", roadStatus]
] as const;

function BarrierLandscape() {
  return <svg className="barrierLandscape" viewBox="0 0 300 88" width="300" height="88"
    aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="barrierSky" x2="0" y2="1">
        <stop stopColor="#b5d2e9"/><stop offset=".7" stopColor="#fff0d9"/>
      </linearGradient>
      <path id="barrierFir" d="M0 0 -5 12 -2 11 -8 22 -4 20 -11 32 11 32 4 20 8 22 2 11 5 12Z"/>
      <pattern id="barrierStripes" width="14" height="8" patternUnits="userSpaceOnUse" patternTransform="skewX(-32)">
        <rect width="14" height="8" fill="#fffaf0"/><rect width="7" height="8" fill="#cd5746"/>
      </pattern>
    </defs>
    <rect width="300" height="88" fill="url(#barrierSky)"/>
    <circle cx="197" cy="30" r="22" fill="#ffe6b0"/>
    <circle cx="197" cy="30" r="15" fill="#ffbf66"/>
    <path fill="#849fb9" d="M0 37 38 15 89 44 143 19 180 48 243 18 300 43V88H0Z"/>
    <path fill="#476886" d="M0 61 54 38 71 33 102 5 119 23 132 29 152 51 167 48 192 56 248 25 263 13 300 41V88H0Z"/>
    <path fill="#fff8ec" d="M32 49 71 33 102 5 97 21 88 25 80 40 75 36 60 44 62 39ZM102 5 119 23 132 29 145 44 120 32 121 28 111 25ZM215 44 248 25 263 13 255 30 240 33 237 40Z"/>
    <path fill="#244662" d="M0 40Q85 45 154 65L300 33V88H0Z"/>
    <path fill="#dceaf3" d="M0 56 88 61 153 65 228 54 300 49V88H0Z"/>
    <path fill="#516879" d="M74 88Q90 77 142 74T159 63Q198 71 153 77L138 88Z"/>
    <path d="M105 88Q116 79 151 75T166 65" fill="none" stroke="#fff4cf" strokeWidth="1.5" strokeDasharray="7 5"/>
    <g fill="#15364b">
      {[4,21,39,54,69,238,255,274,296].map((x,i)=>
        <use key={x} href="#barrierFir" transform={`translate(${x} ${[18,35,12,39,49,42,34,15,24][i]}) scale(${[1.8,1.3,2,1.2,.9,1,1.4,2,1.8][i]})`}/>)}
    </g>
    <path fill="#10293e" d="M0 66 44 65 97 73 59 88H0ZM160 88 216 70 300 64V88Z"/>
    <g transform="translate(204 58)">
      <rect x="-5" y="-6" width="11" height="29" rx="2" fill="#182d43"/>
      <rect x="-1" y="-3" width="57" height="6" rx="1" fill="url(#barrierStripes)" transform="rotate(-28)"/>
      <circle r="3" fill="#fbbf64"/>
    </g>
  </svg>;
}

export function RoadStatus({onRoadAccess}:{onRoadAccess:()=>void}) {
  return <section className="roadStatus panel" aria-labelledby="road-status-title">
    <div className="roadStatusHeading">
      <div>
        <h2 id="road-status-title">Official road &amp; barrier status</h2>
        <p>ECMWF forecasts do not confirm road clearance, police barricades, or 4×4-only restrictions.</p>
      </div>
      <button type="button" className="roadVerification" aria-haspopup="dialog" onClick={onRoadAccess}>
        <ShieldQuestion size={16} aria-hidden="true"/>
        <span>Road access: Unverified · Check official advisories</span>
      </button>
    </div>
    <div className="roadAdvisories">
      {advisories.map(([name, description, url]) =>
        <a key={url} href={url} target="_blank" rel="noopener noreferrer">
          <strong>{name}<ArrowUpRight size={16} aria-hidden="true"/></strong>
          <span>{description}</span>
        </a>
      )}
    </div>
    <div className="roadReminder">
      <BarrierLandscape/>
      <p>Verify Solang barrier status before leaving Manali. Mobile signal drops past Solang and inside the 9.02 km Atal Tunnel.</p>
    </div>
  </section>;
}
