import { useId, useLayoutEffect, useRef } from "react";
import { signed } from "@passshift/shared/driver";
import type { WindowDecision } from "./api";
import { freezingLevel, type FreezingLevel } from "./instruments";

// Original alpine illustration. The route is schematic, not a navigation map.
const points = [[212,229,"Manali"],[319,185,"Solang"],[429,164,"South Portal"],[553,181,"North Portal"],[659,146,"Sissu"]] as const;

export function RangeArtwork({ freeze, sweep = 0, reversed = false }: {
  freeze?: FreezingLevel | undefined; sweep?: number; reversed?: boolean;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const id = (name: string) => `${uid}-${name}`;
  const freezeId = id("freeze");
  const terrain = useRef<SVGSVGElement>(null);
  // The terrain stretches with the route pins. Undo only that stretch for the sun.
  useLayoutEffect(() => {
    const svg = terrain.current;
    if (!svg || typeof ResizeObserver === "undefined") return;
    const fit = (width: number, height: number) => {
      if (width && height) svg.style.setProperty("--solar-fit", String(710 * height / (280 * width)));
    };
    fit(svg.clientWidth, svg.clientHeight);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) fit(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  return <>
    <div className="panorama" aria-hidden="true">
      <svg className="foothills" viewBox="0 0 1120 280" preserveAspectRatio="none">
      <path fill="var(--far)" opacity=".36" d="M0 157l32 28 54-14 16 7 41-30 19 8 52-43 42 44 16-5 49 29 32-17 42 18 66-64 27 23 47-15 59 69 66 35v50H0Z"/>
      <path fill="var(--summit)" opacity=".7" d="M143 148l19 8 52-43 42 44-32-18-10-20-8 21-20 9-12 17-12-6Z"/>
      <path fill="#e5eef5" d="M0 233 65 242 124 259 284 245 380 233 445 206 514 232 635 204V280H0Z"/>
      <path fill="#d7e5ef" d="M0 248 55 255 102 263 255 271 348 259 432 242 542 250 630 225V280H0Z"/>
      <path fill="#c8dce9" d="M0 261 170 274 251 273 411 264 611 236V280H0Z"/>
    </svg>
    <svg ref={terrain} className="terrain" viewBox="0 0 710 280" preserveAspectRatio="none">
    <defs>
      <g id={id("cedar")}>
        <path d="M0 0 -4 10 -2 9 -7 18 -4 17 -10 29 -5 27 -13 39 13 39 5 27 10 29 4 17 7 18 2 9 4 10Z"/>
        <path fill="#a0cadd" opacity=".56" d="M0 0 -4 10 -1 8 0 5 3 8ZM-2 10 -7 18 -2 16 0 13ZM-4 19 -10 29 -6 27 -2 21Z"/>
      </g>
      <linearGradient className="sunrise" id={id("sky")} x2="0" y2="1">
        <stop stopColor="#b9d7ea"/><stop offset=".6" stopColor="#fff5e2"/><stop offset="1" stopColor="#e2eff8"/>
      </linearGradient>
      <radialGradient id={id("alpenglow")}>
        <stop stopColor="#fffde8"/>
        <stop offset=".17" stopColor="#fff2be" stopOpacity=".88"/>
        <stop offset=".33" stopColor="#ffdda6" stopOpacity=".46"/>
        <stop offset=".64" stopColor="#ffdfb4" stopOpacity=".18"/>
        <stop offset="1" stopColor="#ffdfb4" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={id("sunDisk")} x2="0" y2="1">
        <stop stopColor="#fffef5"/><stop offset="1" stopColor="var(--disc)"/>
      </linearGradient>
      <linearGradient id={id("haze")} x2="0" y2="1">
        <stop stopColor="#e6f5ff" stopOpacity="0"/><stop offset="1" stopColor="#e6f5ff" stopOpacity=".38"/>
      </linearGradient>
      <linearGradient id={id("snowLight")} x2=".2" y2="1">
        <stop stopColor="var(--summit)"/><stop offset=".45" stopColor="var(--snowcap)"/>
        <stop offset="1" stopColor="#addbea"/>
      </linearGradient>
      <linearGradient id={id("valley")} x2="0" y2="1">
        <stop stopColor="#599bb1"/><stop offset="1" stopColor="#174968"/>
      </linearGradient>
      <linearGradient id={id("shade")} x2=".45" y2="1">
        <stop stopColor="var(--shadow)"/><stop offset="1" stopColor="#87bdd2"/>
      </linearGradient>
    <linearGradient id={freezeId} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#F1F6FB" stopOpacity=".55"/><stop offset=".55" stopColor="#F1F6FB" stopOpacity=".22"/><stop offset="1" stopColor="#F1F6FB" stopOpacity=".06"/>
        </linearGradient>
    </defs>
    <path fill={"url(#" + id("sky") + ")"} d="M0 0H710V280H0Z"/>
    <g className="clouds" fill="#fff">
      <path opacity=".32" d="M90 53Q144 53 186 45T252 44Q278 50 325 49Q205 59 90 53ZM168 91Q240 82 291 91Z"/>
      <path opacity=".4" d="M475 74Q510 72 543 63T600 60Q635 66 722 42L749 49Q642 74 475 74Z"/>
      <path opacity=".22" d="M232 26Q272 20 285 23T340 26ZM412 92Q493 82 554 92Z"/>
    </g>
    <g className="solarArc">
      <g className="sun">
        <circle r="118" fill={`url(#${id("alpenglow")})`}/>
        <circle r="19" fill={`url(#${id("sunDisk")})`}/>
      </g>
    </g>
    <g className="snowMotes" pointerEvents="none">
      {Array.from({length:20},(_,i)=><circle key={i} cx={124 + i*107 % 577} cy={8 + i*31 % 91}
        r={i%3===0 ? 1.35 : .85} fill="#fff"
        style={{animationDelay:-i*1.9+"s", animationDuration:10+i%7+"s"}}/>)}
    </g>
    <path fill="var(--far)" d="M0 162 142 130 210 81 253 123 298 102 344 136 447 126 518 98 548 119 611 78 673 111 710 75V280H0Z"/>
    <path fill="#edf6fc" d="m180 103 30-22 43 42-29-21-5 5-9-16-15 12 5-9ZM535 133l76-55 62 33-45-14-17-13-15 21 4-11Z"/>
    <path fill={`url(#${id("haze")})`} d="M0 70H710V159H0Z"/>
    <g className="summitWind" fill="#fff">
      <path d="M398 31Q411 22 422 27T458 25Q438 34 422 30T398 31Z"/>
      <path opacity=".65" d="M403 33Q424 34 439 38Q418 37 403 33Z"/>
    </g>
    <path fill={"url(#" + id("shade") + ")"} d="m45 223 96-49 62-23 16-22 47-17 34-29 23 8 22-19 14 1 39-43 13 20 13 4 15 28 15 4 33 40 32-12 28 12 97-25 66 34v145H0Z"/>
    <path fill={"url(#" + id("snowLight") + ")"} d="m141 174 62-23 16-22 47-17 34-29 23 8 22-19 14 1 39-43-7 32-17 15 5 8-29 15-23 33 4-18-45 28 15-22-43 16 14-19-38 15-11 21Z"/>
    <path fill="var(--glaze)" d="m398 30 13 20 13 4 15 28 15 4 33 40-29-23-20-2-7-15-13-4-10-20-10 6 5-13Zm-20 64-21 37-57 33 25-27 8 2Zm27-16 22 41-19-14-27 15Z"/>
    <path fill="var(--shadow)" opacity=".82" d="m398 30-3 22-15 26 10-6 17-17Zm11 42 13 16 12 4 7 19 37 23-25-3-12-11-11 1Zm-101 47 42-27-24 20-10 2-13 20-21 4ZM268 139l-14 15-39 17 18-17Z"/>
    <path fill="#f7fbff" d="m306 87-24 21-21 8 12-1-44 18 2-5 34-17 35-28Zm92-57-26 37 10-2 7-12Z"/>
    <path fill="var(--east)" d="m385 201 92-60 45-14 26-25 18 6 29-15 28-25 9 2 43-38 35 28v220Z"/>
    <path fill={"url(#" + id("snowLight") + ")"} d="m475 144 47-17 26-25 18 6 29-15 28-25 9 2 43-38 35 28-27-13-8-11-11 32-19 6 5 7-13 4-33 31 15-25-37 19-23 4-1 8-31 10Z"/>
    <path fill="var(--shadow)" d="m675 32-1 28-20 24 3 7-26 28 34-22-6 23 26-41 25 15V60l-26-10Z"/>
    <g fill="#edf8ff" opacity=".68">
      <path d="m398 30-6 13-12 16-12 10 8-11zm-29 68-14 29-31 18 9-9 15-8zm39-29 9 11 3 14 18 14-20-7-8-18zm-8 20-9 19-13 8 6 1-8 8 27-14z"/>
      <path d="m676 41-5 20-26 32 7-16 10-9zm-56 53-29 25-8 1 16-10zm57-24-2 17 17-1-12-6z"/>
    </g>
    <path className="valleyMist" opacity=".31" fill="#fff" d="M6 179q89-27 151-20t152-4q-60 15-150 10zm426-42q52-7 90-6t161-14l-99 19-109 6z"/>
    <path fill="var(--far)" d="m0 205 211-43 90 18 124-53 108 36 177-64v181H0Z"/>
    <path fill={"url(#" + id("valley") + ")"} d="m0 224 216-39 103 20 148-54 63 12 180-55v172H0Z"/>
    <path fill="#256180" d="m0 214 101-30 186 23 100 19 159-35 164-33v122H0Z"/>
    <g fill="var(--grove)">
      <path d="M0 224Q124 264 260 231T490 225L710 171V280H0Z"/>
    </g>
    <g fill="var(--pine)">
      <path d="M0 252Q100 287 240 254T490 258L710 196V280H0Z"/>
    </g>
    <g transform="translate(550 234)">
      <path fill="#b4d6e8" opacity=".6" d="M-21 9Q3 2 40 4L3 10Z"/>
      <path fill="#0b2132" d="M0 8V-3L8-11H26L33-3V5ZM20-9V-16H23V-9Z"/>
      <path fill="#d5ebf4" d="M-3-2L7-13H26L35-4H16L8-10L0-2Z"/>
      <path fill="#ffcf86" d="M6 0H10V5H6ZM19-1H22V3H19ZM25-1H28V3H25Z"/>
      <path className="chimneySmoke" fill="#eaf7ff" d="M21-16Q16-21 23-25T22-37Q36-29 26-24T23-16Z"/>
    </g>
    <g fill="#0b2132">
      {[108,134,153,174,279,306,322,600,620,637,673,694,708].map((x,i)=>{
        const h = 0.45 + (i*7%9)*0.1;
        const y = x>500 ? 277 - (x-550)*.32 : 279;
        return <use key={x} href={"#"+id("cedar")} transform={"translate("+x+" "+(y-38*h)+") scale("+h+")"}/>;
      })}
    </g>
    <rect className="mist" width="710" height="280" fill="#aec2d2"/>
    <g className="litRoute" strokeLinejoin="round" strokeLinecap="round">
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

export function Range({ start, sweep, highlight, active, head, open, hover, quiet, selected, latestOnly }: {
  start:number; sweep:number; highlight:number; active:number | undefined; head:WindowDecision|null; open:(index:number)=>void;
  hover:(index?:number)=>void; quiet:boolean; latestOnly:boolean; selected:number | undefined
}) {
  const focus = selected;
  const point = focus===undefined ? undefined : head?.checkpoints[focus];
  const at = focus===undefined ? undefined : points[focus];
  const snow = quiet || !head ? 0 : Math.max(...head.checkpoints.slice(2).map(p=>p.snowfallCm));
  const freeze = head ? freezingLevel(head.checkpoints) : undefined;
  return <div className="range" data-snow={snow>=3 ? "heavy" : snow>0 ? "light" : "none"} role="group" aria-label="Corridor checkpoints">
  <RangeArtwork freeze={freeze} sweep={sweep} reversed={start===4}/>
  <div className="sceneTint" aria-hidden="true"/>
  <div className="routePins" data-spotlight={active!==undefined}>
  {points.map(([x,y,name], index) => <button key={name} disabled={!head} aria-pressed={selected===index}
    aria-current={index === start ? "location" : undefined}
    data-dimmed={active!==undefined && active!==index} className={"pin" + (index === active ? " selected" : "") + (index === highlight ? " worst" : "")}
    style={{left:x/710*100+"%",top:y/280*100+"%"}} aria-label={"Inspect " + name + " by hour" + (index === start ? " · Trip origin" : "")}
    onMouseEnter={()=>hover(index)} onMouseLeave={()=>hover()} onFocus={()=>hover(index)} onBlur={()=>hover()}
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
