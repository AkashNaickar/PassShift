import "./summit-art.css";

type PineVariant = "tall" | "fir" | "wind" | "slim";
type PinePlacement = readonly [x: number, y: number, scale: number, variant: PineVariant, tone: string, flip?: boolean];
type CabinPlacement = readonly [x: number, y: number, scale: number, flip?: boolean];

const HAIRPIN = "M 1396 665 C 1356 668 1314 668 1278 664 C 1256 661 1236 657 1218 652 C 1178 642 1146 630 1108 623 C 1066 615 1026 611 986 614 C 934 618 886 631 840 645 C 794 659 748 669 720 678 C 700 685 696 694 718 700 C 750 708 800 707 850 703 C 908 698 970 689 1034 687 C 1102 685 1164 697 1232 708 C 1298 718 1370 723 1440 722";
const PORTAL_FACADE = "M 1210 672 L 1216 580 Q 1220 548 1252 538 L 1312 518 L 1372 538 Q 1404 548 1408 580 L 1414 672 Z";
const PORTAL_OPENING = "M 1262 668 L 1262 600 A 50 50 0 0 1 1362 600 L 1362 668 Z";
const RING_OUTER = "M 1232 672 L 1232 600 A 80 80 0 0 1 1392 600 L 1392 672 L 1362 672 L 1362 600 A 50 50 0 0 0 1262 600 L 1262 672 Z";
const FOREGROUND_SLOPE = "M 0 610 C 110 594 214 600 326 610 C 440 620 532 612 638 630 C 732 646 818 622 906 608 C 990 594 1052 588 1104 566 C 1150 546 1178 520 1222 504 C 1276 484 1330 490 1388 498 C 1410 501 1428 498 1440 494 L 1440 760 L 0 760 Z";

const PEAK_BODY = "M 980 76 L 962 98 L 952 114 L 931 132 L 920 162 L 895 176 L 880 205 L 851 226 L 834 258 L 802 286 L 784 316 L 752 340 L 732 374 L 702 398 L 676 438 L 660 456 L 942 452 L 1020 458 L 1100 454 L 1200 460 L 1310 452 L 1384 448 L 1352 420 L 1318 400 L 1284 365 L 1248 344 L 1220 312 L 1190 296 L 1164 270 L 1136 252 L 1116 226 L 1085 210 L 1069 180 L 1041 162 L 1028 133 L 1007 117 L 996 93 Z";
const PEAK_LEFT = "M 980 76 L 962 98 L 952 114 L 931 132 L 920 162 L 895 176 L 880 205 L 851 226 L 834 258 L 802 286 L 784 316 L 752 340 L 732 374 L 702 398 L 676 438 L 660 456 L 942 452 L 933 421 L 947 385 L 936 346 L 957 314 L 944 278 L 965 249 L 956 216 L 973 184 L 965 155 L 979 126 L 972 103 Z";
const PEAK_RIGHT = "M 980 76 L 996 93 L 1007 117 L 1028 133 L 1041 162 L 1069 180 L 1085 210 L 1116 226 L 1136 252 L 1164 270 L 1190 296 L 1220 312 L 1248 344 L 1284 365 L 1318 400 L 1352 420 L 1384 448 L 1310 452 L 1200 460 L 1100 454 L 1020 458 L 942 452 L 933 421 L 947 385 L 936 346 L 957 314 L 944 278 L 965 249 L 956 216 L 973 184 L 965 155 L 979 126 L 972 103 Z";

const ARCH_WEDGES = [
  ["M1232 600 L1233.8 583.4 L1263.1 589.6 L1262 600Z", "#30425d"],
  ["M1233.8 583.4 L1238.9 567.5 L1266.3 579.7 L1263.1 589.6Z", "#3a4b66"],
  ["M1238.9 567.5 L1247.3 553 L1271.6 570.6 L1266.3 579.7Z", "#31435e"],
  ["M1247.3 553 L1258.5 540.6 L1278.5 562.8 L1271.6 570.6Z", "#3d4e69"],
  ["M1258.5 540.6 L1272 530.7 L1287 556.7 L1278.5 562.8Z", "#344660"],
  ["M1272 530.7 L1287.3 523.9 L1296.5 552.4 L1287 556.7Z", "#44546e"],
  ["M1287.3 523.9 L1303.6 520.4 L1306.8 550.3 L1296.5 552.4Z", "#3d4e69"],
  ["M1303.6 520.4 L1320.4 520.4 L1317.2 550.3 L1306.8 550.3Z", "#736c82"],
  ["M1320.4 520.4 L1336.7 523.9 L1327.5 552.4 L1317.2 550.3Z", "#495873"],
  ["M1336.7 523.9 L1352 530.7 L1337 556.7 L1327.5 552.4Z", "#53607a"],
  ["M1352 530.7 L1365.5 540.6 L1345.5 562.8 L1337 556.7Z", "#5b637c"],
  ["M1365.5 540.6 L1376.7 553 L1352.4 570.6 L1345.5 562.8Z", "#64677f"],
  ["M1376.7 553 L1385.1 567.5 L1357.7 579.7 L1352.4 570.6Z", "#59637c"],
  ["M1385.1 567.5 L1390.2 583.4 L1360.9 589.6 L1357.7 579.7Z", "#4d5a75"],
  ["M1390.2 583.4 L1392 600 L1362 600 L1360.9 589.6Z", "#3c4d68"]
] as const;

const ROAD_LAMPS = [
  [1120, 612, 593, 9.5],
  [1028, 601, 582, 10],
  [936, 608, 590, 9.5],
  [848, 632, 615, 9],
  [762, 652, 636, 8.5],
  [700, 676, 662, 8.5],
  [806, 716, 700, 11.5],
  [912, 711, 695, 11.5],
  [1036, 699, 683, 11.5],
  [1158, 707, 691, 12],
  [1272, 726, 709, 12.5],
  [1376, 734, 717, 12.5]
] as const;

const LIGHT_POOLS = [
  [1118, 624, 18, 4],
  [1028, 613, 20, 4.5],
  [936, 619, 18, 4],
  [848, 644, 17, 4],
  [764, 665, 15, 3.6],
  [806, 706, 20, 5],
  [912, 700, 21, 5],
  [1036, 688, 20, 4.8],
  [1158, 698, 19, 4.5],
  [1272, 716, 21, 4.8],
  [1376, 724, 22, 4.6]
] as const;

const FAR_PINES: readonly PinePlacement[] = [
  [14, 560, 0.34, "slim", "#1d3552"], [36, 558, 0.28, "fir", "#213a58"], [62, 562, 0.38, "slim", "#1d3552"],
  [88, 560, 0.3, "slim", "#223b59"], [118, 564, 0.36, "fir", "#1d3552"], [146, 558, 0.26, "slim", "#213a58"],
  [176, 562, 0.32, "fir", "#1d3552"], [206, 564, 0.3, "slim", "#223b59"], [370, 566, 0.32, "slim", "#1d3552"],
  [396, 562, 0.26, "fir", "#213a58"], [424, 564, 0.36, "slim", "#1d3552"], [458, 560, 0.3, "slim", "#223b59"],
  [490, 562, 0.34, "fir", "#1d3552"], [520, 558, 0.26, "slim", "#1d3552"], [544, 562, 0.3, "slim", "#213a58"],
  [712, 562, 0.32, "slim", "#1d3552"], [740, 558, 0.38, "fir", "#213a58"], [770, 562, 0.28, "slim", "#1d3552"],
  [800, 558, 0.34, "slim", "#223b59"], [830, 560, 0.3, "fir", "#1d3552"], [858, 556, 0.26, "slim", "#213a58"],
  [1040, 552, 0.32, "fir", "#1d3552"], [1066, 546, 0.26, "slim", "#223b59"]
];

