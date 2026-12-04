import React from "react";

interface SectionHeaderProps {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  rightSlot?: React.ReactNode;
  marginBottom?: number;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  eyebrow,
  title,
  subtitle,
  rightSlot,
  marginBottom = 16,
}) => (
  <div
    style={{
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 10,
      marginBottom,
    }}
  >
    <div style={{ minWidth: 0, flex: "1 1 220px" }}>
      {eyebrow && (
        <div
          style={{
            fontSize: "var(--text-xs)",
            fontWeight: 700,
            letterSpacing: "0.06em",
            color: "var(--text-muted)",
          }}
        >
          {eyebrow}
        </div>
      )}
      <div
        style={{
          fontSize: 20,
          fontWeight: 800,
          color: "var(--text-primary)",
          letterSpacing: -0.4,
          marginTop: eyebrow ? 4 : 0,
        }}
      >
        {title}
      </div>
      {subtitle && (
        <div
          style={{
            fontSize: "var(--text-sm)",
            color: "var(--text-secondary)",
            marginTop: 3,
          }}
        >
          {subtitle}
        </div>
      )}
    </div>
    {rightSlot && <div style={{ flexShrink: 0 }}>{rightSlot}</div>}
  </div>
);
