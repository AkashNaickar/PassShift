type AlpineFooterProps = {
  tab: number;
  onOpenProof: () => void;
  onOpenShortcuts: () => void;
};

type Star = readonly [x: number, y: number, r: number, opacity: number];
type Pine = readonly [x: number, y: number, scale: number];

const STARS: readonly Star[] = [
  [58,30,.8,.7],[92,48,.6,.5],[124,22,.7,.65],[152,60,.55,.45],[176,36,.9,.75],[204,76,.5,.4],
  [236,28,.65,.6],[268,52,.8,.7],[296,22,.55,.55],[316,88,.5,.35],[348,38,.9,.7],[382,66,.6,.5],
  [408,24,.7,.6],[440,50,.55,.45],[462,84,.5,.35],[494,30,.85,.72],[530,58,.65,.55],[562,20,.55,.5],
  [596,44,.75,.62],[624,80,.5,.4],[654,28,.6,.55],[690,54,.85,.7],[724,22,.55,.5],[748,70,.6,.45],
  [780,42,.7,.58],[812,88,.5,.35],[842,18,.65,.6],[872,56,.8,.62],[904,30,.55,.5],[934,74,.6,.42],
  [966,20,.8,.7],[986,48,.55,.5],[1008,90,.65,.45],[1022,34,.7,.62],[1048,68,.5,.42],[1070,18,.9,.72],
  [1090,86,.55,.4],[1112,60,.7,.58],[1124,22,.55,.5],[1182,20,.7,.6],[1178,68,.55,.45],
  [1136,86,.5,.38],[1190,48,.45,.5],[1118,96,.4,.35]
];

const PINES_BACK: readonly Pine[] = [
  [22,172,.42],[42,174,.55],[62,170,.4],[86,176,.5],[120,168,.38],[142,170,.46],[176,172,.36],
  [214,170,.42],[244,174,.5],[270,172,.4],[310,174,.36],[346,172,.45],[378,176,.52],[418,172,.4],
  [452,176,.46],[488,174,.38],[528,172,.42],[562,178,.5],[600,174,.38],[634,176,.44],[668,172,.36],
  [702,176,.42],[734,172,.5],[762,170,.4],[794,172,.46],[824,170,.36],[850,172,.42],[880,168,.34],
  [904,166,.34],[966,168,.35],[994,164,.4],[1026,164,.36],[1108,164,.4],[1132,166,.44],[1160,166,.4],
  [1186,168,.5]
];

const PINES_MID: readonly Pine[] = [
  [12,188,.85],[34,186,.72],[58,190,.95],[82,186,.7],[108,184,.8],[136,186,.68],[164,190,.78],
  [196,186,.72],[228,190,.86],[258,186,.74],[286,190,.8],[318,186,.68],[354,190,.78],[392,186,.7],
  [428,190,.82],[464,186,.72],[498,190,.8],[534,186,.72],[572,192,.86],[610,188,.74],[648,192,.82],
  [686,188,.7],[722,192,.78],[756,186,.66],[790,184,.7],[820,180,.62],[846,178,.68],[874,176,.7],
  [896,172,.58],[952,174,.64],[978,172,.6],[1006,170,.62],[1122,172,.68],[1148,178,.8],[1176,176,.72],
  [1196,182,.9]
];

const PINES_FRONT: readonly Pine[] = [
  [6,214,1.5],[28,208,1.15],[48,212,1.35],[72,204,.95],[96,200,.85],[124,204,.98],[150,198,.8],
  [182,202,.9],[212,198,.78],[246,204,.9],[278,200,.78],[312,206,.86],[344,200,.74],[380,204,.82],
  [416,198,.7],[450,204,.8],[484,200,.72],[520,206,.8],[556,202,.74],[590,208,.86],[626,202,.72],
  [662,206,.8],[698,198,.68],[732,194,.62],[766,190,.58],[798,186,.52],[826,184,.56],[854,180,.5],
  [884,178,.46],[966,178,.48],[992,176,.46],[1020,176,.42],[1140,186,.64],[1158,198,.86],
  [1180,192,.8],[1198,208,1.25]
];

function reduceMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function PineRow({ pines }: { pines: readonly Pine[] }) {
  return <>
    {pines.map(([x, y, scale], index) => (
      <use key={`${x}-${y}-${index}`} href="#alpinePine" transform={`translate(${x} ${y}) scale(${scale})`} />
    ))}
  </>;
}

export function AlpineFooter({ tab, onOpenProof, onOpenShortcuts }: AlpineFooterProps) {
  function handleReplay() {
    if (tab === 4) {
      document.getElementById("prove-it")?.scrollIntoView({
        behavior: reduceMotion() ? "auto" : "smooth",
        block: "start"
      });
      return;
    }
    onOpenProof();
  }

  function handleBackToTop() {
    const top = document.querySelector<HTMLElement>("header .brand") ?? document.querySelector<HTMLElement>("header");
    if (top) {
      if (!top.hasAttribute("tabindex")) {
        top.tabIndex = -1;
        top.addEventListener("blur", () => top.removeAttribute("tabindex"), { once: true });
      }
      top.focus({ preventScroll: true });
    }
    window.scrollTo({ top: 0, left: 0, behavior: reduceMotion() ? "auto" : "smooth" });
  }

  return (
    <footer className="alpineFooter">
      <svg className="alpineFooterScene" viewBox="0 0 1200 214" preserveAspectRatio="xMaxYMax slice" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="alpineSky" x1="0" y1="0" x2="0" y2="214" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#091126" />
            <stop offset="0.24" stopColor="#101a37" />
            <stop offset="0.4" stopColor="#1b2749" />
            <stop offset="0.52" stopColor="#3a3c66" />
            <stop offset="0.6" stopColor="#775a78" />
            <stop offset="0.67" stopColor="#c38a84" />
            <stop offset="0.73" stopColor="#ecac8e" />
            <stop offset="0.8" stopColor="#f7c4a2" />
            <stop offset="1" stopColor="#f6c9a8" />
          </linearGradient>
          <radialGradient id="alpineHorizonGlow" cx="720" cy="148" r="440" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffd2ac" stopOpacity="0.58" />
            <stop offset="0.45" stopColor="#f3a789" stopOpacity="0.24" />
            <stop offset="1" stopColor="#f3a789" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="alpineBackRange" x1="0" y1="100" x2="0" y2="176" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#6a6388" />
            <stop offset="0.45" stopColor="#4c4c71" />
            <stop offset="1" stopColor="#343a5e" />
          </linearGradient>
          <linearGradient id="alpineSnow" x1="0" y1="100" x2="0" y2="130" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fff6ec" />
            <stop offset="1" stopColor="#d5d4ea" />
          </linearGradient>
          <linearGradient id="alpineMidRange" x1="0" y1="138" x2="0" y2="196" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#3a456b" />
            <stop offset="1" stopColor="#1e2949" />
          </linearGradient>
          <linearGradient id="alpineForeground" x1="0" y1="152" x2="0" y2="214" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#1a2644" />
            <stop offset="1" stopColor="#0a132a" />
          </linearGradient>
          <linearGradient id="alpineBase" x1="0" y1="180" x2="0" y2="214" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#0b152c" />
            <stop offset="1" stopColor="#060c1a" />
          </linearGradient>
          <radialGradient id="alpineTunnelGlow" cx="1068" cy="146" r="66" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffe0a6" stopOpacity="0.9" />
            <stop offset="0.38" stopColor="#f8a95d" stopOpacity="0.45" />
            <stop offset="0.72" stopColor="#e07d46" stopOpacity="0.14" />
            <stop offset="1" stopColor="#e07d46" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="alpineTunnelLight" cx="1068" cy="150" r="24" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fff4d4" />
            <stop offset="0.42" stopColor="#ffd184" />
            <stop offset="0.78" stopColor="#f09a4a" />
            <stop offset="1" stopColor="#b85f2b" />
          </radialGradient>
          <radialGradient id="alpineCabinHalo" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffc868" stopOpacity="0.72" />
            <stop offset="0.55" stopColor="#ff9f3d" stopOpacity="0.2" />
            <stop offset="1" stopColor="#ff9f3d" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="alpineRoad" x1="0" y1="156" x2="0" y2="214" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#f3d1b9" />
            <stop offset="0.48" stopColor="#d8d6e6" />
            <stop offset="1" stopColor="#b8c2de" />
          </linearGradient>
          <mask id="alpineMoonMask" maskUnits="userSpaceOnUse" x="-14" y="-14" width="28" height="28">
            <rect x="-14" y="-14" width="28" height="28" fill="#fff" />
            <circle cx="4.4" cy="-2.8" r="9.2" fill="#000" />
          </mask>
          <pattern id="alpineKulluTrim" width="24" height="6" patternUnits="userSpaceOnUse">
            <rect width="24" height="6" fill="#2b1a2c" />
            <path d="M0 3 6 0l6 3-6 3z" fill="#9d5b61" />
            <path d="M12 3l6-3 6 3-6 3z" fill="#6f7c99" />
            <path d="M6 1.6 9 3l-3 1.4L3 3z" fill="#d7a06b" />
            <path d="M18 1.6 21 3l-3 1.4L15 3z" fill="#b7a5c4" />
            <rect y="0.3" width="24" height="0.5" fill="#e0ad78" opacity="0.42" />
            <rect y="5.2" width="24" height="0.5" fill="#8e90ad" opacity="0.5" />
          </pattern>
          <path id="alpinePine" d="M0 0 L-7.5 0 L-3.8 -6 L-6 -6 L-2.6 -12.5 L-4.6 -12.5 L-1.4 -19.5 L-2.9 -19.5 L0 -27 L2.9 -19.5 L1.4 -19.5 L4.6 -12.5 L2.6 -12.5 L6 -6 L3.8 -6 L7.5 0 Z" />
        </defs>

        {/* Sky: dusky indigo settling into a peach horizon */}
        <rect width="1200" height="214" fill="url(#alpineSky)" />
        <ellipse cx="720" cy="148" rx="520" ry="88" fill="url(#alpineHorizonGlow)" />
        <g fill="#f6c3aa" opacity="0.14">
          <ellipse cx="336" cy="128" rx="128" ry="6" />
          <ellipse cx="566" cy="136" rx="92" ry="4.5" />
          <ellipse cx="922" cy="124" rx="144" ry="7" />
          <ellipse cx="1104" cy="134" rx="72" ry="4" />
        </g>

        {/* Pinpoint stars and one small crescent moon */}
        <g fill="#f8f4e8">
          {STARS.map(([cx, cy, r, opacity], index) => (
            <circle key={index} cx={cx} cy={cy} r={r} opacity={opacity} />
          ))}
        </g>
        <g transform="translate(1156 44)">
          <circle r="17" fill="#f6dfb8" opacity="0.07" />
          <circle r="10.5" fill="#f8e8c8" mask="url(#alpineMoonMask)" />
        </g>

        {/* Far snow-capped range */}
        <path
          d="M0 144 L44 136 L78 140 L108 130 L132 136 L150 124 L168 110 L186 122 L204 132 L238 138 L272 126 L310 138 L348 128 L372 140 L386 128 L402 102 L418 118 L432 128 L462 134 L488 120 L524 138 L552 146 L588 136 L612 126 L626 122 L642 112 L658 122 L680 134 L702 140 L730 130 L752 138 L766 124 L780 104 L794 118 L808 128 L838 142 L858 132 L874 124 L892 108 L908 120 L922 130 L950 140 L974 122 L988 112 L1002 102 L1018 114 L1034 126 L1062 136 L1092 124 L1120 134 L1136 124 L1150 112 L1164 122 L1178 130 L1200 122 L1200 214 L0 214 Z"
          fill="url(#alpineBackRange)"
        />
        <g fill="#2b3154" opacity="0.3">
          <path d="M168 110 L204 132 L214 162 L168 150 Z" />
          <path d="M402 102 L432 128 L414 162 L402 152 Z" />
          <path d="M780 104 L808 128 L820 162 L780 150 Z" />
          <path d="M892 108 L922 130 L932 160 L892 150 Z" />
          <path d="M1002 102 L1034 126 L1048 162 L1002 150 Z" />
          <path d="M1150 112 L1178 130 L1190 160 L1150 150 Z" />
        </g>
        <g fill="url(#alpineSnow)" opacity="0.94">
          <path d="M168 110 L151 123 L157 118 L162 126 L168 119 L174 127 L179 118 L184 121 Z" />
          <path d="M402 102 L389 122 L396 115 L400 125 L406 114 L411 126 L416 116 Z" />
          <path d="M642 112 L627 123 L633 118 L638 125 L643 117 L649 125 L654 119 L658 122 Z" />
          <path d="M780 104 L767 123 L773 117 L777 127 L782 116 L787 128 L791 117 L794 120 Z" />
          <path d="M892 108 L877 123 L883 117 L887 127 L893 117 L898 128 L903 117 L908 121 Z" />
          <path d="M1002 102 L985 117 L993 112 L998 122 L1005 111 L1010 124 L1015 112 L1020 116 Z" />
          <path d="M1150 112 L1136 123 L1142 118 L1146 127 L1152 117 L1157 127 L1161 117 L1164 121 Z" />
        </g>
        <g fill="#b9b4d2" opacity="0.72">
          <path d="M168 110 L184 121 L179 118 L174 127 L168 119 Z" />
          <path d="M402 102 L416 116 L411 126 L406 114 L400 125 Z" />
          <path d="M642 112 L658 122 L654 119 L649 125 L643 117 Z" />
          <path d="M780 104 L794 120 L791 117 L787 128 L782 116 Z" />
          <path d="M892 108 L908 121 L903 117 L898 128 L893 117 Z" />
          <path d="M1002 102 L1020 116 L1015 112 L1010 124 L1005 111 Z" />
          <path d="M1150 112 L1164 121 L1161 117 L1157 127 L1152 117 Z" />
        </g>

        {/* Overlapping slate ridges */}
        <path
          d="M0 158 L34 148 L62 154 L96 142 L128 150 L160 144 L190 152 L218 140 L244 150 L274 144 L304 154 L332 146 L362 156 L392 148 L424 156 L456 144 L486 152 L514 140 L540 148 L566 158 L594 150 L618 142 L646 152 L676 144 L706 154 L734 146 L762 154 L790 148 L818 156 L846 146 L872 154 L900 148 L926 156 L950 148 L978 154 L1004 146 L1030 154 L1056 146 L1082 154 L1108 144 L1132 152 L1158 142 L1180 150 L1200 146 L1200 214 L0 214 Z"
          fill="url(#alpineMidRange)"
        />
        <g fill="#4d5a84" opacity="0.28">
          <path d="M218 140 L246 150 L230 168 Z" />
          <path d="M514 140 L544 150 L526 168 Z" />
          <path d="M846 146 L820 156 L836 170 Z" />
          <path d="M1158 142 L1186 152 L1168 170 Z" />
        </g>
        <g fill="#d9deee">
          <path d="M218 140 L204 149 L210 147 L215 151 L220 143 L228 150 L236 147 Z" opacity="0.42" />
          <path d="M514 140 L499 150 L506 147 L511 152 L516 143 L524 150 L532 146 Z" opacity="0.4" />
          <path d="M846 146 L834 154 L840 152 L845 155 L850 148 L858 153 L864 151 Z" opacity="0.34" />
          <path d="M1158 142 L1144 151 L1150 148 L1155 153 L1160 144 L1168 151 L1174 148 Z" opacity="0.38" />
        </g>
        <path
          d="M0 158 L34 148 L62 154 L96 142 L128 150 L160 144 L190 152 L218 140 L244 150 L274 144 L304 154 L332 146 L362 156 L392 148 L424 156 L456 144 L486 152 L514 140 L540 148 L566 158 L594 150 L618 142 L646 152 L676 144 L706 154 L734 146 L762 154 L790 148 L818 156 L846 146 L872 154 L900 148 L926 156 L950 148 L978 154 L1004 146 L1030 154 L1056 146 L1082 154 L1108 144 L1132 152 L1158 142 L1180 150 L1200 146"
          fill="none" stroke="#7d86ab" strokeOpacity="0.2" strokeWidth="1"
        />

        {/* Foreground ridge and valley floor */}
        <path
          d="M0 176 L42 168 L82 172 L122 162 L160 170 L202 164 L244 172 L286 166 L332 174 L376 168 L424 176 L468 170 L512 176 L556 168 L600 176 L642 170 L686 178 L726 170 L764 166 L800 170 L836 162 L870 168 L900 164 L928 168 L958 162 L992 158 L1024 156 L1046 158 L1068 155 L1092 152 L1122 160 L1150 156 L1178 162 L1200 158 L1200 214 L0 214 Z"
          fill="url(#alpineForeground)"
        />
        <path
          d="M0 176 L42 168 L82 172 L122 162 L160 170 L202 164 L244 172 L286 166 L332 174 L376 168 L424 176 L468 170 L512 176 L556 168 L600 176 L642 170 L686 178 L726 170 L764 166 L800 170 L836 162 L870 168 L900 164 L928 168 L958 162 L992 158 L1024 156 L1046 158 L1068 155 L1092 152 L1122 160 L1150 156 L1178 162 L1200 158"
          fill="none" stroke="#f6b896" strokeOpacity="0.22" strokeWidth="1.1"
        />
        <g fill="#c7cde6">
          <path d="M742 170 C760 168 780 168 796 170 L792 176 C776 174 758 174 744 176 Z" opacity="0.24" />
          <path d="M1120 158 C1138 156 1154 156 1168 158 L1160 164 C1146 162 1134 162 1122 164 Z" opacity="0.2" />
          <path d="M246 204 C276 198 310 202 338 198 C318 206 280 210 246 204 Z" opacity="0.11" />
          <path d="M520 208 C552 202 588 204 618 200 C596 208 558 212 520 208 Z" opacity="0.09" />
        </g>
        <path
          d="M0 188 C120 180 220 192 340 186 C460 180 560 192 690 184 C810 178 900 190 1010 184 C1090 180 1150 184 1200 188 L1200 214 L0 214 Z"
          fill="url(#alpineBase)" opacity="0.88"
        />
        <g fill="none" stroke="#cbd0e8" strokeOpacity="0.14" strokeWidth="1.2" strokeLinecap="round">
          <path d="M64 190 C138 184 196 190 274 185" />
          <path d="M520 196 C596 188 662 194 742 186" />
          <path d="M800 181 C836 177 872 179 904 175" />
          <path d="M1128 193 C1152 189 1176 191 1200 187" />
        </g>

        {/* Tiny amber cabin */}
        <g>
          <rect x="914" y="154" width="28" height="13" rx="1" fill="#0d1630" />
          <polygon points="910,154 928,142 946,154" fill="#0a1228" />
          <polygon points="910,154 928,142 946,154 940,154 928,146.5 916,154" fill="#e4e2ee" opacity="0.72" />
          <rect x="935" y="143.5" width="3.5" height="7" fill="#0a1228" />
          <path d="M908 167 Q928 163 948 167" fill="none" stroke="#d7d6e8" strokeOpacity="0.38" strokeWidth="1.2" />
          <g className="alpineCabinPulse">
            <circle cx="922.5" cy="159.5" r="16" fill="url(#alpineCabinHalo)" />
            <circle cx="933.5" cy="159.5" r="16" fill="url(#alpineCabinHalo)" />
            <rect x="920" y="157.5" width="4.5" height="4.5" rx="0.6" fill="#ffd88f" />
            <rect x="931" y="157.5" width="4.5" height="4.5" rx="0.6" fill="#ffd88f" />
          </g>
        </g>

        {/* Luminous tunnel arch at right */}
        <g className="alpineTunnel">
          <ellipse cx="1068" cy="146" rx="72" ry="46" fill="url(#alpineTunnelGlow)" />
          <path d="M1043 159 V146 A25 25 0 0 1 1093 146 V159 Z" fill="#131d38" />
          <path d="M1046 159 V146 A22 22 0 0 1 1090 146 V159" fill="none" stroke="#ffb763" strokeWidth="5" opacity="0.34" />
          <path d="M1046 159 V146 A22 22 0 0 1 1090 146 V159" fill="none" stroke="#ffcf8a" strokeWidth="2.1" />
          <path d="M1052 159 V147 A16 16 0 0 1 1084 147 V159 Z" fill="url(#alpineTunnelLight)" />
          <ellipse cx="1068" cy="151" rx="8.5" ry="10.5" fill="#fff1c8" opacity="0.5" />
          <path d="M1052 159 V147 A16 16 0 0 1 1084 147" fill="none" stroke="#fff0c8" strokeWidth="1.2" opacity="0.75" />
        </g>

        {/* Pale winding road spilling off the bottom edge */}
        <path
          d="M1057 158 C1082 161 1106 167 1106 175 C1106 184 1072 184 1040 192 C1004 200 978 205 944 214 L984 214 C1010 205 1030 201 1060 194 C1092 187 1126 184 1126 173 C1126 162 1098 156 1078 155 Z"
          fill="url(#alpineRoad)"
        />
        <path d="M1057 158 C1082 161 1106 167 1106 175 C1106 184 1072 184 1040 192 C1004 200 978 205 944 214" fill="none" stroke="#fff3e4" strokeOpacity="0.45" strokeWidth="1.2" />
        <path
          d="M1068 159 C1090 163 1116 169 1116 174 C1116 181 1082 186 1048 193 C1014 200 990 205 962 214"
          fill="none" stroke="#7d82a4" strokeOpacity="0.5" strokeWidth="1.1" strokeDasharray="4 5"
        />
        <ellipse cx="1075" cy="163" rx="22" ry="7" fill="#ffc77c" opacity="0.2" />

        {/* Silhouetted pine forest */}
        <g fill="#1c2a4b"><PineRow pines={PINES_BACK} /></g>
        <g fill="#0c1832"><PineRow pines={PINES_MID} /></g>
        <g fill="#060e1e"><PineRow pines={PINES_FRONT} /></g>

        {/* Razor-thin muted woven Kullu diamond trim */}
        <rect y="207.5" width="1200" height="0.8" fill="#091126" opacity="0.6" />
        <rect x="0" y="208" width="1200" height="6" fill="url(#alpineKulluTrim)" />
      </svg>

      <div className="alpineFooterContent">
        <div className="alpineFooterBrand">
          <div className="alpineFooterIdentity">
            <span className="alpineFooterEmblem" aria-hidden="true">
              <img src="/pass.svg" alt="" width={25} height={25} />
            </span>
            <span className="alpineFooterWordmark">PassShift</span>
          </div>
          <p className="alpineFooterSource">
            ECMWF IFS HRES <span aria-hidden="true">·</span>{" "}
            <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
              Data via Open-Meteo <span aria-hidden="true">↗</span>
            </a>
          </p>
        </div>
        <nav className="alpineFooterNav" aria-label="Footer links">
          <a className="alpineFooterLink" href="https://hplahaulspiti.nic.in/travel-advisory/" target="_blank" rel="noopener noreferrer">
            Road advisories
          </a>
          <button className="alpineFooterLink" type="button" onClick={handleReplay}>
            AWS replay
          </button>
          <button className="alpineFooterLink" type="button" onClick={onOpenShortcuts}>
            Keyboard shortcuts
          </button>
          <button className="alpineFooterLink alpineFooterTop" type="button" onClick={handleBackToTop}>
            Back to top
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </nav>
      </div>
    </footer>
  );
}
