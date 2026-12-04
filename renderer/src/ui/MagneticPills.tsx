import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export interface MagneticOption<T extends string = string> {
  key: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
}

interface MagneticPillsProps<T extends string = string> {
  options: MagneticOption<T>[];
  value: T;
  onChange: (key: T) => void;
  variant?: "dark-pill" | "white-pill";
  size?: "sm" | "md" | "lg";
  fullWidth?: boolean;
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
}

interface PillRect {
  left: number;
  right: number;
  top: number;
  height: number;
  ready: boolean;
}

export function MagneticPills<T extends string = string>({
  options,
  value,
  onChange,
  variant = "dark-pill",
  size = "md",
  fullWidth = false,
  ariaLabel = "切换视图",
  className = "",
  style,
}: MagneticPillsProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const animTimerRef = useRef<number | null>(null);

  const [rect, setRect] = useState<PillRect>({
    left: 0,
    right: 0,
    top: 4,
    height: 34,
    ready: false,
  });
  const [direction, setDirection] = useState<"left" | "right" | "none">("none");
  const [animating, setAnimating] = useState<boolean>(false);
  const [pulseKey, setPulseKey] = useState<number>(0);

  const measure = useCallback(() => {
    const track = trackRef.current;
    const activeBtn = btnRefs.current[value];
    if (!track || !activeBtn) return;

    const totalW =
      track.scrollWidth > track.clientWidth + 1
        ? track.scrollWidth
        : track.clientWidth;
    const left = activeBtn.offsetLeft;
    const right = Math.max(
      0,
      totalW - (activeBtn.offsetLeft + activeBtn.offsetWidth)
    );

    setRect({
      left,
      right,
      top: activeBtn.offsetTop,
      height: activeBtn.offsetHeight,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [value, options, measure]);

  useEffect(() => {
    measure();
    const onResize = () => measure();
    window.addEventListener("resize", onResize);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && trackRef.current) {
      ro = new ResizeObserver(() => measure());
      ro.observe(trackRef.current);
      const activeBtn = btnRefs.current[value];
      if (activeBtn) ro.observe(activeBtn);
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => measure()).catch(() => {});
    }

    return () => {
      window.removeEventListener("resize", onResize);
      if (ro) ro.disconnect();
      if (animTimerRef.current) {
        window.clearTimeout(animTimerRef.current);
      }
    };
  }, [measure, options.length, value]);

  const selectKey = (targetKey: T) => {
    if (targetKey === value) return;
    const curIdx = options.findIndex((o) => o.key === value);
    const nextIdx = options.findIndex((o) => o.key === targetKey);

    setDirection(nextIdx >= curIdx ? "right" : "left");
    setAnimating(true);
    setPulseKey((k) => k + 1);

    if (animTimerRef.current) {
      window.clearTimeout(animTimerRef.current);
    }
    animTimerRef.current = window.setTimeout(() => {
      setAnimating(false);
      setDirection("none");
    }, 480);

    onChange(targetKey);

    const track = trackRef.current;
    const btn = btnRefs.current[targetKey];
    if (track && btn && track.scrollWidth > track.clientWidth + 2) {
      const targetLeft =
        btn.offsetLeft - (track.clientWidth - btn.offsetWidth) / 2;
      track.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: "smooth",
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (!options.length) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % options.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + options.length) % options.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = options.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = options[nextIdx];
      selectKey(target.key);
      btnRefs.current[target.key]?.focus();
    }
  };

  const isDarkPill = variant === "dark-pill";
  const padMap = {
    sm: "6px 13px",
    md: "8px 18px",
    lg: "10px 20px",
  };
  const fontMap = {
    sm: 12,
    md: 13,
    lg: 13,
  };

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`magnetic-track ${
        fullWidth ? "magnetic-track-full" : ""
      } ${className}`}
      style={style}
    >
      <div
        className={[
          "magnetic-glider",
          isDarkPill ? "magnetic-glider-dark" : "magnetic-glider-white",
          animating && direction === "right" ? "dir-right" : "",
          animating && direction === "left" ? "dir-left" : "",
        ].join(" ")}
        aria-hidden="true"
        style={{
          left: rect.left,
          right: rect.right,
          top: rect.top,
          height: rect.height,
          opacity: rect.ready ? 1 : 0,
        }}
      >
        <div
          key={pulseKey}
          className={`magnetic-glider-inner ${
            animating && pulseKey > 0 ? "magnetic-squish-anim" : ""
          }`}
        />
      </div>

      {options.map((item, idx) => {
        const active = item.key === value;
        const activeColor = isDarkPill
          ? "var(--glider-dark-fg)"
          : "var(--glider-white-fg)";
        const idleColor = "var(--text-secondary)";

        return (
          <button
            key={item.key}
            ref={(el) => {
              btnRefs.current[item.key] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            onClick={() => selectKey(item.key)}
            className={`magnetic-btn ${active ? "active" : ""}`}
            style={{
              padding: padMap[size],
              minHeight: size === "sm" ? 32 : 36,
              fontSize: fontMap[size],
              color: active ? activeColor : idleColor,
              flex: fullWidth ? "1 1 0%" : undefined,
              minWidth: 0,
            }}
          >
            {item.icon && <span className="magnetic-btn-icon">{item.icon}</span>}
            <span>{item.label}</span>
            {item.badge !== undefined && item.badge !== null && (
              <span
                style={{
                  background: active
                    ? "rgba(148, 163, 184, 0.25)"
                    : "rgba(148, 163, 184, 0.2)",
                  color: active ? activeColor : "var(--text-primary)",
                  padding: "1px 7px",
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
