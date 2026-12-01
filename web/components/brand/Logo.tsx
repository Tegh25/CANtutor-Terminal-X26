/** The Cut! mark: a frame with a diagonal cut through it, amber where the cut lands. */
export default function Logo({ size = 28 }: { size?: number; dark?: boolean }) {
  return (
    <span className="brand-logo" style={{ fontSize: size }}>
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect x="3" y="6" width="26" height="20" rx="5" fill="none" stroke="currentColor" strokeWidth="2.6" />
        <path d="M9 27 L23 5" stroke="var(--base)" strokeWidth="6" strokeLinecap="round" />
        <path d="M9 27 L23 5" stroke="var(--cut)" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <span>Cut!</span>
    </span>
  );
}
