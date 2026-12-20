import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, ShieldQuestion } from "lucide-react";
import { roadStatus } from "./driverContent";
import {
  DDMA_ORDER_DATE, DDMA_ORDER_SHA256, DDMA_ORDER_URL, DDMA_SOURCE_URL,
  HISTORICAL_CROSSING_DATE, isSafeOfficialUrl, readAdvisory, touristAccess,
  type RoadAdvisory
} from "./roadAdvisory";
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

function formatDateOnly(date: string): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
  }).format(parsed);
}

function formatCheckedAt(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const formatted = new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata"
  }).format(parsed);
  return `${formatted} IST`;
}

function OfficialLink({ url, children }: { url: string; children: ReactNode }) {
  if (!isSafeOfficialUrl(url)) return null;
  return <a href={url} target="_blank" rel="noopener noreferrer">
    {children}<ArrowUpRight size={14} aria-hidden="true"/>
  </a>;
}

function SourceRow({ advisory, state, historical, access }: {
  advisory: RoadAdvisory | null;
  state: "loading" | "ready" | "unavailable";
  historical: boolean;
  access: ReturnType<typeof touristAccess>;
}) {
  const accessLabel = access === "RESTRICTED" ? "2WD restricted"
    : access === "CONDITIONAL" ? "4×4 conditional" : "UNVERIFIED";
  return <div className={`roadSourceRow${historical ? " isHistorical" : ""}`} aria-label="Official advisory source">
    <div className="roadSourceHead">
      <span className="roadSourceLabel">Official source</span>
      <span className="roadSourcePermission">Reference only · not travel permission</span>
      <span className={`roadSourceAccess is${access === "UNVERIFIED" ? "Unverified" : access === "RESTRICTED" ? "Restricted" : "Conditional"}`}>
        Access: {accessLabel}
      </span>
    </div>
    {historical ? <>
      <p className="roadSourceSummary">
        <strong>DDMA Lahaul &amp; Spiti public safety consultation · {formatDateOnly(DDMA_ORDER_DATE)}</strong>
        {" "}Historical notice for tourist crossings on {formatDateOnly(HISTORICAL_CROSSING_DATE)} only.
      </p>
      <ul className="roadSourceClauses">
        <li>Paragraph 3: tourist traffic on the Koksar–Sissu–Atal Tunnel route from 9 Dec 2026, 16:00 IST through 11 Dec 2026 required a 4×4 vehicle <strong>and</strong> a valid advance hotel or homestay booking in Lahaul Valley.</li>
        <li>Subject to road conditions and administration permission. 2WD tourist traffic restricted; 4×4 conditional. Not a total closure and never travel clearance.</li>
      </ul>
      <div className="roadSourceLinks">
        <OfficialLink url={DDMA_SOURCE_URL}>DDMA Lahaul &amp; Spiti</OfficialLink>
        <OfficialLink url={DDMA_ORDER_URL}>Official order PDF</OfficialLink>
        {advisory?.order?.verified && <span className="roadSourceMeta">PDF verified</span>}
        <span className="roadSourceMeta" title={`SHA-256 ${DDMA_ORDER_SHA256}`}>
          SHA-256 {DDMA_ORDER_SHA256.slice(0, 12)}…{DDMA_ORDER_SHA256.slice(-6)}
        </span>
        {advisory && <span className="roadSourceMeta">Checked {formatCheckedAt(advisory.checkedAt)}</span>}
      </div>
      {state === "unavailable" && <span className="roadSourceMeta">
        Live advisory check unavailable — historical notice shown from dated official record.
      </span>}
    </> : state === "loading" ? (
      <p className="roadSourceSummary">Checking latest official bulletin…</p>
    ) : state === "unavailable" || !advisory ? (
      <p className="roadSourceSummary">
        <span className="roadSourceUnavailable">Official bulletin unavailable.</span>
        {" "}Road access remains unverified; check the direct official links below.
      </p>
    ) : (
      <div className="roadSourceBulletin">
        {advisory.latest && isSafeOfficialUrl(advisory.latest.url) ? <>
          <OfficialLink url={advisory.latest.url}>{advisory.latest.title}</OfficialLink>
          <span className="roadSourceMeta">Report date {formatDateOnly(advisory.latest.date)}</span>
        </> : <span className="roadSourceUnavailable">Latest official bulletin unavailable.</span>}
        <span className="roadSourceMeta">Checked {formatCheckedAt(advisory.checkedAt)}</span>
        <span className="roadSourceMeta">Access: UNVERIFIED · Source: Lahaul &amp; Spiti</span>
      </div>
    )}
  </div>;
}

export function RoadStatus({
  onRoadAccess, mode = "LIVE", date = "", vehicle = ""
}: {
  onRoadAccess: () => void;
  mode?: string;
  date?: string;
  vehicle?: string;
}) {
  const advisoryMode = mode === "REPLAY" ? "REPLAY" : "LIVE";
  const [advisory, setAdvisory] = useState<RoadAdvisory | null>(null);
  const [advisoryState, setAdvisoryState] = useState<"loading" | "ready" | "unavailable">("loading");

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setAdvisory(null);
    setAdvisoryState("loading");
    readAdvisory(advisoryMode, controller.signal)
      .then(result => {
        if (!active) return;
        setAdvisory(result);
        setAdvisoryState("ready");
      })
      .catch(() => {
        if (!active) return;
        setAdvisoryState("unavailable");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [advisoryMode]);

  const historical = advisoryMode === "REPLAY" && date === HISTORICAL_CROSSING_DATE;
  const access = touristAccess(mode, date, vehicle);

  return <section className="roadStatus panel" aria-labelledby="road-status-title">
    <div className="roadStatusHeading">
      <div>
        <h2 id="road-status-title">Official road &amp; barrier status</h2>
        <p>ECMWF forecasts do not confirm road clearance, police barricades, or 4×4-only restrictions.</p>
      </div>
      <button type="button" className="roadVerification" aria-haspopup="dialog" onClick={onRoadAccess}>
        <ShieldQuestion size={16} aria-hidden="true"/>
        <span>Road access: {access === "RESTRICTED" ? "2WD restricted" : access === "CONDITIONAL" ? "4×4 conditional" : "Unverified"} · Check official advisories</span>
      </button>
    </div>
    <SourceRow advisory={advisory} state={advisoryState} historical={historical} access={access}/>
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

export function RoadDecision({ mode, date, vehicle }: { mode: string; date: string; vehicle: string }) {
  const access = touristAccess(mode, date, vehicle);
  if (access === "UNVERIFIED") return null;
  const restricted = access === "RESTRICTED";
  const title = restricted
    ? "Replay · 10 Dec 2026 · 2WD tourists barred"
    : "Replay · 10 Dec 2026 · 4×4 access conditional";
  return <div className={`roadDecision ${restricted ? "isRestricted" : "isConditional"}`} role="status">
    <div className="roadDecisionHead">
      <strong>{title}</strong>
      <span className="roadDecisionTag">Historical notice · not permission</span>
    </div>
    <p>Tourists needed a 4×4, a confirmed stay in Lahaul Valley and permission to travel.</p>
    <div className="roadDecisionMeta">
      <span>Source: DDMA Lahaul &amp; Spiti public safety consultation dated 9 Dec 2026 · para 3</span>
      <OfficialLink url={DDMA_ORDER_URL}>Order paragraph 3</OfficialLink>
    </div>
  </div>;
}
