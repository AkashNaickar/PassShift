// Atmospheric Himalayan ridge backdrop for the welcome stage.
export function AlpineStage() {
  return (
    <svg
      className="welcome-alpine-bg"
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMidYMax slice"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="alpineSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#060B14" />
          <stop offset="48%" stopColor="#0D1829" />
          <stop offset="74%" stopColor="#1B2B42" />
          <stop offset="100%" stopColor="#09111E" />
        </linearGradient>
        <radialGradient id="dawnMist" cx="34%" cy="68%" r="46%">
          <stop offset="0%" stopColor="#E6B08A" stopOpacity="0.22" />
          <stop offset="45%" stopColor="#6482A8" stopOpacity="0.10" />
          <stop offset="100%" stopColor="#060B14" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ridgeFar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2A3E59" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#101C2E" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id="ridgeMid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#17263C" />
          <stop offset="100%" stopColor="#0B1424" />
        </linearGradient>
        <linearGradient id="ridgeNear" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0D1728" />
          <stop offset="100%" stopColor="#060B14" />
        </linearGradient>
        <linearGradient id="valleyFog" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#94B2D4" stopOpacity="0" />
          <stop offset="50%" stopColor="#94B2D4" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#060B14" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect width="1440" height="900" fill="url(#alpineSky)" />
      <rect width="1440" height="900" fill="url(#dawnMist)" />

      {/* Far Himalayan range */}
      <path
        d="M0 640 L110 585 L215 612 L340 520 L435 558 L545 455 L640 532 L760 492 L875 568 L1010 510 L1140 565 L1290 505 L1440 560 L1440 900 L0 900 Z"
        fill="url(#ridgeFar)"
      />
      {/* Subtle snow crest hairline on far peak */}
      <path
        d="M340 520 L435 558 L545 455 L640 532"
        stroke="#E2E8F0"
        strokeOpacity="0.22"
        strokeWidth="1.2"
        fill="none"
      />

      {/* Atmospheric valley mist band */}
      <rect x="0" y="510" width="1440" height="170" fill="url(#valleyFog)" />

      {/* Mid Rohtang ridge */}
      <path
        d="M0 705 L165 640 L310 675 L465 590 L610 648 L780 585 L930 652 L1105 602 L1275 660 L1440 618 L1440 900 L0 900 Z"
        fill="url(#ridgeMid)"
      />

      {/* Foreground dark alpine floor */}
      <path
        d="M0 775 L220 732 L430 762 L650 715 L880 755 L1120 722 L1440 765 L1440 900 L0 900 Z"
        fill="url(#ridgeNear)"
      />
    </svg>
  );
}
