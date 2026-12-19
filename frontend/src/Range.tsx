import { useId } from "react";
import { signed } from "@passshift/shared/driver";
import type { WindowDecision } from "./api";
import { freezingLevel, type FreezingLevel } from "./instruments";

// Original alpine illustration. The route is schematic, not a navigation map.
const points = [[212,229,"Manali"],[319,185,"Solang"],[429,164,"South Portal"],[553,181,"North Portal"],[659,146,"Sissu"]] as const;

// Shared painted alpine artwork used by the live hero and simulated scenario hero.
export function RangeArtwork({ freeze, sweep = 0, reversed = false }: {
  freeze?: FreezingLevel | undefined; sweep?: number; reversed?: boolean;
}) {
  const freezeId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return <>
    <div className="panorama" aria-hidden="true">
      <svg className="foothills" viewBox="0 0 1120 280" preserveAspectRatio="none">
        <path fill="var(--far)" opacity=".36" d="M0 157l32 28 54-14 16 7 41-30 19 8 52-43 42 44 16-5 49 29 32-17 42 18 66-64 27 23 47-15 59 69 66 35v50H0Z"/>
        <path fill="var(--summit)" opacity=".7" d="M143 148l19 8 52-43 42 44-32-18-10-20-8 21-20 9-12 17-12-6Z"/>
        <path fill="#e5eef5" d="M0 233 65 242 124 259 284 245 380 233 445 206 514 232 635 204V280H0Z"/>
        <path fill="#d7e5ef" d="M0 248 55 255 102 263 255 271 348 259 432 242 542 250 630 225V280H0Z"/>
        <path fill="#c8dce9" d="M0 261 170 274 251 273 411 264 611 236V280H0Z"/>
      </svg>
      <svg className="terrain" viewBox="0 0 710 280" preserveAspectRatio="none">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#B9CBDB"/><stop offset=".6" stopColor="#E8F0F7"/><stop offset="1" stopColor="#DFE9F1"/>
        </linearGradient>
        <radialGradient id="alpenglow">
          <stop stopColor="#F8FAFC"/><stop offset=".45" stopColor="#CBD5E1" stopOpacity=".52"/>
          <stop offset="1" stopColor="#CBD5E1" stopOpacity="0"/>
        </radialGradient>
        <linearGradient id="snowLight" x2=".2" y2="1">
          <stop stopColor="var(--summit)"/><stop offset=".45" stopColor="var(--snowcap)"/>
          <stop offset="1" stopColor="#C9DCEB"/>
        </linearGradient>
        <linearGradient id="valley" x2="0" y2="1">
          <stop stopColor="#4B637A"/><stop offset="1" stopColor="#1E293B"/>
        </linearGradient>
        <linearGradient id="shade" x2=".45" y2="1">
          <stop stopColor="var(--shadow)"/><stop offset="1" stopColor="#94A3B8"/>
        </linearGradient>
        <linearGradient id={freezeId} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#E2E8F0" stopOpacity=".56"/>
          <stop offset=".55" stopColor="#E2E8F0" stopOpacity=".22"/>
          <stop offset="1" stopColor="#E2E8F0" stopOpacity=".06"/>
        </linearGradient>
      </defs>
      <path fill="url(#sky)" d="M0 0H710V280H0Z"/>
      <g className="solarArc"><g className="sun">
        <circle cx="456" cy="44" r="144" fill="url(#alpenglow)"/>
        <circle cx="456" cy="44" r="44" fill="#ffdda3" opacity=".42"/>
        <circle cx="456" cy="44" r="30" fill="var(--disc)"/></g>
      </g>
      <g className="clouds" fill="#F8FAFC" opacity=".5">
        <path d="M103 50q82 0 101-4t60-2q38 9 75 7l-56 5-87-1ZM156 95l117-4 38 5Z"/>
        <path d="m446 70 47-4 13 1 52-9 34 6 23-3 95-14v10l-63 6-37 6-90 1zM438 97l51-7 3 2 72 4-76 3z"/>
      </g>
      <g className="sceneStars" fill="#fff">
        <circle cx="38" cy="26" r="1.2"/><circle cx="86" cy="64" r=".9"/><circle cx="132" cy="34" r="1"/>
        <circle cx="184" cy="74" r=".8"/><circle cx="252" cy="30" r="1.1"/><circle cx="324" cy="58" r=".8"/>
        <circle cx="566" cy="32" r="1"/><circle cx="618" cy="62" r=".8"/><circle cx="684" cy="28" r="1.1"/>
        <circle cx="702" cy="82" r=".8"/><circle cx="74" cy="112" r=".8"/><circle cx="392" cy="24" r=".9"/>
      </g>
      <path fill="var(--far)" d="M0 162 142 130 210 81 253 123 298 102 344 136 447 126 518 98 548 119 611 78 673 111 710 75V280H0Z"/>
      <path fill="#edf6fc" d="m180 103 30-22 43 42-29-21-5 5-9-16-15 12 5-9ZM535 133l76-55 62 33-45-14-17-13-15 21 4-11Z"/>
      <path fill="url(#shade)" d="m45 223 96-49 62-23 16-22 47-17 34-29 23 8 22-19 14 1 39-43 13 20 13 4 15 28 15 4 33 40 32-12 28 12 97-25 66 34v145H0Z"/>
      <path fill="url(#snowLight)" d="m141 174 62-23 16-22 47-17 34-29 23 8 22-19 14 1 39-43-7 32-17 15 5 8-29 15-23 33 4-18-45 28 15-22-43 16 14-19-38 15-11 21Z"/>
      <path fill="var(--glaze)" d="m398 30 13 20 13 4 15 28 15 4 33 40-29-23-20-2-7-15-13-4-10-20-10 6 5-13Zm-20 64-21 37-57 33 25-27 8 2Zm27-16 22 41-19-14-27 15Z"/>
      <path fill="var(--shadow)" opacity=".82" d="m398 30-3 22-15 26 10-6 17-17Zm11 42 13 16 12 4 7 19 37 23-25-3-12-11-11 1Zm-101 47 42-27-24 20-10 2-13 20-21 4ZM268 139l-14 15-39 17 18-17Z"/>
      <path fill="#f7fbff" d="m306 87-24 21-21 8 12-1-44 18 2-5 34-17 35-28Zm92-57-26 37 10-2 7-12Z"/>
      <path fill="var(--east)" d="m385 201 92-60 45-14 26-25 18 6 29-15 28-25 9 2 43-38 35 28v220Z"/>
      <path fill="url(#snowLight)" d="m475 144 47-17 26-25 18 6 29-15 28-25 9 2 43-38 35 28-27-13-8-11-11 32-19 6 5 7-13 4-33 31 15-25-37 19-23 4-1 8-31 10Z"/>
      <path fill="var(--shadow)" d="m675 32-1 28-20 24 3 7-26 28 34-22-6 23 26-41 25 15V60l-26-10Z"/>
      <g fill="#edf8ff" opacity=".68">
        <path d="m398 30-6 13-12 16-12 10 8-11zm-29 68-14 29-31 18 9-9 15-8zm39-29 9 11 3 14 18 14-20-7-8-18zm-8 20-9 19-13 8 6 1-8 8 27-14z"/>
        <path d="m676 41-5 20-26 32 7-16 10-9zm-56 53-29 25-8 1 16-10zm57-24-2 17 17-1-12-6z"/>
      </g>
      <path className="valleyMist" opacity=".31" fill="#fff" d="M6 179q89-27 151-20t152-4q-60 15-150 10zm426-42q52-7 90-6t161-14l-99 19-109 6z"/>
      <path fill="var(--far)" d="m0 205 211-43 90 18 124-53 108 36 177-64v181H0Z"/>
      <path fill="url(#valley)" d="m0 224 216-39 103 20 148-54 63 12 180-55v172H0Z"/>
      <path fill="#334155" d="m0 214 101-30 186 23 100 19 159-35 164-33v122H0Z"/>
      <g fill="var(--grove)">
        <path d="M0 224Q124 264 260 231T490 225L710 171V280H0Z"/>
      </g>
      <g fill="var(--pine)">
        <path d="M0 252Q100 287 240 254T490 258L710 196V280H0Z"/>
      </g>
      <g className="sceneLodges">
        <g transform="translate(138 235)">
          <path d="M-3 15 12 1 27 15Z" fill="var(--shadow)"/>
          <rect y="15" width="24" height="16" rx="1.5" fill="var(--glaze)"/>
          <rect className="lodgeWindow" x="6" y="19" width="4" height="5.5" rx="1"/>
          <rect className="lodgeWindow" x="14" y="19" width="4" height="5.5" rx="1"/>
          <rect className="lodgeDoor" x="10" y="24" width="4" height="7" rx=".6"/>
        </g>
        <g transform="translate(632 184)">
          <path d="M-3 14 11 1 25 14Z" fill="var(--shadow)"/>
          <rect y="14" width="22" height="15" rx="1.5" fill="var(--glaze)"/>
          <rect className="lodgeWindow" x="5" y="18" width="4" height="5" rx="1"/>
          <rect className="lodgeWindow" x="13" y="18" width="4" height="5" rx="1"/>
        </g>
      </g>
      <g className="scenePines" fill="var(--pine)">
        <path d="M34 233l-11 21h22zM34 247l-14 25h28z"/>
        <path d="M68 246l-9 17h18zM68 257l-12 20h24z" opacity=".9"/>
        <path d="M102 251l-8 15h16zM102 260l-10 18h20z" opacity=".85"/>
        <path d="M676 231l-10 19h20zM676 244l-13 24h26z"/>
        <path d="M646 242l-8 16h16zM646 253l-11 20h22z" opacity=".9"/>
        <path d="M603 252l-7 13h14zM603 260l-9 17h18z" opacity=".82"/>
      </g>
      <g className="scenePines" fill="var(--snowcap)" opacity=".55">
        <path d="M34 233l-3 6h6zM68 246l-2.5 5h5zM102 251l-2 4h4zM676 231l-3 5.5h6zM646 242l-2 4h4z"/>
      </g>
      <rect className="mist" width="710" height="280" fill="#94A3B8"/>
      <g strokeLinejoin="round" strokeLinecap="round">
        <path d="M212 229Q238 209 272 215T332 203Q338 196 315 194T319 185L429 164 553 181" stroke="#193c5a" strokeWidth="5" fill="none"/>
        <path d="M212 229Q238 209 272 215T332 203Q338 196 315 194T319 185L429 164" stroke="#fff" strokeWidth="2.5" fill="none"/>
        <path d="M429 164 553 181" stroke="#fff" strokeWidth="2.5" strokeDasharray="5 6"/>
        <path d="M553 181Q585 193 598 172T630 158L659 146" stroke="#193c5a" strokeWidth="5" fill="none"/>
        <path d="M553 181Q585 193 598 172T630 158L659 146" stroke="#fff" strokeWidth="2.5" fill="none"/>
      </g>
      {sweep>0 && <path key={sweep} className="directionSweep" data-reversed={reversed} pathLength="100"
        d="M212 229Q238 209 272 215T332 203Q338 196 315 194T319 185L429 164 553 181Q585 193 598 172T630 158L659 146"
        fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round"/>}
      {freeze && <g className="freezeBand" data-kind={freeze.kind} data-altitude={freeze.altitudeM ?? ""}
        style={{ transform: `translateY(${freeze.y}px)` }}>
        <rect className="freezeVeil" x="0" y="-280" width="710" height="280" fill={`url(#${freezeId})`}/>
        <line className="freezeLine" x1="0" x2="710" y1="0" y2="0"/>
      </g>}
      </svg>
    </div>
    {freeze && <span className="freezePill" data-kind={freeze.kind}>{freeze.label}</span>}
  </>;
}

export function Range({ start, sweep, highlight, active, head, open, quiet, selected, latestOnly }: {
  start:number; sweep:number; highlight:number; active:number | undefined; head:WindowDecision|null; open:(index:number)=>void;
  quiet:boolean; latestOnly:boolean; selected:number | undefined
}) {
  const focus = selected;
  const point = focus===undefined ? undefined : head?.checkpoints[focus];
  const at = focus===undefined ? undefined : points[focus];
  const snow = quiet || !head ? 0 : Math.max(...head.checkpoints.slice(2).map(p=>p.snowfallCm));
  const freeze = head ? freezingLevel(head.checkpoints) : undefined;
  return <div className="range" data-snow={snow>=3 ? "heavy" : snow>0 ? "light" : "none"} role="group" aria-label="Corridor checkpoints">
  <RangeArtwork freeze={freeze} sweep={sweep} reversed={start===4}/>
  <div className="sceneTint" aria-hidden="true"/>
  <div className="routePins" data-spotlight={selected!==undefined}>
  {points.map(([x,y,name], index) => <button key={name} disabled={!head} aria-pressed={selected===index}
    aria-current={index === start ? "location" : undefined}
    data-dimmed={selected!==undefined && selected!==index} className={"pin" + (index === active ? " selected" : "") + (index === highlight ? " worst" : "")}
    style={{left:x/710*100+"%",top:y/280*100+"%"}} aria-label={"Inspect " + name + " by hour" + (index === start ? " · Trip origin" : "")}
    onClick={()=>open(index)}>
    <span>{name}</span>
  </button>)}
  {point && at && <div className="mapReading pinTooltip" data-index={focus} aria-hidden="true"
    style={{left:at[0]/710*100+"%",bottom:100-at[1]/280*100+"%"}}>
    <span><strong>{point.snowfallCm.toFixed(2)} cm</strong>{selected!==undefined && <> · {point.tempC.toFixed(1)}°C</>}</span>
    {!latestOnly && point.snowfallChangeCm!==null && <small>{signed(point.snowfallChangeCm)} cm since first run</small>}
  </div>}
  </div>
  </div>;
}
