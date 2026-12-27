import type { CSSProperties } from "react";
import { splitRopeAtMidpoint, type RopeCutMode, type RopeCutPhase } from "../lib/ropeCut";

interface RopeCutOverlayProps {
  stageWidth: number;
  phase: RopeCutPhase;
  mode?: RopeCutMode;
}

interface FiberSpec {
  d: string;
  fx: string;
  fy: string;
  fxEnd: string;
  fyEnd: string;
  frot: string;
  fdur: string;
  fdelay: string;
  width: number;
}

const FIBERS: FiberSpec[] = [
  { d: "M -2 0 Q 1 -2 4 0", fx: "-18px", fy: "-18px", fxEnd: "-26px", fyEnd: "38px", frot: "-115deg", fdur: "510ms", fdelay: "0ms", width: 1.2 },
  { d: "M -3 0 Q 0 1.5 3 -0.5", fx: "19px", fy: "-16px", fxEnd: "30px", fyEnd: "42px", frot: "128deg", fdur: "490ms", fdelay: "10ms", width: 1.1 },
  { d: "M -2.5 0 Q 0 -1.5 2.5 1", fx: "-24px", fy: "-6px", fxEnd: "-38px", fyEnd: "50px", frot: "-88deg", fdur: "530ms", fdelay: "5ms", width: 1.0 },
  { d: "M -2 0 Q 0.5 1.8 3.5 0", fx: "24px", fy: "-4px", fxEnd: "37px", fyEnd: "48px", frot: "96deg", fdur: "520ms", fdelay: "14ms", width: 1.15 },
  { d: "M -1.5 0 Q 0 -1 2 0.5", fx: "-9px", fy: "-22px", fxEnd: "-14px", fyEnd: "32px", frot: "-145deg", fdur: "470ms", fdelay: "0ms", width: 0.95 },
  { d: "M -2 0 Q 0 1 2 -0.8", fx: "9px", fy: "-21px", fxEnd: "15px", fyEnd: "36px", frot: "152deg", fdur: "465ms", fdelay: "8ms", width: 0.9 },
  { d: "M -3 0 Q 0 1 4 0.2", fx: "-13px", fy: "6px", fxEnd: "-21px", fyEnd: "54px", frot: "-70deg", fdur: "540ms", fdelay: "16ms", width: 1.1 },
  { d: "M -2.5 0 Q 1 -1.2 3.2 0", fx: "12px", fy: "8px", fxEnd: "20px", fyEnd: "56px", frot: "78deg", fdur: "535ms", fdelay: "12ms", width: 1.0 },
  { d: "M -1.8 0 Q 0 1.2 1.8 0", fx: "1px", fy: "-14px", fxEnd: "4px", fyEnd: "44px", frot: "105deg", fdur: "500ms", fdelay: "6ms", width: 0.85 },
];

/**
 * Articulated tactile SVG scissors + glint flash + cotton fiber burst.
 * Rendered above cards (z-[35]) and anchored to the exact live de Casteljau midpoint.
 */
