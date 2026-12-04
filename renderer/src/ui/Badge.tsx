import React from "react";
import { PulseDot } from "./PulseDot";

export type BadgeTone = "neutral" | "accent" | "up" | "down" | "warn" | "info";

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: "sm" | "md";
  liveDot?: boolean;
}

const TONE_CSS: Record<
  BadgeTone,
  { bg: string; color: string; border?: string; dot?: "emerald" | "amber" | "rose" | "slate" }
> = {
  neutral: {
    bg: "var(--surface-subtle)",
    color: "var(--text-secondary)",
    border: "1px solid var(--border-subtle)",
    dot: "slate",
  },
  accent: {
    bg: "var(--accent-ink)",
    color: "var(--accent-ink-fg)",
    dot: "slate",
  },
  up: {
    bg: "var(--tone-up-bg)",
    color: "var(--tone-up)",
    border: "1px solid var(--tone-up-border)",
    dot: "rose",
  },
  down: {
    bg: "var(--tone-down-bg)",
    color: "var(--tone-down)",
    border: "1px solid var(--tone-down-border)",
    dot: "emerald",
  },
  warn: {
    bg: "var(--tone-warn-bg)",
    color: "var(--tone-warn)",
    border: "1px solid var(--tone-warn-border)",
    dot: "amber",
  },
  info: {
    bg: "var(--tone-info-bg)",
    color: "var(--tone-info)",
    border: "1px solid var(--tone-info-border)",
    dot: "emerald",
  },
};

export const Badge: React.FC<BadgeProps> = ({
  tone = "neutral",
  size = "sm",
  liveDot = false,
  className = "",
  style,
  children,
  ...rest
}) => {
  const cfg = TONE_CSS[tone];
  return (
    <span
      className={className}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: size === "md" ? "4px 12px" : "2px 8px",
        borderRadius: "var(--radius-pill)",
        fontSize: size === "md" ? "var(--text-sm)" : "var(--text-xs)",
        fontWeight: 700,
        whiteSpace: "nowrap",
        flexShrink: 0,
        lineHeight: 1.4,
        background: cfg.bg,
        color: cfg.color,
        border: cfg.border,
        fontVariantNumeric: "tabular-nums",
        ...style,
      }}
      {...rest}
    >
      {liveDot && <PulseDot tone={cfg.dot} live size={6} />}
      {children}
    </span>
  );
};
