import { useId } from "react";

export type PikuMood = "idle" | "hello" | "listening" | "thinking" | "speaking" | "attentive";

// The same silhouette is used on the launcher, on the radio and in the transcript.
export function Piku({mood="idle",size=40}:{mood?:PikuMood;size?:number}) {
  return <svg className="piku" data-mood={mood} width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true">
    <path d="M12 94Q13 71 46 71T85 94Q53 104 12 94" fill="#116663"/>
    <path d="M19 91Q23 74 46 76L43 99 25 96Z" fill="#21948a"/>
    <path d="M59 77L77 96 64 98 49 81" fill="#ffbc69"/>
    <g className="pikuHead" stroke="#0c1929" strokeWidth="2.4" strokeLinejoin="round">
      <g className="pikuEar"><circle cx="19" cy="34" r="14" fill="#b27c54"/><circle cx="19" cy="34" r="8" fill="#614135" stroke="none"/></g>
      <circle cx="80" cy="33" r="14" fill="#b27c54"/><circle cx="80" cy="33" r="8" fill="#664035" stroke="none"/>
      <path d="M16 50C17 29 31 21 50 21S84 32 85 51C96 76 74 86 50 86S4 75 16 50" fill="#ce9366"/>
      <path d="M19 61C29 67 33 52 49 52S68 66 82 60C85 75 68 83 50 83S16 76 19 61" fill="#fff1d9" stroke="none"/>
      <path d="M20 41Q19 17 36 12Q63 1 79 29L81 42" fill="#e78033"/>
      <path d="M30 30Q31 15 44 10M45 29Q43 17 48 10M61 30Q59 16 53 11" stroke="#ffbc62" strokeWidth="3"/>
      <path d="M18 32Q45 24 80 30Q85 30 85 41Q84 44 80 43Q44 38 18 45Q14 45 14 39T18 32" fill="#ffbc66"/>
      <circle cx="40" cy="10" r="7" fill="#ffe0aa"/>
      <path d="M46 30H61V41H46Z" stroke="none" fill="#14283d"/>
      <path d="M48 39L53 32 59 39H55V37Q53 34 52 37V39Z" fill="#fff"/>
      <g className="pikuEyes" stroke="none" fill="#101a27">
        <ellipse cx="34" cy="52" rx="4" ry="5"/><ellipse cx="67" cy="52" rx="4" ry="5"/>
        <circle cx="35" cy="50" r="1.4" fill="#fff"/><circle cx="68" cy="50" r="1.4" fill="#fff"/>
      </g>
      <path d="M45 58Q50 55 55 58Q51 65 45 58" fill="#142132"/>
      <path d="M50 61V64M41 64Q46 70 50 64Q54 70 59 64" strokeLinecap="round"/>
      <ellipse className="pikuMouth" cx="50" cy="68" rx="4" ry="3.5" fill="#482431" stroke="none"/>
      <path d="M22 58L28 59M72 58L78 57" stroke="#f9b29a" strokeWidth="4" strokeLinecap="round"/>
      <path d="M24 76Q52 88 77 74L78 84Q51 97 22 85Z" fill="#ffad55"/>
      <rect x="78" y="40" width="14" height="24" rx="6" fill="#345675"/>
      <path d="M84 49V55" stroke="#7dd3fc" strokeLinecap="round"/>
      <path d="M86 62Q84 71 67 70" strokeWidth="3"/>
      <rect x="60" y="67" width="11" height="6" rx="3" fill="#1c374d"/>
    </g>
    {mood==="hello" && <g className="pikuPaw" stroke="#0c1929" strokeWidth="2.2">
      <path d="M10 89L3 72Q0 61 7 60T16 71Q21 64 24 70L20 87Z" fill="#38aa9f"/>
      <path d="M7 84L21 79 24 86 11 92Z" fill="#ecfaf6"/>
    </g>}
  </svg>;
}

export function RadioRidge() {
  const id=useId();
  return <svg className="radioRidge" viewBox="0 0 420 112" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="#102039"/><stop offset=".63" stopColor="#52668b"/><stop offset="1" stopColor="#ffb87b"/></linearGradient></defs>
    <path fill={"url(#"+id+")"} d="M0 0H420V112H0Z"/>
    <circle cx="323" cy="59" r="19" fill="#ffe0ae"/>
    <path fill="#536885" d="M0 74L72 30 88 43 107 40 177 87 226 58 243 69 286 37 313 65 338 54 385 76 420 43V112H0Z"/>
    <path fill="#ffd8b6" d="M16 65L72 30 55 55 54 46ZM88 43L107 40 126 53 106 47 96 50ZM243 69L286 37 276 57 273 52ZM286 37L313 65 293 54Z"/>
    <path fill="#243b5b" d="M0 53L40 76 73 61 128 87 176 75 223 92 281 66 308 78 367 49 420 70V112H0Z"/>
    <path fill="#102039" d="M0 69L35 78 65 75 141 101 260 95 315 86 372 73 420 81V112H0Z"/>
    <path fill="none" stroke="#ffc079" strokeWidth="1.4" d="M0 96Q83 75 160 107M244 112Q273 94 335 96T369 87Q357 84 420 85"/>
    <g fill="#ecf6ff">{Array.from({length:12},(_,i)=><circle key={i} cx={12+i*73%398} cy={11+i*17%46} r={i%2?.8:1.2} opacity=".65"/>)}</g>
  </svg>;
}
