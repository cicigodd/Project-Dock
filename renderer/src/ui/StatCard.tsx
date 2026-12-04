import React from "react";

interface StatCardProps {
  label: React.ReactNode;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  tone?: "default" | "up" | "down" | "warn";
  surface?: "transparent" | "subtle";
  valueSize?: number;
}

const VALUE_COLOR = {
  default: "var(--text-primary)",
  up: "var(--tone-up)",
  down: "var(--tone-down)",
  warn: "var(--tone-warn)",
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  subtext,
  tone = "default",
  surface = "subtle",
  valueSize = 20,
}) => (
  <div
    style={
      surface === "subtle"
        ? {
            background: "var(--surface-subtle)",
            border: "1px solid var(--border-subtle)",
            padding: "12px 14px",
            borderRadius: "var(--radius-md)",
            minWidth: 0,
            height: "100%",
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }
        : { minWidth: 0, height: "100%" }
    }
  >
    <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", fontWeight: 500 }}>
      {label}
    </div>
    <div
      className="num-tabular"
      style={{
        fontSize: valueSize,
        fontWeight: 800,
        color: VALUE_COLOR[tone],
        marginTop: 4,
        letterSpacing: -0.4,
      }}
    >
      {value}
    </div>
    {subtext && (
      <div
        className="num-tabular"
        style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", marginTop: 2 }}
      >
        {subtext}
      </div>
    )}
  </div>
);