const MID_PINES: readonly PinePlacement[] = [
  [18, 608, 0.42, "fir", "#0f253e"], [54, 612, 0.52, "wind", "#0d2137", true], [96, 606, 0.46, "tall", "#0f253e"],
  [136, 614, 0.56, "fir", "#0d2137"], [172, 608, 0.36, "slim", "#0f253e"], [392, 616, 0.5, "tall", "#0f253e"],
  [432, 622, 0.6, "wind", "#0d2137"], [474, 620, 0.46, "fir", "#0f253e", true], [512, 626, 0.54, "tall", "#0d2137", true],
  [546, 624, 0.36, "slim", "#0f253e"], [704, 648, 0.38, "fir", "#0e233a"], [730, 644, 0.44, "wind", "#0f253e", true],
  [760, 638, 0.46, "fir", "#0d2137"], [788, 632, 0.4, "fir", "#0e233a"], [820, 624, 0.52, "tall", "#0f253e"],
  [850, 614, 0.44, "fir", "#0d2137", true], [864, 608, 0.34, "slim", "#0e233a"], [1040, 592, 0.42, "fir", "#0e233a"],
  [1064, 584, 0.36, "slim", "#0f253e"], [1088, 574, 0.46, "tall", "#0d2137"], [1120, 558, 0.36, "fir", "#0e233a"],
  [1150, 542, 0.34, "tall", "#0d2137", true], [1176, 528, 0.28, "slim", "#0f253e"], [1420, 512, 0.42, "fir", "#0d2137"],
  [1436, 504, 0.34, "slim", "#0e233a"]
];

const FRONT_PINES: readonly PinePlacement[] = [
  [0, 748, 1.38, "tall", "#061324"], [30, 756, 1.08, "fir", "#07172a"], [54, 764, 1.6, "tall", "#07162a"],
  [88, 756, 1.24, "wind", "#061324"], [118, 766, 1.72, "tall", "#081b31", true], [152, 760, 1.1, "fir", "#07172a"],
  [178, 770, 1.48, "wind", "#061426"], [212, 762, 1.02, "tall", "#081b31"], [242, 772, 1.36, "fir", "#07162a"],
  [274, 764, 0.92, "slim", "#081b31"], [300, 774, 1.5, "tall", "#061324", true], [336, 768, 1.18, "wind", "#07172a"],
  [366, 776, 1.62, "fir", "#07162a"], [400, 766, 1.04, "tall", "#081b31"], [430, 774, 1.32, "wind", "#061324", true],
  [464, 764, 0.94, "fir", "#081b31"], [492, 776, 1.42, "tall", "#07162a"], [528, 768, 1.08, "wind", "#061324"],
  [556, 778, 1.26, "fir", "#081b31"], [586, 764, 0.86, "tall", "#07172a", true], [614, 774, 0.96, "wind", "#07162a"],
  [640, 768, 0.7, "fir", "#061324"], [662, 776, 0.62, "slim", "#07172a"], [704, 778, 0.44, "fir", "#061324"],
  [748, 782, 0.5, "wind", "#07162a", true], [800, 784, 0.38, "fir", "#061324"], [920, 785, 0.36, "fir", "#07172a"],
  [1000, 785, 0.4, "wind", "#061324"], [1090, 786, 0.34, "fir", "#07172a"], [1180, 787, 0.36, "fir", "#061324"],
  [1290, 788, 0.38, "fir", "#07162a"], [1436, 778, 0.82, "wind", "#061324", true], [1462, 760, 1.26, "tall", "#07162a"],
  [1452, 786, 0.95, "fir", "#061324"]
];

const CABINS_A: readonly CabinPlacement[] = [
  [574, 516, 0.72], [594, 517, 0.55, true], [614, 521, 0.86], [636, 523, 0.5, true], [658, 526, 0.62], [680, 528, 0.46]
];
const CABINS_B: readonly CabinPlacement[] = [
  [886, 517, 0.82], [908, 515, 0.58, true], [930, 515, 0.94], [954, 515, 0.52, true], [976, 516, 0.6], [998, 519, 0.46]
];
const CABINS_C: readonly CabinPlacement[] = [
  [238, 562, 0.55], [264, 566, 0.7], [290, 568, 0.48, true], [316, 570, 0.62], [342, 567, 0.75, true]
];

function Pines({ items }: { items: readonly PinePlacement[] }) {
  return <>
    {items.map(([x, y, scale, variant, tone, flip], index) => (
      <use
        key={`${x}-${y}-${index}`}
        href={`#summitPine-${variant}`}
        transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
        color={tone}
      />
    ))}
  </>;
}

function Cabins({ items }: { items: readonly CabinPlacement[] }) {
  return <>
    {items.map(([x, y, scale, flip], index) => (
      <use
        key={`${x}-${y}-${index}`}
        href="#summitCabin"
        transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
      />
    ))}
  </>;
}

