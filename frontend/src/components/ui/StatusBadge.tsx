export type StatusTone = "positive" | "warning" | "negative" | "neutral";

export interface StatusBadgeProps {
  tone?: StatusTone;
  label: string;
  dot?: boolean;
  className?: string;
}

export function StatusBadge({
  tone = "neutral",
  label,
  dot = true,
  className = "",
}: StatusBadgeProps) {
  return (
    <span className={["ui-badge", `ui-badge--${tone}`, className].filter(Boolean).join(" ")}>
      {dot && <span className="ui-badge__dot" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}
