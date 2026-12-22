import type { ClipStyle } from "../types";

interface ClothespinProps {
  styleType?: ClipStyle;
  pinned?: boolean;
}

export function Clothespin({ styleType = "wood", pinned = false }: ClothespinProps) {
  if (styleType === "brass") {
    return (
      <div
        className="relative flex flex-col items-center pointer-events-none select-none"
        aria-hidden="true"
      >
        <svg
          width="20"
          height="28"
          viewBox="0 0 20 28"
          fill="none"
          className="drop-shadow-[0_1.5px_1.5px_rgba(28,27,24,0.18)]"
        >
          {/* Minimal wire loop hooking over the steel tension wire */}
          <path
            d="M7.5 10V4.8C7.5 3.25 8.62 2 10 2C11.38 2 12.5 3.25 12.5 4.8V10"
            stroke="#8A795D"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          {/* Matte brushed brass clip body (Traveler's Company / MUJI inspired) */}
          <rect
            x="5.5"
            y="9.5"
            width="9"
            height="15.5"
            rx="1.6"
            fill="url(#matteBrass)"
            stroke="#7C6B4E"
            strokeWidth="0.75"
          />
          {/* Subtle horizontal grip crease */}
          <line
            x1="7.2"
            y1="21.8"
            x2="12.8"
            y2="21.8"
            stroke="#6E5E42"
            strokeWidth="0.7"
            strokeOpacity="0.55"
          />
          {/* Tiny pin indicator */}
          {pinned && (
            <circle
              cx="10"
              cy="14.5"
              r="1.45"
              fill="#2C4A63"
              stroke="#FDFCFA"
              strokeWidth="0.5"
            />
          )}
          <defs>
            <linearGradient
              id="matteBrass"
              x1="5.5"
              y1="9.5"
              x2="14.5"
              y2="25"
              gradientUnits="userSpaceOnUse"
            >
              <stop stopColor="#DFD0AC" />
              <stop offset="0.55" stopColor="#C4B083" />
              <stop offset="1" stopColor="#A48E60" />
            </linearGradient>
          </defs>
        </svg>
      </div>
    );
  }

  return (
    <div
      className="relative flex flex-col items-center pointer-events-none select-none"
      aria-hidden="true"
    >
      <svg
        width="16"
        height="28"
        viewBox="0 0 16 28"
        fill="none"
        className="drop-shadow-[0_1.5px_1.5px_rgba(28,27,24,0.16)]"
      >
        {/* Slim Japanese hinoki / beechwood mini peg */}
        <path
          d="M5 2.4C5 1.63 5.63 1 6.4 1H9.6C10.37 1 11 1.63 11 2.4L11.6 24.4C11.6 25.28 10.88 26 10 26H6C5.12 26 4.4 25.28 4.4 24.4L5 2.4Z"
          fill="url(#hinokiWood)"
          stroke="#9C8569"
          strokeWidth="0.7"
        />
        {/* Fine vertical highlight */}
        <line
          x1="6.6"
          y1="2.2"
          x2="6.3"
          y2="24.5"
          stroke="#F5EAD9"
          strokeWidth="0.6"
          strokeOpacity="0.65"
        />
        {/* Brushed steel spring band */}
        <rect
          x="4.1"
          y="10.8"
          width="7.8"
          height="2.4"
          rx="0.7"
          fill="url(#steelBand)"
          stroke="#6F6B64"
          strokeWidth="0.55"
        />
        {/* Center seam below spring */}
        <line
          x1="8"
          y1="13.5"
          x2="8"
          y2="25.5"
          stroke="#8A7358"
          strokeWidth="0.65"
          strokeOpacity="0.45"
        />
        {pinned && (
          <circle
            cx="8"
            cy="6.5"
            r="1.45"
            fill="#2C4A63"
            stroke="#FDFCFA"
            strokeWidth="0.5"
          />
        )}
        <defs>
          <linearGradient
            id="hinokiWood"
            x1="4.4"
            y1="1"
            x2="11.6"
            y2="26"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#E8D8C2" />
            <stop offset="0.55" stopColor="#D3BC9E" />
            <stop offset="1" stopColor="#BC9F7D" />
          </linearGradient>
          <linearGradient
            id="steelBand"
            x1="4.1"
            y1="10.8"
            x2="11.9"
            y2="13.2"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#AEAAA2" />
            <stop offset="0.5" stopColor="#DFDCD5" />
            <stop offset="1" stopColor="#87837B" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  );
}
