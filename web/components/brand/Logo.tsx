import Mascot from "./Mascot";

export default function Logo({ size = 34, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <span className={`brand-logo ${dark ? "on-dark" : ""}`} style={{ fontSize: size * 0.82 }}>
      <Mascot size={size} />
      <span className="brand-word">
        Cut<span className="bang">!</span>
      </span>
    </span>
  );
}
