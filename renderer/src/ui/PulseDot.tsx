import React from "react";

interface PulseDotProps {
  tone?: "emerald" | "amber" | "rose" | "slate";
  live?: boolean;
  size?: number;
}

const TONE_MAP = {
  emerald: { dot: "#10b981", halo: "rgba(16, 185, 129, 0.38)" },
  amber: { dot: "#f59e0b", halo: "rgba(245, 158, 11, 0.36)" },
  rose: { dot: "#e11d48", halo: "rgba(225, 29, 72, 0.36)" },
  slate: { dot: "#64748b", halo: "rgba(100, 116, 139, 0.28)" },
};

/**
 * 实时运行呼吸脉冲点（交易中 / 守护运行中可视化状态提示）
 */
export const PulseDot: React.FC<PulseDotProps> = ({
  tone = "emerald",
  live = true,
  size = 8,
}) => {
  const colors = TONE_MAP[tone];
  return (
    <span
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        flexShrink: 0,
      }}
      aria-hidden="true"
    >
      {live && (
        <span
          className="titanium-pulse-halo"
          style={{
            background: colors.halo,
          }}
        />
      )}
      <span
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          background: colors.dot,
          display: "block",
          position: "relative",
        }}
      />
    </span>
  );
};