export function AlpineStage() {
  return (
    <div className="summitArt" aria-hidden="true">
      <div className="summitStars" />
      <div className="summitSun" />
      <svg className="summitRange" viewBox="0 0 1440 760" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="summitCloudPeach" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#ffd0b0" stopOpacity="0" />
            <stop offset="0.22" stopColor="#ffd0a6" stopOpacity="0.66" />
            <stop offset="0.6" stopColor="#f3a182" stopOpacity="0.54" />
            <stop offset="0.86" stopColor="#e58c7a" stopOpacity="0.26" />
            <stop offset="1" stopColor="#e58c7a" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="summitCloudGold" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#ffdcb4" stopOpacity="0" />
            <stop offset="0.28" stopColor="#ffd09d" stopOpacity="0.72" />
            <stop offset="0.62" stopColor="#f2a17f" stopOpacity="0.58" />
            <stop offset="1" stopColor="#de8477" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="summitPlume" x1="1" y1="0" x2="0" y2="0">
            <stop offset="0" stopColor="#ffe9c8" stopOpacity="0.7" />
            <stop offset="0.5" stopColor="#f6b58d" stopOpacity="0.4" />
            <stop offset="1" stopColor="#e8947c" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="summitFarRange" x1="0" y1="346" x2="0" y2="500" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#c5989a" />
            <stop offset="0.42" stopColor="#9b819f" />
            <stop offset="1" stopColor="#5c668b" />
          </linearGradient>
          <linearGradient id="summitRightRange" x1="0" y1="286" x2="0" y2="490" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#9a819c" />
            <stop offset="0.38" stopColor="#646b95" />
            <stop offset="1" stopColor="#3a4c72" />
          </linearGradient>
          <linearGradient id="summitLeftRange" x1="0" y1="356" x2="0" y2="540" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#83749a" />
            <stop offset="0.45" stopColor="#556083" />
            <stop offset="1" stopColor="#334468" />
          </linearGradient>
          <linearGradient id="summitLeftNear" x1="0" y1="394" x2="0" y2="540" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#4d5c82" />
            <stop offset="0.5" stopColor="#354a70" />
            <stop offset="1" stopColor="#243858" />
          </linearGradient>
          <radialGradient id="summitHorizonGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd0a2" stopOpacity="0.62" />
            <stop offset="0.45" stopColor="#f4a581" stopOpacity="0.3" />
            <stop offset="1" stopColor="#f4a581" stopOpacity="0" />
          </radialGradient>

          <linearGradient id="summitBody" x1="0" y1="76" x2="0" y2="456" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#456a94" />
            <stop offset="0.36" stopColor="#254972" />
            <stop offset="1" stopColor="#112a4a" />
          </linearGradient>
          <linearGradient id="summitLeftFace" x1="0" y1="76" x2="0" y2="456" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#345c88" />
            <stop offset="0.28" stopColor="#244873" />
            <stop offset="0.64" stopColor="#19385d" />
            <stop offset="1" stopColor="#0f2746" />
          </linearGradient>
          <linearGradient id="summitLitFace" x1="0" y1="76" x2="0" y2="452" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffe5c0" />
            <stop offset="0.2" stopColor="#f8bd8f" />
            <stop offset="0.46" stopColor="#e79982" />
            <stop offset="0.72" stopColor="#b4829f" />
            <stop offset="1" stopColor="#6d7199" />
          </linearGradient>
          <linearGradient id="summitIvory" x1="0" y1="76" x2="0" y2="140" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fffaf0" />
            <stop offset="0.48" stopColor="#ffe4bd" />
            <stop offset="1" stopColor="#f9c293" />
          </linearGradient>
          <linearGradient id="summitWarmSnow" x1="0" y1="93" x2="0" y2="280" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffe8c7" />
            <stop offset="0.48" stopColor="#f8be92" />
            <stop offset="1" stopColor="#e59685" />
          </linearGradient>
          <linearGradient id="summitApricot" x1="0" y1="126" x2="0" y2="190" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffd9af" />
            <stop offset="0.52" stopColor="#f4ac7f" />
            <stop offset="1" stopColor="#dc8b7f" />
          </linearGradient>
          <linearGradient id="summitRoseGold" x1="0" y1="168" x2="0" y2="370" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#f6c59c" />
            <stop offset="0.45" stopColor="#df937f" />
            <stop offset="1" stopColor="#a47e9f" />
          </linearGradient>
          <linearGradient id="summitPeach" x1="0" y1="180" x2="0" y2="350" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffd4a8" />
            <stop offset="0.46" stopColor="#ef9f82" />
            <stop offset="1" stopColor="#c88a97" />
          </linearGradient>
          <linearGradient id="summitApricotSoft" x1="0" y1="196" x2="0" y2="380" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffd8af" />
            <stop offset="0.5" stopColor="#eea182" />
            <stop offset="1" stopColor="#c98a98" />
          </linearGradient>
          <linearGradient id="summitPeachSoft" x1="0" y1="240" x2="0" y2="360" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#f2c2a2" />
            <stop offset="0.55" stopColor="#dc9a95" />
            <stop offset="1" stopColor="#ab88aa" />
          </linearGradient>
          <linearGradient id="summitCoralWarm" x1="0" y1="184" x2="0" y2="250" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#f7bb8f" />
            <stop offset="0.55" stopColor="#e6977f" />
            <stop offset="1" stopColor="#c58292" />
          </linearGradient>
          <linearGradient id="summitCoralLight" x1="0" y1="270" x2="0" y2="350" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#f4c3a0" />
            <stop offset="0.55" stopColor="#d99a9a" />
            <stop offset="1" stopColor="#a887ad" />
          </linearGradient>
          <linearGradient id="summitLitLower" x1="0" y1="300" x2="0" y2="456" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#eda78e" />
            <stop offset="0.42" stopColor="#bd8b9f" />
            <stop offset="0.78" stopColor="#827ca8" />
            <stop offset="1" stopColor="#5c6892" />
          </linearGradient>
          <linearGradient id="summitRightSlope" x1="0" y1="360" x2="0" y2="452" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#9986a8" />
            <stop offset="0.5" stopColor="#66729b" />
            <stop offset="1" stopColor="#43567d" />
          </linearGradient>
          <linearGradient id="summitCoolSnow" x1="0" y1="76" x2="0" y2="270" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#dfcfd1" />
            <stop offset="0.42" stopColor="#a8a8c4" />
            <stop offset="1" stopColor="#6e7ea7" />
          </linearGradient>
          <linearGradient id="summitIceRib" x1="0" y1="140" x2="0" y2="420" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#b9c6da" />
            <stop offset="0.5" stopColor="#7891b3" />
            <stop offset="1" stopColor="#3a587f" />
          </linearGradient>
          <linearGradient id="summitBlueFacet" x1="0" y1="0" x2="0.55" y2="1">
            <stop offset="0" stopColor="#456893" />
            <stop offset="0.48" stopColor="#23466f" />
            <stop offset="1" stopColor="#102b4c" />
          </linearGradient>
          <linearGradient id="summitDeepFacet" x1="0" y1="0" x2="0.55" y2="1">
            <stop offset="0" stopColor="#31557f" />
            <stop offset="0.5" stopColor="#1a3a60" />
            <stop offset="1" stopColor="#0d2441" />
          </linearGradient>
          <linearGradient id="summitRim" x1="0" y1="76" x2="0" y2="344" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fff8e7" />
            <stop offset="0.5" stopColor="#ffd0a0" />
            <stop offset="1" stopColor="#f1ad94" />
          </linearGradient>

          <linearGradient id="summitMistWide" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#cbb4d4" stopOpacity="0" />
            <stop offset="0.22" stopColor="#d8bed8" stopOpacity="0.34" />
            <stop offset="0.5" stopColor="#f0cfd7" stopOpacity="0.58" />
            <stop offset="0.78" stopColor="#bca9d5" stopOpacity="0.38" />
            <stop offset="1" stopColor="#a99bcb" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="summitMistPeach" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#f1c1b2" stopOpacity="0" />
            <stop offset="0.28" stopColor="#f5c4b5" stopOpacity="0.44" />
            <stop offset="0.58" stopColor="#e6b6c7" stopOpacity="0.42" />
            <stop offset="0.82" stopColor="#b7a5d2" stopOpacity="0.3" />
            <stop offset="1" stopColor="#a79ccb" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="summitMistCool" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8da0c4" stopOpacity="0" />
            <stop offset="0.25" stopColor="#a7b3d3" stopOpacity="0.34" />
            <stop offset="0.55" stopColor="#c2b8d8" stopOpacity="0.42" />
            <stop offset="0.82" stopColor="#8798bf" stopOpacity="0.26" />
            <stop offset="1" stopColor="#8798bf" stopOpacity="0" />
          </linearGradient>
          <filter id="summitBlur" x="-6%" y="-90%" width="112%" height="280%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
          <filter id="summitBlurSoft" x="-6%" y="-120%" width="112%" height="340%">
            <feGaussianBlur stdDeviation="13" />
          </filter>

          <linearGradient id="summitValleyFar" x1="0" y1="464" x2="0" y2="590" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#6b7699" />
            <stop offset="0.44" stopColor="#485a7e" />
            <stop offset="1" stopColor="#2b4164" />
          </linearGradient>
          <linearGradient id="summitValleyMid" x1="0" y1="506" x2="0" y2="640" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#304668" />
            <stop offset="0.55" stopColor="#223858" />
            <stop offset="1" stopColor="#172b47" />
          </linearGradient>
          <linearGradient id="summitValleyNear" x1="0" y1="536" x2="0" y2="760" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#142b46" />
            <stop offset="0.42" stopColor="#0d2038" />
            <stop offset="1" stopColor="#07172a" />
          </linearGradient>
          <linearGradient id="summitForeSlope" x1="0" y1="486" x2="0" y2="760" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#1b334f" />
            <stop offset="0.24" stopColor="#10263f" />
            <stop offset="0.62" stopColor="#0a1b30" />
            <stop offset="1" stopColor="#051221" />
          </linearGradient>

          <radialGradient id="summitWindowGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd791" stopOpacity="0.9" />
            <stop offset="0.42" stopColor="#ffad55" stopOpacity="0.42" />
            <stop offset="1" stopColor="#ff9d45" stopOpacity="0" />
          </radialGradient>
          <g id="summitCabin">
            <circle cx="-4.4" cy="5.3" r="7.5" fill="url(#summitWindowGlow)" opacity="0.75" />
            <circle cx="3.8" cy="5.2" r="7" fill="url(#summitWindowGlow)" opacity="0.65" />
            <path fill="#1a2942" d="M-10 0H10V10.5H-10Z" />
            <path fill="#0d1a2d" d="M-12 0.5L0-7L12 0.5Z" />
            <path fill="#42506b" opacity="0.45" d="M-12 0.5L0-7L12 0.5L10.8 1.5L0-5.1L-10.8 1.5Z" />
            <rect x="-6.2" y="2.8" width="3.6" height="4.4" rx="0.5" fill="#ffd28a" />
            <rect x="1.8" y="2.8" width="3.6" height="4.4" rx="0.5" fill="#ffbf73" />
            <rect x="-0.6" y="6.8" width="2.4" height="3.7" fill="#0b1729" />
          </g>

          <linearGradient id="summitPortalWall" x1="0" y1="518" x2="0" y2="672" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#41506a" />
            <stop offset="0.42" stopColor="#2d405b" />
            <stop offset="1" stopColor="#172a43" />
          </linearGradient>
          <linearGradient id="summitArchStone" x1="1232" y1="664" x2="1392" y2="532" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#283a55" />
            <stop offset="0.52" stopColor="#475873" />
            <stop offset="1" stopColor="#807387" />
          </linearGradient>
          <linearGradient id="summitTunnelDark" x1="0" y1="550" x2="0" y2="668" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#020811" />
            <stop offset="0.62" stopColor="#061222" />
            <stop offset="1" stopColor="#102339" />
          </linearGradient>
          <linearGradient id="summitTunnelDepth" x1="0" y1="578" x2="0" y2="668" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#030a14" />
            <stop offset="0.65" stopColor="#0b1a2e" />
            <stop offset="1" stopColor="#253047" />
          </linearGradient>
          <radialGradient id="summitPortalHalo" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd08e" stopOpacity="0.5" />
            <stop offset="0.45" stopColor="#f29a58" stopOpacity="0.2" />
            <stop offset="1" stopColor="#e8824a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="summitLampGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#fff6dc" stopOpacity="0.98" />
            <stop offset="0.22" stopColor="#ffd68d" stopOpacity="0.72" />
            <stop offset="0.58" stopColor="#ffab5b" stopOpacity="0.32" />
            <stop offset="1" stopColor="#ff9a4a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="summitMouthGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffe2aa" stopOpacity="0.85" />
            <stop offset="0.45" stopColor="#f6a256" stopOpacity="0.42" />
            <stop offset="1" stopColor="#e28344" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="summitPoolGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd18f" stopOpacity="0.62" />
            <stop offset="0.55" stopColor="#f0a05a" stopOpacity="0.22" />
            <stop offset="1" stopColor="#f0a05a" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="summitRoadFill" x1="0" y1="607" x2="0" y2="735" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#3b455c" />
            <stop offset="0.44" stopColor="#23354f" />
            <stop offset="1" stopColor="#14243b" />
          </linearGradient>
          <radialGradient id="summitCarGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#fff5d8" stopOpacity="0.95" />
            <stop offset="0.35" stopColor="#ffc46f" stopOpacity="0.55" />
            <stop offset="1" stopColor="#ff9f4d" stopOpacity="0" />
          </radialGradient>

          <clipPath id="summitPortalClip">
            <path d={PORTAL_FACADE} />
          </clipPath>
          <clipPath id="summitOpeningClip">
            <path d={PORTAL_OPENING} />
          </clipPath>
          <clipPath id="summitRoadClip">
            <path clipRule="evenodd" d={`M0 0H1440V760H0Z ${PORTAL_FACADE} ${PORTAL_OPENING}`} />
          </clipPath>

          <path id="summitRoadPath" d={HAIRPIN} />
          <path id="summitBird" d="M-15 3C-9-3-4-5 0 1C4-4 10-6 17-4C10-2 5 1 1 6L0 4L-2 7C-5 2-9 1-15 3Z" />

          <g id="summitPine-tall">
            <path fill="currentColor" d="M-1.8 0L-1.2-160H1.2L1.8 0Z" />
            <path fill="currentColor" d="M0-178L2-170L0-164L-2-170Z" />
            <path fill="currentColor" d="M0-170C4-166 8-160 14-152C8-154 4-153 0-148C-4-153-8-154-14-152C-8-160-4-166 0-170Z" />
            <path fill="currentColor" d="M0-158C8-151 18-144 28-133C19-137 10-137 2-131C-10-137-19-137-28-133C-18-144-8-151 0-158Z" />
            <path fill="currentColor" d="M0-142C9-135 21-127 34-114C23-119 12-119 2-113C-12-119-23-119-34-114C-21-127-9-135 0-142Z" />
            <path fill="currentColor" d="M0-124C10-117 23-108 36-94C24-99 13-100 2-93C-13-100-24-99-36-94C-23-108-10-117 0-124Z" />
            <path fill="currentColor" d="M0-105C9-98 21-90 33-76C22-81 11-81 2-75C-11-81-22-81-33-76C-21-90-9-98 0-105Z" />
            <path fill="currentColor" d="M0-85C9-78 20-70 31-55C21-61 11-61 2-55C-11-61-21-61-31-55C-20-70-9-78 0-85Z" />
            <path fill="currentColor" d="M0-64C8-57 18-49 28-35C19-40 10-40 2-35C-10-40-19-40-28-35C-18-49-8-57 0-64Z" />
            <path fill="currentColor" d="M0-42C8-36 16-28 24-15C16-20 8-20 2-15C-8-20-16-20-24-15C-16-28-8-36 0-42Z" />
            <path fill="currentColor" d="M0-20C6-16 12-10 17-2C11-5 6-5 2-2C-6-5-11-5-17-2C-12-10-6-16 0-20Z" />
            <path fill="#a9c4e3" opacity="0.17" d="M0-170C4-166 8-160 14-152C9-154 5-154 2-151L1-166ZM1-158C9-151 18-144 27-134C20-137 12-137 4-133L2-150ZM2-142C10-135 21-127 33-115C24-119 14-119 5-115L3-134ZM3-124C11-117 23-108 35-95C25-99 15-100 5-96L4-114ZM3-105C10-98 21-90 32-77C23-81 13-81 5-77L4-93ZM3-85C10-78 20-70 30-56C22-61 12-61 5-57L4-74ZM3-64C9-57 18-49 27-36C20-40 11-40 5-37L4-53ZM3-42C8-36 16-28 23-16C17-20 9-20 5-18L4-32Z" />
          </g>
          <g id="summitPine-fir">
            <path fill="currentColor" d="M-1.5 0L-1-90H1L1.5 0Z" />
            <path fill="currentColor" d="M0-124L7-104L3-106L11-88L5-91L15-72L7-76L20-56L9-61L24-42L11-47L27-28L12-33L25-16L9-20L8-6L0 0L-8-6L-9-20L-25-16L-12-33L-27-28L-11-47L-24-42L-9-61L-20-56L-7-76L-15-72L-5-91L-11-88L-3-106L-7-104Z" />
            <path fill="#a9c4e3" opacity="0.14" d="M0-124L7-104L3-106L8-93L2-100ZM4-92L11-88L5-91L14-73L4-84ZM7-72L15-72L8-77L19-57L6-68ZM10-52L20-56L12-61L23-43L9-52ZM12-34L24-42L16-47L26-29L12-38ZM10-17L25-16L15-24L18-12L7-16Z" />
          </g>
          <g id="summitPine-wind">
            <path fill="currentColor" d="M-2 0C-2-40-4-78-10-116L-7-118C0-82 2-44 2.5 0Z" />
            <path fill="currentColor" d="M-9-122C-2-128 6-126 14-120C8-121 3-119-1-113C-7-115-12-114-18-110C-14-116-12-119-9-122Z" />
            <path fill="currentColor" d="M-8-108C2-117 16-114 28-104C18-107 9-105 2-99C-8-101-16-99-26-92C-20-101-15-105-8-108Z" />
            <path fill="currentColor" d="M-5-88C7-99 24-96 40-84C27-88 15-86 5-79C-7-82-19-79-33-70C-25-81-16-85-5-88Z" />
            <path fill="currentColor" d="M-2-66C9-76 24-74 38-65C25-68 14-66 4-59C-9-62-23-58-39-48C-29-60-15-64-2-66Z" />
            <path fill="currentColor" d="M0-45C8-52 19-51 29-45C19-47 11-45 3-40C-9-43-22-39-35-30C-25-40-13-43 0-45Z" />
            <path fill="currentColor" d="M1-25C6-30 13-30 20-27C13-28 8-26 3-22C-7-25-17-22-26-15C-18-22-9-24 1-25Z" />
            <path fill="#a9c4e3" opacity="0.15" d="M-7-115C3-121 12-118 20-112C13-115 6-113 0-107L-4-112ZM-5-102C8-110 22-107 31-100C22-103 13-101 4-94L-2-99ZM-2-83C11-92 28-88 44-80C29-83 17-81 6-74L0-80ZM0-62C14-70 31-67 46-58C31-61 18-59 6-53L1-59ZM2-41C14-47 26-45 36-39C26-41 16-39 5-34L1-38Z" />
          </g>
          <g id="summitPine-slim">
            <path fill="currentColor" d="M-1 0L-0.8-72H0.8L1 0Z" />
            <path fill="currentColor" d="M0-92L3-80L1-82L6-68L2-72L9-54L3-60L11-40L4-47L12-26L4-33L10-13L3-18L3-4L0 0L-3-4L-3-18L-10-13L-4-33L-12-26L-4-47L-11-40L-3-60L-9-54L-2-72L-6-68L-1-82L-3-80Z" />
            <path fill="#a9c4e3" opacity="0.15" d="M0-92L3-80L1-82L5-69L1-77ZM3-66L9-54L4-61L10-41L3-52ZM5-38L12-26L6-33L9-14L4-26Z" />
          </g>
        </defs>

        <g className="summitSky">
          <g className="summitCloudsFar">
            <path fill="url(#summitCloudPeach)" opacity="0.75" d="M64 128C148 110 236 116 320 104C392 94 444 76 522 78C458 96 402 112 330 122C238 134 144 132 64 138Z" />
            <path fill="url(#summitCloudPeach)" opacity="0.55" d="M292 82C352 70 408 74 464 64C428 80 372 86 312 90Z" />
            <path fill="url(#summitCloudPeach)" opacity="0.6" d="M742 92C812 78 882 82 948 66C902 86 842 94 774 98Z" />
            <path fill="url(#summitCloudGold)" opacity="0.8" d="M1038 146C1124 130 1204 138 1284 122C1352 108 1404 112 1450 118C1398 130 1344 142 1272 148C1194 155 1118 154 1038 146Z" />
            <path fill="url(#summitCloudPeach)" opacity="0.45" d="M0 188C94 174 168 180 248 168C184 186 100 194 0 200Z" />
            <path fill="url(#summitCloudPeach)" opacity="0.4" d="M-20 108C58 98 122 102 184 92C132 108 62 114-20 116Z" />
          </g>
          <g className="summitCloudsNear">
            <path fill="url(#summitCloudGold)" opacity="0.85" d="M500 164C604 148 700 154 792 136C868 121 932 124 998 108C930 134 858 144 778 154C686 166 592 172 500 164Z" />
            <path fill="url(#summitCloudGold)" opacity="0.9" d="M950 118C1038 104 1114 112 1194 102C1274 92 1352 74 1450 80C1390 98 1316 108 1238 116C1152 125 1052 128 950 118Z" />
            <path fill="url(#summitCloudPeach)" opacity="0.72" d="M1096 174C1180 160 1256 166 1334 153C1396 143 1432 144 1450 148C1398 162 1330 176 1254 180C1192 184 1138 182 1096 174Z" />
            <path fill="url(#summitCloudPeach)" opacity="0.42" d="M618 62C678 52 738 58 790 46C748 64 684 68 618 62Z" />
          </g>
          <g className="summitBirds" fill="#12243b">
            <use href="#summitBird" transform="translate(604 154)" opacity="0.82" />
            <use href="#summitBird" transform="translate(646 132) rotate(-7) scale(0.7)" opacity="0.66" />
            <use href="#summitBird" transform="translate(566 184) rotate(5) scale(0.58)" opacity="0.52" />
          </g>
        </g>

        <g className="summitDistance">
          <path fill="url(#summitFarRange)" d="M0 388L46 376L92 384L138 368L176 374L222 362L268 372L316 360L362 370L414 360L468 374L524 368L584 382L646 372L706 388L768 372L830 382L888 364L948 372L1006 352L1064 364L1126 346L1184 358L1244 350L1304 368L1362 356L1412 368L1440 362V500H0Z" />

          <g>
            <path fill="url(#summitRightRange)" d="M1040 400L1086 372L1128 350L1168 332L1206 310L1238 322L1272 300L1310 314L1348 292L1384 304L1414 296L1440 306V490H1040Z" />
            <path fill="#efc3a8" opacity="0.55" d="M1272 300L1310 314L1328 332L1304 321L1284 316L1268 306Z" />
            <path fill="#f7cfb2" opacity="0.6" d="M1348 292L1384 304L1402 324L1374 309L1352 303Z" />
            <path fill="#d6aeb2" opacity="0.5" d="M1206 310L1238 322L1254 342L1228 328L1210 321Z" />
            <path fill="#3a5179" opacity="0.45" d="M1238 322L1272 300L1284 316L1304 321L1308 356L1268 364L1248 348Z" />
            <path fill="#394f77" opacity="0.45" d="M1348 292L1352 303L1374 309L1380 348L1344 362L1324 334Z" />
          </g>

          <g>
            <path fill="url(#summitLeftRange)" d="M0 398C44 388 86 390 126 382C170 373 202 368 244 374C288 380 316 368 358 362C404 356 438 372 484 376C532 380 568 372 614 382C660 392 696 388 738 404C778 420 810 438 844 456V540H0Z" />
            <path fill="#e3bfb8" opacity="0.38" d="M358 362L404 356L438 372L418 370L390 364L366 368Z" />
            <path fill="#cfb2bd" opacity="0.3" d="M244 374L288 380L312 394L276 384L248 380Z" />
            <path fill="#d8b7bb" opacity="0.32" d="M484 376L532 380L556 396L520 386L488 384Z" />
            <path fill="#33466d" opacity="0.35" d="M358 362L390 364L418 370L470 414L402 422L344 392Z" />
          </g>

          <g>
            <path fill="url(#summitLeftNear)" d="M0 438L64 426L122 432L186 418L244 428L308 410L360 422L420 404L478 416L536 398L588 410L642 394L694 408L742 396L790 418L838 444V540H0Z" />
            <path fill="#e0bbb3" opacity="0.42" d="M536 398L588 410L604 424L570 413L542 406Z" />
            <path fill="#f0c6ae" opacity="0.46" d="M642 394L694 408L706 422L672 411L646 402Z" />
            <path fill="#d8b6b8" opacity="0.35" d="M742 396L790 418L800 432L770 416L748 404Z" />
            <path fill="#b7a8be" opacity="0.3" d="M308 410L360 422L378 438L342 425L314 418Z" />
            <path fill="#1d3353" opacity="0.35" d="M536 398L570 413L612 458L548 468L482 430Z" />
            <path fill="#1d3353" opacity="0.3" d="M694 408L736 430L760 468L704 470L652 434Z" />
          </g>

          <ellipse cx="900" cy="424" rx="560" ry="74" fill="url(#summitHorizonGlow)" opacity="0.7" />

          <path fill="url(#summitPlume)" opacity="0.6" d="M978 78C952 66 920 70 886 62C914 76 946 82 974 88Z" />
          <path fill="url(#summitPlume)" opacity="0.35" d="M934 74C894 70 864 76 828 72C864 82 902 84 942 82Z" />

          <g className="summitPeak">
            <path fill="url(#summitBody)" d={PEAK_BODY} />
            <path fill="url(#summitLeftFace)" d={PEAK_LEFT} />

            <path fill="url(#summitCoolSnow)" opacity="0.95" d="M980 76L962 98L952 114L938 138L949 142L958 128L972 103Z" />
            <path fill="url(#summitDeepFacet)" opacity="0.8" d="M962 98L972 103L979 126L965 155L947 142L938 138L952 114Z" />
            <path fill="url(#summitCoolSnow)" opacity="0.82" d="M952 114L931 132L920 162L904 178L914 187L932 169L943 140L958 125Z" />
            <path fill="url(#summitBlueFacet)" opacity="0.7" d="M931 132L949 142L947 166L930 185L908 188L895 176L920 162Z" />
            <path fill="url(#summitIceRib)" opacity="0.82" d="M895 176L880 205L851 226L837 252L849 248L874 223L891 199L909 185Z" />
            <path fill="url(#summitDeepFacet)" opacity="0.72" d="M880 205L901 193L922 212L928 250L896 276L868 256L851 226Z" />
            <path fill="url(#summitCoolSnow)" opacity="0.58" d="M851 226L834 258L802 286L784 316L767 331L785 323L808 297L842 266L864 250Z" />
            <path fill="url(#summitBlueFacet)" opacity="0.62" d="M834 258L868 256L896 276L886 314L850 342L820 326L802 286Z" />
            <path fill="url(#summitDeepFacet)" opacity="0.55" d="M802 286L820 326L850 342L886 314L902 334L878 394L838 408L800 392L766 366L784 316Z" />
            <path fill="#2e517b" opacity="0.45" d="M758 340L812 336L848 366L820 408L764 420L730 392L742 360Z" />
            <path fill="#0e2542" opacity="0.55" d="M700 398L752 372L790 396L760 436L680 446Z" />
            <path fill="#a9bbd2" opacity="0.3" d="M890 250L906 260L900 300L886 322L882 288Z" />
            <path fill="#b3c0d5" opacity="0.26" d="M842 322L860 332L850 380L832 402L834 356Z" />
            <path fill="#9fb2ce" opacity="0.2" d="M786 352L802 360L784 414L764 430L772 386Z" />
            <path fill="#8ea6c5" opacity="0.22" d="M912 340L924 350L914 394L900 418L904 378Z" />

            <path fill="url(#summitLitFace)" d={PEAK_RIGHT} />
            <path fill="url(#summitIvory)" d="M980 76L996 93L1007 117L994 136L979 126L972 103Z" />
            <path fill="url(#summitWarmSnow)" d="M996 93L1028 133L1041 162L1069 180L1060 202L1038 178L1022 152L1004 140L1007 117Z" />
            <path fill="url(#summitApricot)" d="M979 126L994 136L1004 140L1022 152L1038 178L1012 172L990 168L965 155Z" />
            <path fill="url(#summitRoseGold)" d="M990 168L1012 172L1038 178L1040 196L1002 208L973 184L965 155Z" />
            <path fill="url(#summitPeach)" d="M1069 180L1085 210L1116 226L1112 244L1084 232L1060 202Z" />
            <path fill="url(#summitApricotSoft)" d="M1040 196L1056 224L1076 236L1092 268L1058 274L1024 242L1002 208Z" />
            <path fill="url(#summitWarmSnow)" opacity="0.92" d="M1116 226L1136 252L1164 270L1150 278L1124 258Z" />
            <path fill="url(#summitPeachSoft)" d="M1124 258L1150 278L1164 270L1190 296L1176 314L1152 302L1138 300L1092 268Z" />
            <path fill="url(#summitCoralWarm)" d="M973 184L1002 208L990 236L965 249L956 216Z" />
            <path fill="url(#summitWarmSnow)" d="M965 249L990 236L1008 256L998 302L976 316L944 278Z" />
            <path fill="url(#summitApricotSoft)" d="M990 264L1008 256L1024 242L1058 274L1052 306L1012 292Z" />
            <path fill="url(#summitPeach)" d="M1072 284L1084 310L1112 322L1138 300L1152 302L1176 314L1158 338L1124 348L1096 346L1076 342L1052 306L1058 274Z" />
            <path fill="url(#summitCoralLight)" d="M1164 270L1190 296L1220 312L1248 344L1228 352L1194 328L1176 314L1150 278Z" />
            <path fill="url(#summitRoseGold)" d="M976 314L998 302L1012 292L1052 306L1060 334L1044 334L1028 368L992 352Z" />
            <path fill="url(#summitLitLower)" d="M957 314L976 316L992 352L1028 368L1044 334L1060 334L1108 348L1158 338L1170 354L1204 366L1228 352L1248 344L1284 365L1318 400L1286 408L1228 394L1180 392L1138 370L1112 408L1150 438L1210 432L1180 456L942 452L933 421L947 385L936 346Z" />
            <path fill="url(#summitRightSlope)" opacity="0.92" d="M1180 392L1228 394L1286 408L1318 400L1352 420L1384 448L1310 452L1210 432L1150 438L1138 370L1170 392Z" />
            <path fill="#4c5d85" opacity="0.55" d="M1210 432L1180 456L1090 454L1150 438Z" />

            <path fill="url(#summitBlueFacet)" opacity="0.78" d="M1004 140L1022 152L1018 176L998 166L987 156Z" />
            <path fill="url(#summitBlueFacet)" d="M1038 178L1060 202L1076 236L1056 224L1040 196Z" />
            <path fill="url(#summitDeepFacet)" opacity="0.82" d="M1002 208L1024 242L1004 248L990 236Z" />
            <path fill="url(#summitBlueFacet)" d="M1092 268L1124 258L1138 300L1112 322L1084 310L1072 284Z" />
            <path fill="url(#summitDeepFacet)" opacity="0.82" d="M1008 256L990 264L998 302L1014 290Z" />
            <path fill="url(#summitBlueFacet)" d="M1052 306L1058 274L1072 284L1084 310L1076 342L1060 334L1044 334Z" />
            <path fill="url(#summitBlueFacet)" opacity="0.82" d="M1152 302L1176 314L1194 328L1182 348L1160 338L1150 322Z" />
            <path fill="url(#summitBlueFacet)" opacity="0.92" d="M1028 368L1044 334L1060 334L1076 342L1084 368L1066 404L1054 438L1028 420Z" />
            <path fill="url(#summitBlueFacet)" opacity="0.82" d="M1112 348L1124 348L1138 370L1130 402L1112 408L1104 380Z" />
            <path fill="url(#summitBlueFacet)" opacity="0.8" d="M1170 354L1194 328L1228 352L1204 366L1180 392L1158 370Z" />
            <path fill="url(#summitBlueFacet)" opacity="0.62" d="M1268 396L1248 344L1284 365L1318 400L1286 408L1278 424L1244 420Z" />
            <path fill="url(#summitDeepFacet)" opacity="0.7" d="M1010 350L1028 368L1020 402L1008 378Z" />

            <path fill="#fff8e8" opacity="0.85" d="M979 78L983 82L974 106L980 126L990 134L986 142L976 134L968 122L968 106Z" />
            <path fill="#fff0d4" opacity="0.72" d="M967 160L990 168L1002 180L996 189L980 179L962 173Z" />
            <path fill="#ffd7ad" opacity="0.55" d="M957 220L973 190L988 202L977 219L971 248L963 242L967 219Z" />
            <path fill="#ffd0a4" opacity="0.48" d="M947 282L965 252L976 270L968 294L956 310L950 300Z" />
            <path fill="#f5bfa0" opacity="0.36" d="M938 350L950 324L958 342L956 366L948 384L943 376L945 354Z" />
            <path fill="#e7b09e" opacity="0.32" d="M1012 344L1030 368L1052 398L1044 426L1026 402L1006 366Z" />
            <path fill="#dba49f" opacity="0.3" d="M1088 360L1110 350L1128 366L1136 394L1120 382L1100 382Z" />
            <path fill="#ffe4c2" opacity="0.5" d="M1012 172L1038 178L1052 192L1028 186L1008 180Z" />
            <path fill="#f6c7a5" opacity="0.42" d="M1085 210L1116 226L1124 244L1100 232L1076 220Z" />
            <path fill="#fbd1ad" opacity="0.36" d="M1158 338L1176 314L1194 328L1178 344L1160 346Z" />
            <path fill="#1d3d64" opacity="0.66" d="M1048 190L1062 204L1056 214L1042 200Z" />
            <path fill="#17375d" opacity="0.6" d="M1122 338L1134 332L1138 352L1128 356Z" />

            <g fill="none" stroke="#183657" strokeLinecap="round" opacity="0.55">
              <path strokeWidth="1.4" d="M1018 176L1024 204L1034 226" />
              <path strokeWidth="1.3" d="M997 226L1010 244L1018 268" />
              <path strokeWidth="1.3" d="M1062 250L1064 282L1054 300" />
              <path strokeWidth="1.2" d="M1112 278L1104 296L1112 318" />
              <path strokeWidth="1.2" d="M1146 326L1136 348L1140 368" />
              <path strokeWidth="1.2" d="M984 328L996 350L1004 372" />
            </g>

            <path fill="none" stroke="url(#summitRim)" strokeWidth="1.7" strokeLinejoin="round" d="M980 76L996 93L1007 117L1028 133L1041 162L1069 180L1085 210L1116 226L1136 252L1164 270L1190 296L1220 312L1248 344" />
            <path fill="none" stroke="#d2dcef" strokeWidth="1.2" strokeLinejoin="round" opacity="0.32" d="M980 76L962 98L952 114L931 132L920 162L895 176L880 205L851 226L834 258L802 286L784 316L752 340L732 374L702 398" />
          </g>

          <path className="summitMistBack" fill="url(#summitMistWide)" filter="url(#summitBlur)" opacity="0.9" d="M540 438C624 420 702 430 784 440C866 450 940 440 1020 448C1100 456 1180 440 1262 446C1340 452 1394 440 1440 446V486C1370 478 1300 492 1222 486C1134 480 1054 496 964 488C878 480 800 496 714 486C642 478 578 486 540 476Z" />

          <path fill="url(#summitValleyFar)" d="M0 486C82 472 160 480 242 486C330 492 400 470 482 476C562 482 630 506 714 502C800 498 872 468 958 476C1038 484 1106 512 1192 506C1282 500 1352 480 1440 488V590H0Z" />
          <g fill="none" stroke="#95a0c0" strokeLinecap="round" opacity="0.18">
            <path strokeWidth="1.1" d="M120 508C190 498 250 506 316 512" />
            <path strokeWidth="1.1" d="M760 522C828 512 888 500 944 498" />
            <path strokeWidth="1.1" d="M1090 534C1160 526 1218 512 1288 514" />
          </g>

          <path className="summitMistMid" fill="url(#summitMistPeach)" filter="url(#summitBlur)" opacity="0.72" d="M240 490C370 478 494 496 620 486C744 476 856 500 986 490C1120 480 1268 498 1440 482V522C1310 510 1190 526 1060 516C928 506 810 528 676 518C540 508 404 524 240 512Z" />

          <path fill="url(#summitValleyMid)" d="M0 520C74 512 140 518 212 528C292 540 364 526 438 514C502 504 556 512 618 520C684 528 748 528 812 522C884 516 950 512 1022 524C1086 534 1152 550 1224 548C1312 546 1380 522 1440 518V640H0Z" />
          <g fill="none" stroke="#7c8db0" strokeLinecap="round" opacity="0.16">
            <path strokeWidth="1.1" d="M40 548C120 538 200 542 280 552" />
            <path strokeWidth="1.1" d="M560 536C630 548 706 550 780 540" />
            <path strokeWidth="1.1" d="M900 540C968 550 1038 560 1100 558" />
          </g>

          <path fill="url(#summitMistCool)" filter="url(#summitBlurSoft)" opacity="0.55" d="M-40 538C130 528 286 540 454 532C622 524 764 540 930 534C1090 528 1260 538 1480 526V550C1300 558 1110 546 948 554C770 562 610 548 446 556C290 564 130 552-40 558Z" />

          <g className="summitVillage">
            <Cabins items={CABINS_A} />
            <Cabins items={CABINS_B} />
          </g>

          <path fill="url(#summitValleyNear)" d="M0 566C92 554 168 560 252 566C330 572 398 556 470 552C548 548 614 558 688 560C770 562 838 548 914 552C994 556 1066 570 1146 566C1234 562 1334 540 1440 536V760H0Z" />
          <g fill="none" stroke="#4d6788" strokeLinecap="round" opacity="0.22">
            <path strokeWidth="1.2" d="M70 586C150 574 230 578 310 588" />
            <path strokeWidth="1.2" d="M430 578C510 570 588 578 660 588" />
            <path strokeWidth="1.2" d="M760 588C840 574 910 570 990 584" />
          </g>

          <g className="summitPinesFar">
            <Pines items={FAR_PINES} />
          </g>
          <Cabins items={CABINS_C} />
        </g>

        <g className="summitForeground">
          <path fill="url(#summitForeSlope)" d={FOREGROUND_SLOPE} />
          <path fill="#0a1c30" opacity="0.55" d="M0 642C130 626 244 632 364 646C250 652 130 654 0 668Z" />
          <path fill="#0c2037" opacity="0.5" d="M384 662C502 648 594 652 684 668C582 674 480 674 384 678Z" />
          <path fill="#16304b" opacity="0.45" d="M760 648C840 630 920 620 1002 612C920 634 844 650 768 662Z" />
          <path fill="#23405f" opacity="0.5" d="M1118 566L1174 520L1202 512L1188 552L1228 532L1256 500L1276 530L1242 570L1218 610L1178 594Z" />
          <path fill="#254360" opacity="0.48" d="M1392 500L1438 494L1440 556L1416 540L1398 552L1408 522Z" />
          <path fill="#142b45" opacity="0.7" d="M1128 590L1182 560L1206 566L1174 604L1110 624Z" />
          <path fill="#243e5b" opacity="0.42" d="M1232 506L1268 492L1300 498L1272 518L1248 540L1222 552Z" />
          <path fill="#223b58" opacity="0.4" d="M1344 498L1382 502L1394 536L1362 520L1328 514Z" />
          <path fill="none" stroke="#d8a080" strokeWidth="1.3" strokeLinecap="round" opacity="0.2" d="M1150 546L1182 520L1210 506" />
          <path fill="none" stroke="#cca08a" strokeWidth="1.3" strokeLinecap="round" opacity="0.18" d="M1288 492L1330 492L1368 498" />

          <g className="summitPinesMid">
            <Pines items={MID_PINES} />
          </g>

          <g className="summitPortalRoad">
            <ellipse cx="1312" cy="602" rx="132" ry="116" fill="url(#summitPortalHalo)" opacity="0.7" />

            <path fill="url(#summitPortalWall)" d={PORTAL_FACADE} stroke="#08172a" strokeWidth="1.5" />
            <g clipPath="url(#summitPortalClip)" fill="none" stroke="#0b1b2f" strokeWidth="1.25" opacity="0.55">
              {[548, 563, 578, 593, 608, 623, 638, 653, 668].map(y => (
                <path key={y} d={`M 1208 ${y} H 1416`} />
              ))}
              <path d="M1228 548V563M1246 563V578M1228 578V593M1244 593V608M1228 608V623M1246 623V638M1228 638V653M1244 653V668M1228 668V672" />
              <path d="M1394 548V563M1410 563V578M1392 578V593M1408 593V608M1394 608V623M1410 623V638M1392 638V653M1408 653V668M1394 668V672" />
            </g>
            <path fill="none" stroke="#d9b29e" strokeWidth="1.3" opacity="0.25" d="M1218 580Q1222 550 1252 540L1312 520L1372 540Q1402 550 1406 580" />

            <path fill="url(#summitArchStone)" d={RING_OUTER} stroke="#081525" strokeWidth="2" />
            <g stroke="#0c1c30" strokeWidth="1.2" strokeLinejoin="round">
              {ARCH_WEDGES.map(([d, fill]) => <path key={d} fill={fill} d={d} />)}
            </g>
            <g fill="none" stroke="#0c1c30" strokeWidth="1.3">
              <path d="M1232 616H1262M1232 632H1262M1232 648H1262M1232 664H1262" />
              <path d="M1362 616H1392M1362 632H1392M1362 648H1392M1362 664H1392" />
            </g>
            <path fill="#3b4c67" opacity="0.85" d="M1312 528L1318 536L1312 544L1306 536Z" />
            <path fill="none" stroke="#d7b7a6" strokeWidth="1.2" opacity="0.28" d="M1312 520A80 80 0 0 1 1392 600" />
            <path fill="none" stroke="#071423" strokeWidth="2.6" d="M1262 668V600A50 50 0 0 1 1362 600V668" />

            <path fill="url(#summitTunnelDark)" d={PORTAL_OPENING} stroke="#081525" strokeWidth="2.5" />
            <g clipPath="url(#summitOpeningClip)">
              <path fill="#09182b" opacity="0.86" d="M1271 668V603A41 41 0 0 1 1353 603V668Z" />
              <path fill="url(#summitTunnelDepth)" d="M1282 668V608A30 30 0 0 1 1342 608V668Z" />
              <path fill="#0e2038" opacity="0.9" d="M1294 668V634A18 18 0 0 1 1330 634V668Z" />
              <ellipse cx="1312" cy="652" rx="28" ry="22" fill="url(#summitMouthGlow)" opacity="0.82" />
              <path fill="#ffd38c" opacity="0.82" d="M1300 668V647A12 12 0 0 1 1324 647V668Z" />
              <path fill="#fff1cb" opacity="0.85" d="M1304 668V650A8 8 0 0 1 1320 650V668Z" />
              <g>
                <circle cx="1312" cy="577" r="12" fill="url(#summitLampGlow)" opacity="0.9" />
                <circle cx="1312" cy="577" r="2.2" fill="#fff0c7" />
                <circle cx="1310" cy="600" r="9" fill="url(#summitLampGlow)" opacity="0.8" />
                <circle cx="1310" cy="600" r="1.8" fill="#ffe6b3" />
                <circle cx="1309" cy="620" r="7" fill="url(#summitLampGlow)" opacity="0.7" />
                <circle cx="1309" cy="620" r="1.5" fill="#ffdca0" />
                <circle cx="1308" cy="637" r="5" fill="url(#summitLampGlow)" opacity="0.6" />
                <circle cx="1308" cy="637" r="1.2" fill="#ffd391" />
              </g>
              <path fill="none" stroke="#ffc57a" strokeWidth="2.6" strokeLinecap="round" opacity="0.48" d="M1264 656Q1268 626 1280 610" />
              <path fill="none" stroke="#ffc57a" strokeWidth="2.6" strokeLinecap="round" opacity="0.42" d="M1360 656Q1356 626 1344 610" />
              <path fill="none" stroke="#3c4c66" strokeWidth="1.2" opacity="0.45" d="M1266 668V601A46 46 0 0 1 1358 601" />
            </g>

            <g>
              <circle cx="1247" cy="610" r="27" fill="url(#summitLampGlow)" opacity="0.85" />
              <rect x="1244" y="602" width="6" height="11" rx="1.6" fill="#0d1e32" />
              <path fill="none" stroke="#5e6a82" strokeWidth="1.5" strokeLinecap="round" d="M1242 604H1252" />
              <circle cx="1247" cy="610" r="2.8" fill="#ffe6ad" />
              <circle cx="1247" cy="609.6" r="1.3" fill="#fffaf0" />
              <circle cx="1377" cy="610" r="27" fill="url(#summitLampGlow)" opacity="0.85" />
              <rect x="1374" y="602" width="6" height="11" rx="1.6" fill="#0d1e32" />
              <path fill="none" stroke="#5e6a82" strokeWidth="1.5" strokeLinecap="round" d="M1372 604H1382" />
              <circle cx="1377" cy="610" r="2.8" fill="#ffe6ad" />
              <circle cx="1377" cy="609.6" r="1.3" fill="#fffaf0" />
            </g>

            <g clipPath="url(#summitRoadClip)">
              <path fill="none" stroke="#e09a5d" strokeWidth="38" strokeLinecap="round" strokeLinejoin="round" opacity="0.08" d={HAIRPIN} />
              <path fill="none" stroke="#0a182b" strokeWidth="31" strokeLinecap="round" strokeLinejoin="round" opacity="0.82" d={HAIRPIN} />
              <path fill="none" stroke="#040d19" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" d={HAIRPIN} />
              <path fill="none" stroke="url(#summitRoadFill)" strokeWidth="21" strokeLinecap="round" strokeLinejoin="round" d={HAIRPIN} />
              <path fill="none" stroke="#9f8f8f" strokeWidth="1" strokeLinecap="round" opacity="0.3" transform="translate(0 -5.5)" d={HAIRPIN} />
              <g>
                {LIGHT_POOLS.map(([cx, cy, rx, ry]) => (
                  <ellipse key={`${cx}-${cy}`} cx={cx} cy={cy} rx={rx} ry={ry} fill="url(#summitPoolGlow)" opacity="0.56" />
                ))}
              </g>
              <path fill="none" stroke="#f5d3a2" strokeWidth="1.15" strokeDasharray="7 12" strokeLinecap="round" opacity="0.62" d={HAIRPIN} />
              <path fill="none" stroke="#dfb185" strokeWidth="1.2" opacity="0.4" d="M1212 644C1176 635 1144 623 1106 615C1064 607 1026 603 986 606C936 610 888 623 842 637C798 650 754 660 724 668" />
              <path fill="none" stroke="#dca97c" strokeWidth="1.2" opacity="0.35" d="M726 712C758 720 802 719 852 715C910 710 970 702 1034 700C1102 698 1164 710 1232 721C1298 731 1370 736 1440 735" />
              <g>
                {ROAD_LAMPS.map(([x, baseY, topY, glow]) => (
                  <g key={`${x}-${baseY}`}>
                    <path fill="none" stroke="#061424" strokeWidth="1.8" strokeLinecap="round" d={`M${x} ${baseY}L${x} ${topY}`} />
                    <path fill="none" stroke="#7e7e94" strokeWidth="0.6" opacity="0.4" d={`M${x} ${baseY - 2}L${x} ${topY}`} />
                    <circle cx={x} cy={topY} r={glow} fill="url(#summitLampGlow)" opacity="0.9" />
                    <circle cx={x} cy={topY} r="2" fill="#ffe8b7" />
                    <circle cx={x} cy={topY} r="0.9" fill="#fffaf0" />
                  </g>
                ))}
              </g>
              <g className="summitCar">
                <animateMotion dur="19s" begin="1.5s" repeatCount="indefinite" rotate="auto">
                  <mpath href="#summitRoadPath" />
                </animateMotion>
                <ellipse cx="9" cy="0" rx="16" ry="7" fill="url(#summitCarGlow)" opacity="0.9" />
                <ellipse cx="-9" cy="0" rx="6" ry="5" fill="#ff8a5c" opacity="0.22" />
                <rect x="-7.5" y="-3.3" width="14.5" height="6.6" rx="2.6" fill="#0b1a2d" />
                <path fill="#1e3652" d="M-4-2.4H3.4L5.2 0L3.4 2.4H-4Z" />
                <circle cx="7.2" cy="-1.8" r="1.35" fill="#fff7de" />
                <circle cx="7.2" cy="1.8" r="1.35" fill="#fff7de" />
                <circle cx="-7.6" cy="0" r="1.25" fill="#ff765a" />
              </g>
            </g>

            <g clipPath="url(#summitOpeningClip)">
              <ellipse cx="1312" cy="650" rx="36" ry="15" fill="url(#summitMouthGlow)" opacity="0.3" />
            </g>
          </g>

          <g className="summitPinesFront">
            <Pines items={FRONT_PINES} />
          </g>
        </g>
      </svg>
    </div>
  );
}
