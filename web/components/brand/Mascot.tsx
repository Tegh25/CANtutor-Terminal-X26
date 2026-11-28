"use client";

export type Mood = "idle" | "talk" | "snap" | "cheer" | "think" | "sleep";

interface Props {
  size?: number;
  mood?: Mood;
  className?: string;
  /** Rotate the pupils toward a point, -1..1 on each axis. */
  look?: { x: number; y: number };
}

/**
 * Clappy — the Cut! mascot. A clapperboard with a face whose clapper arm
 * snaps shut when you say "Cut." Pure SVG + CSS; moods swap mouth/eyes and
 * drive the arm animation (see .clappy-* in app/styles/base.css).
 */
export default function Mascot({ size = 120, mood = "idle", className = "", look = { x: 0, y: 0 } }: Props) {
  const px = Math.max(-1, Math.min(1, look.x)) * 3.5;
  const py = Math.max(-1, Math.min(1, look.y)) * 3;
  return (
    <svg
      className={`clappy clappy-${mood} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role="img"
      aria-label="Clappy, the Cut! clapperboard mascot"
    >
      {/* shadow */}
      <ellipse cx="60" cy="112" rx="34" ry="5" fill="rgba(14,13,18,.18)" className="clappy-shadow" />
      <g className="clappy-body">
        {/* slate */}
        <rect x="18" y="44" width="84" height="62" rx="12" fill="#17151f" stroke="#0E0D12" strokeWidth="4" />
        <rect x="26" y="88" width="68" height="10" rx="5" fill="#2a2734" />
        <text x="60" y="96.5" textAnchor="middle" fontSize="8" fontWeight="800" fill="#FFD400" fontFamily="ui-monospace, monospace">
          TAKE 1
        </text>
        {/* face */}
        <g className="clappy-eyes">
          <ellipse cx="45" cy="66" rx="9" ry={mood === "cheer" ? 3 : 9.5} fill="#FFF8E7" />
          <ellipse cx="75" cy="66" rx="9" ry={mood === "cheer" ? 3 : 9.5} fill="#FFF8E7" />
          {mood !== "cheer" && mood !== "sleep" && (
            <>
              <circle cx={46 + px} cy={67 + py} r="4.4" fill="#0E0D12" />
              <circle cx={76 + px} cy={67 + py} r="4.4" fill="#0E0D12" />
              <circle cx={47.5 + px} cy={65.2 + py} r="1.5" fill="#fff" />
              <circle cx={77.5 + px} cy={65.2 + py} r="1.5" fill="#fff" />
            </>
          )}
          {mood === "sleep" && (
            <>
              <path d="M38 67 q7 5 14 0" stroke="#FFF8E7" strokeWidth="3" fill="none" strokeLinecap="round" />
              <path d="M68 67 q7 5 14 0" stroke="#FFF8E7" strokeWidth="3" fill="none" strokeLinecap="round" />
            </>
          )}
        </g>
        {/* cheeks */}
        <circle cx="33" cy="78" r="4" fill="#FF5A36" opacity=".55" />
        <circle cx="87" cy="78" r="4" fill="#FF5A36" opacity=".55" />
        {/* mouth */}
        {mood === "talk" || mood === "snap" ? (
          <ellipse className="clappy-mouth-talk" cx="60" cy="80" rx="6" ry="4.5" fill="#FF5A36" stroke="#FFF8E7" strokeWidth="2" />
        ) : mood === "cheer" ? (
          <path d="M48 76 q12 14 24 0 z" fill="#FF5A36" stroke="#FFF8E7" strokeWidth="2" strokeLinejoin="round" />
        ) : mood === "think" ? (
          <path d="M53 81 q6 -3 14 1" stroke="#FFF8E7" strokeWidth="3" fill="none" strokeLinecap="round" />
        ) : (
          <path d="M51 78 q9 7 18 0" stroke="#FFF8E7" strokeWidth="3" fill="none" strokeLinecap="round" />
        )}
        {/* fixed stripe band */}
        <g>
          <rect x="18" y="34" width="84" height="12" rx="3" fill="#FFF8E7" stroke="#0E0D12" strokeWidth="4" />
          <path d="M30 34 l-8 12 M46 34 l-8 12 M62 34 l-8 12 M78 34 l-8 12 M94 34 l-8 12" stroke="#0E0D12" strokeWidth="6" />
        </g>
        {/* clapper arm (hinged at the left) */}
        <g className="clappy-arm">
          <rect x="16" y="14" width="88" height="13" rx="3" fill="#FFD400" stroke="#0E0D12" strokeWidth="4" />
          <path d="M30 14 l-8 13 M48 14 l-8 13 M66 14 l-8 13 M84 14 l-8 13 M102 14 l-8 13" stroke="#0E0D12" strokeWidth="6" />
          <circle cx="21" cy="30" r="4" fill="#0E0D12" />
        </g>
      </g>
      {/* snap sparks */}
      <g className="clappy-sparks" stroke="#FFD400" strokeWidth="4" strokeLinecap="round">
        <path d="M110 20 l8 -6" />
        <path d="M112 32 l9 1" />
        <path d="M104 10 l3 -8" />
      </g>
    </svg>
  );
}
