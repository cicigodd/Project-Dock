import React, { useMemo } from "react";
import { AnimatedStrokePath } from "./AnimatedSvgPath";

interface SparklineProps {
  data?: number[] | null;
  width?: number;
  height?: number;
  positive?: boolean;
  showArea?: boolean;
  animate?: boolean;
  strokeWidth?: number;
  gradId?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * 真实时间序列微缩折线/面积图组件（基于实际收盘序列自动归一化缩放）
 */
export const Sparkline: React.FC<SparklineProps> = ({
  data,
  width = 84,
  height = 24,
  positive = true,
  showArea = false,
  animate = false,
  strokeWidth = 2,
  gradId,
  className = "",
  style,
}) => {
  const { linePath, areaPath, lastX, lastY } = useMemo(() => {
    const pts = (data || []).filter((v) => typeof v === "number" && Number.isFinite(v));
    if (pts.length < 2) {
      const mid = (height / 2).toFixed(1);
      const lp = `M0,${mid} L${width},${mid}`;
      return {
        linePath: lp,
        areaPath: `${lp} L${width},${height} L0,${height} Z`,
        lastX: width,
        lastY: Number(mid),
      };
    }
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = Math.max(1e-6, max - min);
    const padY = Math.max(2, height * 0.1);
    const usableH = Math.max(4, height - padY * 2);

    const coords = pts.map((v, i) => {
      const x = (i / (pts.length - 1)) * width;
      const y = padY + (1 - (v - min) / span) * usableH;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
    });

    const dParts = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`);
    const lp = dParts.join(" ");
    const [lx, ly] = coords[coords.length - 1];
    return {
      linePath: lp,
      areaPath: `${lp} L${width},${height} L0,${height} Z`,
      lastX: lx,
      lastY: ly,
    };
  }, [data, width, height]);

  const stroke = positive ? "var(--tone-up)" : "var(--tone-down)";
  const fillId = gradId || (positive ? "titaniumGradUp" : "titaniumGradDown");

  return (
    <svg
      className={["titanium-sparkline", className].filter(Boolean).join(" ")}
      width={showArea ? undefined : width}
      height={showArea ? undefined : height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ overflow: "visible", flexShrink: 0, ...style }}
    >
      {showArea && (
        <path d={areaPath} fill={`url(#${fillId})`} className="svg-area-reveal" />
      )}
      {animate ? (
        <AnimatedStrokePath
          d={linePath}
          stroke={stroke}
          strokeWidth={strokeWidth}
          durationMs={showArea ? 720 : 520}
        />
      ) : (
        <path
          d={linePath}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {showArea && (
        <circle cx={lastX} cy={lastY} r={3} fill={stroke} opacity={0.9} />
      )}
    </svg>
  );
};
