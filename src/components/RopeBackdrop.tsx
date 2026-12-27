import { getRopeAnchors, ROPE_Y0, ROPE_YC } from "../lib/layout";
import { splitRopeAtMidpoint, type RopeCutMode, type RopeCutPhase } from "../lib/ropeCut";

interface RopeBackdropProps {
  stageWidth: number;
  highlighted: boolean;
  cutPhase?: RopeCutPhase;
  mode?: RopeCutMode;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/**
 * Builds the right half curve reversed from anchor (x3, y3) -> midpoint M
 * so stroke-dashoffset draws symmetrically inward from both pins during rehang.
 */
function buildReversedRightPath(stageWidth: number): string {
  const { x0, x1, x2, x3 } = getRopeAnchors(stageWidth);
  const y0 = ROPE_Y0;
  const y1 = ROPE_YC;
  const y2 = ROPE_YC;
  const y3 = ROPE_Y0;

  const p01x = (x0 + x1) * 0.5;
  const p01y = (y0 + y1) * 0.5;
  const p12x = (x1 + x2) * 0.5;
  const p12y = (y1 + y2) * 0.5;
  const p23x = (x2 + x3) * 0.5;
  const p23y = (y2 + y3) * 0.5;

  const p012x = (p01x + p12x) * 0.5;
  const p012y = (p01y + p12y) * 0.5;
  const p123x = (p12x + p23x) * 0.5;
  const p123y = (p12y + p23y) * 0.5;

  const mx = (p012x + p123x) * 0.5;
  const my = (p012y + p123y) * 0.5;

  return `M ${fmt(x3)} ${fmt(y3)} C ${fmt(p23x)} ${fmt(p23y)}, ${fmt(p123x)} ${fmt(p123y)}, ${fmt(mx)} ${fmt(my)}`;
}

function RopeStrand({
  d,
  highlighted,
  drawIn = false,
}: {
  d: string;
  highlighted: boolean;
  drawIn?: boolean;
}) {
  const drawClass = drawIn ? "rope-rehang-draw" : undefined;
  const pathLengthProp = drawIn ? 1 : undefined;

  return (
    <>
      {/* Theme-aware soft rim so the rope stays crisp without a heavy halo */}
      <path
        d={d}
        pathLength={pathLengthProp}
        className={drawClass}
        stroke="var(--color-rope-rim)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Main curved suspension cord */}
      <path
        d={d}
        pathLength={pathLengthProp}
        className={drawClass}
        stroke={highlighted ? "var(--color-accent)" : "url(#ropeStroke)"}
        strokeWidth={highlighted ? "2.6" : "2"}
        strokeLinecap="round"
        filter="url(#ropeShadow)"
      />
      {/* Subtle woven twine highlight (during rehang, fades in once taut) */}
      {!highlighted && (
        <path
          d={d}
          className={drawIn ? "rope-rehang-twine-in" : undefined}
          stroke="var(--color-rope-twine)"
          strokeWidth="0.9"
          strokeDasharray="3 5"
          strokeLinecap="round"
        />
      )}
    </>
  );
}

export function RopeBackdrop({
  stageWidth,
  highlighted,
  cutPhase = "idle",
  mode = "clear",
}: RopeBackdropProps) {
  const anchors = getRopeAnchors(stageWidth);
  const split = splitRopeAtMidpoint(stageWidth);
  const rightFromPinPath = cutPhase === "rehang" ? buildReversedRightPath(stageWidth) : "";

  const isSplitRecoil = cutPhase === "snip";
  const isSplitDrop = cutPhase === "drop";
  const isBreath = cutPhase === "breath";
  const isRehang = cutPhase === "rehang";
  const isApproach = cutPhase === "approach";
  const isDeleteDrop = isSplitDrop && mode === "delete";
  const pinClassName = isDeleteDrop
    ? "rope-pin-delete-fade"
    : isBreath
      ? "rope-pin-pulse"
      : isRehang
        ? "rope-pin-rehang-pop"
        : undefined;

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
          <stop offset="0%" stopColor="var(--color-rope-edge)" />
          <stop offset="18%" stopColor="var(--color-rope-mid)" />
          <stop offset="50%" stopColor="var(--color-rope-center)" />
          <stop offset="82%" stopColor="var(--color-rope-mid)" />
          <stop offset="100%" stopColor="var(--color-rope-edge)" />
        </linearGradient>
        <filter id="ropeShadow" x="-4%" y="-15%" width="108%" height="160%">
          <feDropShadow
            dx="0"
            dy="1.5"
            stdDeviation="1.2"
            floodColor="var(--color-rope-shadow)"
            floodOpacity="1"
          />
        </filter>
      </defs>

      {/* Idle or tension-tremor full rope */}
      {(cutPhase === "idle" || isApproach) && (
        <g className={isApproach ? "rope-tension-tremor" : undefined}>
          <RopeStrand d={split.fullPath} highlighted={highlighted} />
        </g>
      )}

      {/* Snip notch recoil: exact de Casteljau halves still kissing at midpoint */}
      {isSplitRecoil && (
        <g className="rope-snip-recoil">
          <RopeStrand d={split.leftPath} highlighted={highlighted} />
          <RopeStrand d={split.rightPath} highlighted={highlighted} />
          {/* Tiny fresh cut notch glint */}
          <line
            x1={split.midpoint.x}
            y1={split.midpoint.y - 3.5}
            x2={split.midpoint.x}
            y2={split.midpoint.y + 3.5}
            stroke="var(--color-paper)"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.9"
          />
        </g>
      )}

      {/* Split whip & elastic droop from each anchor pin */}
      {isSplitDrop && (
        <>
          <g
            className="rope-half-left-drop"
            style={{ transformOrigin: `${anchors.x0}px ${ROPE_Y0}px` }}
          >
            <RopeStrand d={split.leftPath} highlighted={highlighted} />
          </g>
          <g
            className="rope-half-right-drop"
            style={{ transformOrigin: `${anchors.x3}px ${ROPE_Y0}px` }}
          >
            <RopeStrand d={split.rightPath} highlighted={highlighted} />
          </g>
        </>
      )}

      {/* Fresh rope draws in symmetrically from both pins with leading tip beads & spring sag */}
      {isRehang && (
        <g
          className="rope-rehang-sag"
          style={{ transformOrigin: `0px ${ROPE_Y0}px` }}
        >
          <RopeStrand d={split.leftPath} highlighted={highlighted} drawIn />
          <RopeStrand d={rightFromPinPath} highlighted={highlighted} drawIn />
          {/* Two tiny leading tip beads gliding inward along left/right curves to meet at midpoint */}
          <g
            className="rope-rehang-bead"
            style={{ offsetPath: `path("${split.leftPath}")` }}
          >
            <circle r="4" fill="var(--color-rope-spark)" opacity="0.45" />
            <circle r="1.9" fill="var(--color-rope-spark)" />
          </g>
          <g
            className="rope-rehang-bead"
            style={{ offsetPath: `path("${rightFromPinPath}")` }}
          >
            <circle r="4" fill="var(--color-rope-spark)" opacity="0.45" />
            <circle r="1.9" fill="var(--color-rope-spark)" />
          </g>
          {/* Midpoint knot spark + expanding micro-ring as both ends join */}
          <g
            transform={`translate(${split.midpoint.x}, ${split.midpoint.y})`}
            aria-hidden="true"
          >
            <circle
              r="3"
              fill="none"
              stroke="var(--color-rope-spark)"
              strokeWidth="1.2"
              className="rope-knot-ring"
            />
            <g className="rope-knot-spark">
              <circle r="4.5" fill="var(--color-rope-spark)" opacity="0.72" />
              <path
                d="M 0 -7.5 L 1.2 -1.2 L 7.5 0 L 1.2 1.2 L 0 7.5 L -1.2 1.2 L -7.5 0 L -1.2 -1.2 Z"
                fill="var(--color-rope-spark)"
              />
            </g>
          </g>
        </g>
      )}

      {/* Top-edge anchor pins (pulse during breath, nudge on rehang catch, fade out on delete drop) */}
      <circle
        cx={anchors.x0}
        cy={ROPE_Y0 + 1}
        r="3"
        fill="var(--color-rope-pin-fill)"
        stroke="var(--color-rope-pin-stroke)"
        strokeWidth="1"
        className={pinClassName}
      />
      <circle
        cx={anchors.x3}
        cy={ROPE_Y0 + 1}
        r="3"
        fill="var(--color-rope-pin-fill)"
        stroke="var(--color-rope-pin-stroke)"
        strokeWidth="1"
        className={pinClassName}
      />
    </svg>
  );
}
