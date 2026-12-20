// A landmark identifies a stop. Only the snowfall layer comes from the forecast.
export function CheckpointArt({index, snow}:{index:number;snow:boolean}) {
  const portal = index===2 || index===3;
  return <svg className="checkpointArt" viewBox="0 0 72 52" aria-hidden="true">
    <path fill={snow?"#cadfeb":"#e3f1f8"} d="M3 43V27a33 24 0 0 1 66 0v16Z"/>
    <path fill="#93b5cd" d="M1 39 18 17 26 23 42 6 69 35V45H1Z"/>
    <path fill="#fff" d="M11 26 18 17 26 23 20 21 17 24 16 22ZM26 23 42 6 56 21 44 15 42 19 38 16Z"/>
    <path fill="#4d7990" d="M2 36 22 28 39 34 70 24 69 44H2Z"/>
    {index===4 && <path fill="#8cd2db" d="M4 35Q37 30 68 36L65 46H6Z"/>}
    <path fill="#d4e6f1" d="M0 40Q21 36 37 41T72 38L65 48H7Z"/>
    {(index===1?[9,18,28,47,59,65]:[9,61]).map((x,i)=>
      <path key={x} transform={`translate(${x} 42) scale(${i%2?.72:1})`} fill={i%2?"#297576":"#18495a"} d="M0-26 5-14 3-14 8-5 5-6 9 0H-9L-5-6-8-5-3-14-5-14Z"/>)}
    {index===0 && <g>
      <path fill="#925439" d="M17 42V29L27 20 39 29V42ZM37 42V32L46 24 55 32V42Z"/>
      <path stroke="#fff" strokeWidth="3" fill="none" d="M14 30 27 19 40 30M35 33 46 23 57 33"/>
      <path fill="#ffe1a3" d="M21 31h5v5h-5zM30 31h5v5h-5zM44 33h5v5h-5z"/>
    </g>}
    {portal && <g>
      <path fill={index===2?"#46657f":"#36596a"} d="M16 43V31a20 18 0 0 1 40 0v12Z"/>
      <path fill="#10283f" stroke="#bed4df" strokeWidth="2" d="M22 43V32a14 13 0 0 1 28 0v11Z"/>
      <path fill="#71899b" d="M31 35H41L56 49H16Z"/>
      <path stroke="#fff" strokeDasharray="3 2" d="M36 36V49"/>
      <path stroke="#ffbb62" strokeWidth="2" d="M32 23h8"/>
    </g>}
    {snow && <g className="checkpointFlakes" fill="#fff">
      {[13,24,34,49,59].map((x,i)=><circle key={x} cx={x} cy={10+i*7%16} r="1.45"/>)}
    </g>}
  </svg>;
}
