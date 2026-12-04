import React, { useEffect, useRef, useState } from "react";

interface NumberTickerProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  signed?: boolean;
  grouping?: boolean;
  durationMs?: number;
  flashOnChange?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * 金融/KPI 数字平滑动效计数器：
 * - 初次挂载从轻微偏移或 0 平滑滚入，后续实时刷新从旧值缓动到新值
 * - 支持涨跌微闪提示（flashOnChange），并尊重 prefers-reduced-motion
 */
export const NumberTicker: React.FC<NumberTickerProps> = ({
  value,
  decimals = 2,
  prefix = "",
  suffix = "",
  signed = false,
  grouping = false,
  durationMs = 460,
  flashOnChange = false,
  className = "",
  style,
}) => {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = useState<number>(safeTarget);
  const [flashDir, setFlashDir] = useState<"up" | "down" | null>(null);
  const prevRef = useRef<number>(safeTarget);
  const mountedRef = useRef<boolean>(false);

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const from = mountedRef.current ? prevRef.current : safeTarget * 0.92;
    const to = safeTarget;
    const delta = to - prevRef.current;

    if (mountedRef.current && flashOnChange && Math.abs(delta) > 1e-6) {
      setFlashDir(delta > 0 ? "up" : "down");
      const flashTimer = window.setTimeout(() => setFlashDir(null), 680);
      if (reduced) {
        setDisplay(to);
        prevRef.current = to;
        return () => window.clearTimeout(flashTimer);
      }
      let rafId = 0;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        setDisplay(from + (to - from) * eased);
        if (t < 1) {
          rafId = window.requestAnimationFrame(step);
        } else {
          prevRef.current = to;
        }
      };
      rafId = window.requestAnimationFrame(step);
      return () => {
        window.clearTimeout(flashTimer);
        window.cancelAnimationFrame(rafId);
      };
    }

    mountedRef.current = true;
    if (reduced || Math.abs(to - from) < 1e-7) {
      setDisplay(to);
      prevRef.current = to;
      return;
    }

    let rafId = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + (to - from) * eased);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        prevRef.current = to;
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [safeTarget, durationMs, flashOnChange]);

  const absNum = Math.abs(display);
  const formatted = grouping
    ? absNum.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : absNum.toFixed(decimals);
  const sign = display < -1e-9 ? "-" : signed && display >= -1e-9 ? "+" : "";
  const flashClass =
    flashDir === "up"
      ? "ticker-flash-up"
      : flashDir === "down"
      ? "ticker-flash-down"
      : "";

  return (
    <span
      className={["num-tabular", flashClass, className].filter(Boolean).join(" ")}
      style={style}
    >
      {sign}
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
};
