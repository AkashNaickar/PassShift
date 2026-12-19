// Schematic terrain. The corridor labels stay at text scale independently of the panorama.
export function AlpineStage() {
  return <div className="alpineScene" aria-hidden="true">
    <svg className="alpineRange" viewBox="0 0 1440 460" preserveAspectRatio="none">
      <defs>
        <linearGradient id="snowLight" x2="0" y2="1">
          <stop stopColor="#f8dfc8"/><stop offset=".46" stopColor="#d4b8ad"/><stop offset="1" stopColor="#60728b"/>
        </linearGradient>
        <linearGradient id="blueIce" x2=".26" y2="1">
          <stop stopColor="#cbd5e1"/><stop offset="1" stopColor="#263c5a"/>
        </linearGradient>
        <linearGradient id="valleyAir" x2="0" y2="1">
          <stop stopColor="#b3bfce" stopOpacity="0"/><stop offset=".62" stopColor="#bbc6d7" stopOpacity=".36"/>
          <stop offset="1" stopColor="#d9a78b" stopOpacity="0"/>
        </linearGradient>
        <linearGradient id="farFace" x2="0" y2="1">
          <stop stopColor="#263c5a"/><stop offset=".72" stopColor="#40516b"/><stop offset="1" stopColor="#162a45"/>
        </linearGradient>
      </defs>
      <path fill="url(#farFace)" d="M0 82 37 108 54 98 73 117 91 111 141 151 166 143 177 150 211 133 226 114 238 120 251 104 266 107 308 68 329 92 338 90 362 116 383 123 405 99 417 101 448 76 465 70 475 55 488 57 511 24 528 43 539 46 556 68 568 62 577 67 605 104 638 119 658 100 669 103 699 78 714 83 727 73 750 90 767 91 808 133 824 129 848 139 893 95 910 101 948 74 984 87 1008 69 1030 76 1075 47 1105 70 1131 63 1156 84 1195 105 1226 89 1253 99 1276 69 1291 78 1339 29 1364 58 1379 55 1412 83 1440 72V460H0Z"/>
      <g fill="url(#snowLight)">
        <path d="M141 151 211 133 226 114 238 120 219 122 207 144 193 145 163 167ZM221 144 251 104 266 107 308 68 295 100 281 111 282 121 259 128 236 158 251 123Z"/>
        <path d="M348 158 405 99 417 101 448 76 465 70 475 55 488 57 511 24 495 68 482 84 479 106 466 96 429 134 450 93 420 119 406 115 377 151 381 138Z"/>
        <path d="M483 145 513 60 510 97 493 127ZM507 117 538 70 525 100ZM537 113 568 62 562 89 553 91Z"/>
        <path d="M610 154 658 100 669 103 699 78 684 106 679 124 665 115 647 129 652 117ZM683 145 727 73 720 108 711 105Z"/>
        <path d="M828 163 893 95 870 135 861 134ZM1188 153 1276 69 1252 119 1240 112ZM1260 137 1339 29 1321 84 1304 91 1301 108 1296 97Z"/>
      </g>
      <g fill="url(#blueIce)">
        <path d="M308 68 329 92 338 90 362 116 343 107 359 142 324 104 321 113ZM511 24 528 43 539 46 556 68 539 57 553 87 524 54 530 76ZM568 62 577 67 605 104 638 119 624 128 598 108 583 85 579 93Z"/>
        <path d="M727 73 750 90 767 91 794 126 760 104 751 110ZM1339 29 1364 58 1379 55 1412 83 1377 67 1362 76Z"/>
      </g>
      <path fill="#263c5a" opacity=".74" d="M0 111 130 167 232 174 318 133 408 178 486 145 519 157 603 137 692 177 775 130 901 180 1060 140 1135 187 1368 112 1440 138V460H0Z"/>
      <path className="valleyAir" fill="url(#valleyAir)" d="M-100 76Q174 122 371 94T788 113T1550 68V259H-100Z"/>
      <path fill="#15253b" d="M0 94 40 127 50 123 110 166 126 162 175 183 211 183 257 204 312 188 357 163 379 167 414 148 459 169 498 163 542 190 615 151 632 155 668 133 709 151 732 144 767 160 832 120 874 124 949 183 1016 150 1072 176 1125 147 1203 162 1274 137 1293 141 1334 119 1373 124 1440 97V460H0Z"/>
      <path fill="#53667d" opacity=".54" d="M0 94 40 127 50 123 110 166 54 136 43 138ZM311 188 357 163 379 167 414 148 395 168 351 172ZM541 190 615 151 632 155 668 133 641 157 606 161ZM1203 162 1274 137 1293 141 1334 119 1296 148Z"/>
      <path fill="#0d192b" d="M0 214 45 235 116 249 204 232 227 217 253 214 316 183 339 187 365 180 401 199 445 188 465 172 486 177 509 160 525 164 545 148 566 164 584 166 617 193 660 207 699 198 720 181 758 178 788 160 835 183 895 207 963 201 1101 247 1222 195 1316 225 1440 160V460H0Z"/>
      <path fill="#566780" opacity=".6" d="M227 217 316 183 339 187 365 180 337 193 316 189 295 204 299 196ZM445 188 465 172 486 177 509 160 525 164 545 148 532 168 514 166 493 187 475 179ZM545 148 566 164 584 166 617 193 577 172 567 174ZM699 198 720 181 758 178 788 160 750 187 721 186Z"/>
      <path fill="#070f1c" d="M0 272 97 309 182 326 273 315 357 329 490 298 571 309 689 267 756 260 847 275 967 253 1099 256 1223 302 1293 280 1390 272 1440 243V460H0Z"/>
    </svg>
    <div className="alpineRoute">
      <svg viewBox="0 0 680 134" preserveAspectRatio="none">
        <path fill="none" stroke="rgba(248,250,252,.72)" strokeWidth="1.5" d="M23 106C84 98 88 78 141 84S199 72 178 67 156 52 219 50Q259 51 298 36M488 36Q534 46 559 30T650 14"/>
        <path stroke="#f59e0b" strokeDasharray="4 4" strokeWidth="1.5" d="M298 36H488"/>
        <g fill="#07101e" stroke="#f8fafc" strokeWidth="1.5">
          <circle cx="23" cy="106" r="3"/><circle cx="298" cy="36" r="3"/>
          <circle cx="488" cy="36" r="3"/><circle cx="650" cy="14" r="3"/>
        </g>
      </svg>
      <span>Manali · 2,050 m</span><span>South Portal · 3,060 m</span>
      <span>Atal Tunnel · 9.02 km</span><span>Sissu · 3,120 m</span>
    </div>
    {Array.from({length:20},(_,i)=><i key={i} style={{
      left:(i*37+3)%99+"%",top:(i*23+2)%57+"%",width:1.5+i%3*.5,
      opacity:.18+i%6*.05,animationDelay:-i*2.3+"s"
    }}/>)}
  </div>;
}
