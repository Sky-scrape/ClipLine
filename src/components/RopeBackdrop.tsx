import { getRopeAnchors, ROPE_Y0, ROPE_YC } from "../lib/layout";

interface RopeBackdropProps {
  stageWidth: number;
  highlighted: boolean;
}

export function RopeBackdrop({ stageWidth, highlighted }: RopeBackdropProps) {
  const ropeAnchors = getRopeAnchors(stageWidth);
  const ropePath = `M ${ropeAnchors.x0} ${ROPE_Y0} C ${ropeAnchors.x1} ${ROPE_YC}, ${ropeAnchors.x2} ${ROPE_YC}, ${ropeAnchors.x3} ${ROPE_Y0}`;

  return (
    <svg
      width={stageWidth}
      height={132}
      viewBox={`0 0 ${stageWidth} 132`}
      fill="none"
      className="pointer-events-none absolute top-0 left-0 z-10 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="ropeStroke"
          x1="0"
          y1="0"
          x2={stageWidth}
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#6E6A62" stopOpacity="0.62" />
          <stop offset="18%" stopColor="#4A4741" stopOpacity="0.88" />
          <stop offset="50%" stopColor="#3A3833" stopOpacity="0.92" />
          <stop offset="82%" stopColor="#4A4741" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#6E6A62" stopOpacity="0.62" />
        </linearGradient>
        <filter id="ropeShadow" x="-4%" y="-15%" width="108%" height="160%">
          <feDropShadow
            dx="0"
            dy="1.5"
            stdDeviation="1.2"
            floodColor="#1C1B18"
            floodOpacity="0.16"
          />
        </filter>
      </defs>
      {/* Theme-aware soft rim so the rope stays crisp without a heavy halo */}
      <path
        d={ropePath}
        stroke="var(--color-rope-rim)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Main curved suspension cord */}
      <path
        d={ropePath}
        stroke={highlighted ? "var(--color-accent)" : "url(#ropeStroke)"}
        strokeWidth={highlighted ? "2.6" : "2"}
        strokeLinecap="round"
        filter="url(#ropeShadow)"
      />
      {/* Subtle woven twine highlight */}
      {!highlighted && (
        <path
          d={ropePath}
          stroke="rgba(255,253,248,0.22)"
          strokeWidth="0.9"
          strokeDasharray="3 5"
          strokeLinecap="round"
        />
      )}
      {/* Top-edge anchor pins */}
      <circle
        cx={ropeAnchors.x0}
        cy={ROPE_Y0 + 1}
        r="3"
        fill="#4A4741"
        stroke="var(--color-rope-pin-stroke)"
        strokeWidth="1"
      />
      <circle
        cx={ropeAnchors.x3}
        cy={ROPE_Y0 + 1}
        r="3"
        fill="#4A4741"
        stroke="var(--color-rope-pin-stroke)"
        strokeWidth="1"
      />
    </svg>
  );
}