export function RopeCutOverlay({ stageWidth, phase, mode = "clear" }: RopeCutOverlayProps) {
  if (phase !== "approach" && phase !== "snip" && phase !== "drop") {
    return null;
  }

  const { midpoint } = splitRopeAtMidpoint(stageWidth);
  const isApproach = phase === "approach";
  const showSnipFx = phase === "snip" || phase === "drop";

  return (
    <svg
      width={stageWidth}
      height={180}
      viewBox={`0 0 ${stageWidth} 180`}
      fill="none"
      data-rope-cut-mode={mode}
      className="rope-cut-overlay pointer-events-none absolute top-0 left-0 z-[35] overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="scissorsBladeTopGrad" x1="-30" y1="-8" x2="6" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--color-scissors-blade-highlight)" />
          <stop offset="52%" stopColor="var(--color-scissors-blade)" />
          <stop offset="100%" stopColor="var(--color-scissors-blade-dark)" />
        </linearGradient>
        <linearGradient id="scissorsBladeBottomGrad" x1="-30" y1="6" x2="6" y2="-4" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--color-scissors-blade)" />
          <stop offset="60%" stopColor="var(--color-scissors-blade-dark)" />
          <stop offset="100%" stopColor="var(--color-scissors-edge)" />
        </linearGradient>
        <radialGradient id="scissorsRivetGrad" cx="35%" cy="32%" r="70%">
          <stop offset="0%" stopColor="#f3dfb0" />
          <stop offset="60%" stopColor="var(--color-scissors-rivet)" />
          <stop offset="100%" stopColor="#6f5327" />
        </radialGradient>
        <filter id="scissorsDropShadow" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow
            dx="0"
            dy="2.5"
            stdDeviation="2"
            floodColor="rgba(0,0,0,0.22)"
          />
        </filter>
      </defs>

      <g transform={`translate(${midpoint.x}, ${midpoint.y})`}>
        {/* Scissors rig — stable key across snip -> drop so exit glide never restarts */}
        <g
          key={isApproach ? "scissors-in" : "scissors-out"}
          className={isApproach ? "scissors-approach" : "scissors-snip-exit"}
          filter="url(#scissorsDropShadow)"
        >
          {/* Blade B: lower blade edge pointing left (+y) crossed to upper thumb bow (-y) */}
          <g className={isApproach ? "scissors-blade-bottom-open" : "scissors-blade-bottom-snap"}>
            {/* Bevelled metallic blade */}
            <path
              d="M -33 1.4 Q -16 0.2 3 -1.2 L 10 -2.4 L 10 1.4 Q -11 5.0 -32.2 2.8 Q -33.6 2.3 -33 1.4 Z"
              fill="url(#scissorsBladeBottomGrad)"
              stroke="var(--color-scissors-edge)"
              strokeWidth="0.7"
              strokeLinejoin="round"
            />
            {/* Cutting edge glint */}
            <line
              x1="-31"
              y1="1.6"
              x2="2"
              y2="-0.5"
              stroke="var(--color-scissors-blade-highlight)"
              strokeWidth="0.65"
              strokeOpacity="0.72"
              strokeLinecap="round"
            />
            {/* Crossed shank to upper thumb handle bow */}
            <path
              d="M 8 -1.6 L 19 -6.6"
              stroke="var(--color-scissors-handle)"
              strokeWidth="3.4"
              strokeLinecap="round"
            />
            {/* Upper oval handle bow (hollow ring) */}
            <ellipse
              cx="27"
              cy="-9.8"
              rx="8.0"
              ry="5.2"
              transform="rotate(-14 27 -9.8)"
              fill="none"
              stroke="var(--color-scissors-handle)"
              strokeWidth="3.4"
            />
            <ellipse
              cx="27"
              cy="-9.8"
              rx="8.0"
              ry="5.2"
              transform="rotate(-14 27 -9.8)"
              fill="none"
              stroke="var(--color-scissors-handle-rim)"
              strokeWidth="0.8"
              strokeOpacity="0.55"
            />
          </g>

          {/* Blade A: upper blade edge pointing left (-y) crossed to lower finger bow (+y) */}
          <g className={isApproach ? "scissors-blade-top-open" : "scissors-blade-top-snap"}>
            {/* Bevelled metallic upper blade */}
            <path
              d="M -33 -1.4 Q -16 -0.2 3 1.2 L 10 2.4 L 10 -1.4 Q -11 -5.0 -32.2 -2.8 Q -33.6 -2.3 -33 -1.4 Z"
              fill="url(#scissorsBladeTopGrad)"
              stroke="var(--color-scissors-edge)"
              strokeWidth="0.7"
              strokeLinejoin="round"
            />
            {/* Bright spine highlight */}
            <path
              d="M -29 -2.6 Q -10 -4.1 8 -1.2"
              stroke="var(--color-scissors-blade-highlight)"
              strokeWidth="0.85"
              strokeOpacity="0.88"
              strokeLinecap="round"
            />
            {/* Cutting edge */}
            <line
              x1="-31"
              y1="-1.6"
              x2="2"
              y2="0.5"
              stroke="var(--color-scissors-blade-highlight)"
              strokeWidth="0.6"
              strokeOpacity="0.62"
              strokeLinecap="round"
            />
            {/* Crossed shank to lower finger handle bow */}
            <path
              d="M 8 1.6 L 20 6.8"
              stroke="var(--color-scissors-handle)"
              strokeWidth="3.4"
              strokeLinecap="round"
            />
            {/* Lower oval handle bow (hollow ring) */}
            <ellipse
              cx="28"
              cy="10"
              rx="8.6"
              ry="5.6"
              transform="rotate(14 28 10)"
              fill="none"
              stroke="var(--color-scissors-handle)"
              strokeWidth="3.4"
            />
            <ellipse
              cx="28"
              cy="10"
              rx="8.6"
              ry="5.6"
              transform="rotate(14 28 10)"
              fill="none"
              stroke="var(--color-scissors-handle-rim)"
              strokeWidth="0.8"
              strokeOpacity="0.55"
            />
          </g>

          {/* Center brass pivot rivet */}
          <circle r="3.4" fill="var(--color-scissors-edge)" />
          <circle r="2.7" fill="url(#scissorsRivetGrad)" />
          <line
            x1="-1.3"
            y1="-0.9"
            x2="1.3"
            y2="0.9"
            stroke="rgba(45,30,10,0.55)"
            strokeWidth="0.7"
            strokeLinecap="round"
          />
          <circle cx="-0.8" cy="-0.8" r="0.65" fill="rgba(255,255,255,0.65)" />
        </g>

        {/* Glint spark & cotton twine fiber burst (kept mounted across snip -> drop) */}
        {showSnipFx && (
          <g key="snip-fx">
            {/* Sharp 1-frame metallic glint flash */}
            <g className="scissors-glint">
              <circle r="8" fill="var(--color-rope-spark)" opacity="0.4" />
              <path
                d="M 0 -13 L 1.8 -1.8 L 13 0 L 1.8 1.8 L 0 13 L -1.8 1.8 L -13 0 L -1.8 -1.8 Z"
                fill="var(--color-rope-spark)"
              />
            </g>

            {/* 9 cotton twine fibers bursting radially and drooping with gravity */}
            {FIBERS.map((fiber, idx) => (
              <path
                key={idx}
                d={fiber.d}
                stroke="var(--color-rope-fiber)"
                strokeWidth={fiber.width}
                strokeLinecap="round"
                className="rope-fiber-particle"
                style={
                  {
                    "--fx": fiber.fx,
                    "--fy": fiber.fy,
                    "--fx-end": fiber.fxEnd,
                    "--fy-end": fiber.fyEnd,
                    "--frot": fiber.frot,
                    "--fdur": fiber.fdur,
                    "--fdelay": fiber.fdelay,
                  } as CSSProperties
                }
              />
            ))}
          </g>
        )}
      </g>
    </svg>
  );
}
