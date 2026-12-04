import React, { useLayoutEffect, useRef } from "react";

interface AnimatedStrokePathProps {
  d: string;
  stroke: string;
  strokeWidth?: number;
  durationMs?: number;
}

/**
 * 实线 SVG 路径从左至右渐绘动效组件（利用 path.getTotalLength() 自动测量弧长）
 */
export const AnimatedStrokePath: React.FC<AnimatedStrokePathProps> = ({
  d,
  stroke,
  strokeWidth = 2.2,
  durationMs = 700,
}) => {
  const ref = useRef<SVGPathElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !d) return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      el.style.strokeDasharray = "none";
      el.style.strokeDashoffset = "0";
      return;
    }
    try {
      const len = Math.max(1, el.getTotalLength());
      el.style.transition = "none";
      el.style.strokeDasharray = `${len}`;
      el.style.strokeDashoffset = `${len}`;
      el.getBoundingClientRect();
      el.style.transition = `stroke-dashoffset ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
      el.style.strokeDashoffset = "0";
    } catch {
      // ignore invalid SVG state
    }
  }, [d, durationMs]);

  return (
    <path
      ref={ref}
      d={d}
      fill="none"
      stroke={stroke}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
};
