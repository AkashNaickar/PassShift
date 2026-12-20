// Small illustrations keep their silhouettes readable at phone sizes.
export function SavedTrail() {
  return <svg className="savedTrail" width="118" height="72" viewBox="0 0 118 72" aria-hidden="true">
    <ellipse cx="58" cy="65" rx="50" ry="4" fill="#dbe5ee"/>
    <path fill="#e2f2fb" stroke="#93abc1" strokeLinejoin="round" d="M12 21L43 10 74 19 102 10 108 55 76 64 41 55 5 64Z"/>
    <path d="M43 10L74 19 76 64 41 55Z" fill="#bed6e8"/>
    <path d="M11 32L26 24 30 26 42 17 61 35 69 33 82 39 103 25M9 45L22 39 42 34 63 50 75 51 105 35" fill="none" stroke="#fff" strokeWidth="2"/>
    <path d="M22 53C14 40 66 57 54 43S71 42 86 27" fill="none" stroke="#174862" strokeWidth="2" strokeDasharray="3 4" strokeLinecap="round"/>
    <circle cx="22" cy="53" r="4" fill="#0f766e" stroke="white" strokeWidth="2"/>
    <path d="M86 30Q61 6 86 2Q111 6 86 30" fill="#d97706" stroke="#fff" strokeWidth="2"/>
    <circle cx="86" cy="13" r="4" fill="#fff"/>
    <path d="M29 35L44 13 50 21 56 15 69 35Z" fill="#344e6c"/>
    <path d="M38 22L44 13 50 21 46 20 44 24 42 21ZM51 21L56 15 62 24 56 21 54 23Z" fill="white"/>
  </svg>;
}

export function PassRoad({slot,reversed}:{slot:number;reversed:boolean}) {
  const sun=[18,34,56,78][slot]??34;
  return <svg className="passRoad" viewBox="0 0 96 64" width="84" height="56" aria-hidden="true">
    <path d="M3 57A45 45 0 0 1 93 57Z" fill={slot===0?"#cedcef":slot===3?"#ffecd8":"#e0f2fe"}/>
    <circle className="passSun" cx={sun} cy={slot===0||slot===3?32:19} r="8" fill="#ffb85b"/>
    <path fill="#718aa9" d="M1 52L22 26 33 33 54 7 69 28 78 22 95 52Z"/>
    <path d="M54 7L58 28 68 43 95 52 78 22 69 28Z" fill="#354c69"/>
    <path d="M39 26L54 7 65 22 56 18 53 25 49 20ZM69 29L78 22 86 36 76 29Z" fill="white"/>
    <g transform={reversed?"translate(96 0) scale(-1 1)":undefined}>
      <path d="M1 40L24 37 45 44 74 34 95 40V58H1Z" fill="#22465b"/>
      <path d="M35 58Q69 52 49 48T58 39L61 39Q45 44 59 46T57 58" fill="#fff0ce"/>
      <path d="M4 56L11 35 18 56M15 56L22 30 30 56M74 57L81 38 88 57" fill="#102d3e"/>
    </g>
  </svg>;
}

export function TunnelRadio({playing}:{playing:boolean}) {
  return <svg className="tunnelRadio" data-playing={playing} viewBox="0 0 72 56" width="64" height="50" aria-hidden="true">
    <path d="M1 48L12 28 18 31 32 8 48 30 54 24 71 48Z" fill="#7c96b4"/>
    <path d="M32 8L35 26 47 43 71 48 54 24 48 30Z" fill="#284260"/>
    <path d="M22 24L32 8 43 23 34 18 31 24 28 20Z" fill="#e9f5ff"/>
    <path d="M17 48V38A15 15 0 0 1 47 38V48" fill="#142339" stroke="#cddce8" strokeWidth="3"/>
    <path d="M13 54L29 38H35L53 54" fill="#688097"/>
    <path d="M32 53V38" stroke="white" strokeDasharray="4 3" strokeWidth="2"/>
    <path d="M25 35V38M39 35V38" stroke="#fbb34e" strokeWidth="3" strokeLinecap="round"/>
    <g stroke="#0f766e" strokeWidth="3" fill="none" strokeLinecap="round">
      <path d="M49 17Q54 12 59 17"/><path d="M45 12Q54 4 63 12"/><path d="M41 7Q54-4 67 7"/>
    </g>
  </svg>;
}
