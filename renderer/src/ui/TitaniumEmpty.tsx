import React from "react";

interface TitaniumEmptyProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

/**
 * 钛金极昼定制线性空状态（替代默认 AntD 灰色盒子）
 */
export const TitaniumEmpty: React.FC<TitaniumEmptyProps> = ({
  title,
  description,
  action,
}) => (
  <div
    className="titanium-stagger"
    style={{
      padding: "34px 18px",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      textAlign: "center",
      gap: 10,
    }}
  >
    <div
      style={{
        width: 54,
        height: 54,
        borderRadius: 18,
        background: "var(--surface-subtle)",
        border: "1px solid var(--border-subtle)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: "var(--shadow-card)",
      }}
    >
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
        <rect
          x="3"
          y="4"
          width="18"
          height="16"
          rx="4"
          stroke="var(--text-muted)"
          strokeWidth="1.6"
        />
        <path
          d="M7 14L10.5 10.5L13.5 13L17 9"
          stroke="var(--text-primary)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="17" cy="9" r="1.8" fill="var(--tone-up)" />
      </svg>
    </div>
    <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", marginTop: 2 }}>
      {title}
    </div>
    {description && (
      <div
        style={{
          fontSize: 12,
          color: "var(--text-secondary)",
          maxWidth: 360,
          lineHeight: 1.6,
        }}
      >
        {description}
      </div>
    )}
    {action && <div style={{ marginTop: 6 }}>{action}</div>}
  </div>
);
