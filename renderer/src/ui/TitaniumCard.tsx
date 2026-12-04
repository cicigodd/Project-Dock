import React, { useRef } from "react";

interface TitaniumCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "hero";
  spotlight?: boolean;
  interactive?: boolean;
  staggerIndex?: number;
  children: React.ReactNode;
}

/**
 * 钛金极昼微立体卡片原语：
 * - 支持 desktop 光标微光跟随（基于 CSS 变量 + rAF，零 React 重渲染）
 * - 支持 stagger 错落浮现入场（封顶 8 项延迟）
 * - spotlight 层使用独立 inset 裁剪容器，不裁切外部弹层/下拉
 */
export const TitaniumCard: React.FC<TitaniumCardProps> = ({
  variant = "default",
  spotlight = variant === "hero",
  interactive = false,
  staggerIndex,
  className = "",
  style,
  onMouseMove,
  children,
  ...rest
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    onMouseMove?.(e);
    if (!spotlight || !cardRef.current) return;
    if (typeof window !== "undefined" && !window.matchMedia("(hover: hover)").matches) {
      return;
    }
    const clientX = e.clientX;
    const clientY = e.clientY;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      el.style.setProperty("--spot-x", `${clientX - rect.left}px`);
      el.style.setProperty("--spot-y", `${clientY - rect.top}px`);
    });
  };

  const baseClass = variant === "hero" ? "titanium-card-hero" : "titanium-card";
  const staggerClass = staggerIndex !== undefined ? "titanium-stagger" : "";
  const interClass = interactive ? "titanium-interactive" : "";
  const spotClass = spotlight ? "titanium-spotlight-host" : "";
  const mergedStyle: React.CSSProperties =
    staggerIndex !== undefined
      ? ({
          ...style,
          "--stagger-delay": `${Math.min(staggerIndex, 8) * 38}ms`,
        } as React.CSSProperties)
      : { ...style };

  return (
    <div
      ref={cardRef}
      className={[baseClass, staggerClass, interClass, spotClass, className]
        .filter(Boolean)
        .join(" ")}
      style={mergedStyle}
      onMouseMove={handleMouseMove}
      {...rest}
    >
      {spotlight && (
        <div className="titanium-spotlight-layer" aria-hidden="true" />
      )}
      {children}
    </div>
  );
};
