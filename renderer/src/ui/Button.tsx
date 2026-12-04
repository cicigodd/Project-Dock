import React from "react";
import { LoadingOutlined } from "@ant-design/icons";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "soft" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: React.ReactNode;
  fullWidth?: boolean;
}

/**
 * 钛金规范按钮原语：统一主/次/危险态、loading 自锁、:disabled 与 :focus-visible 焦点环
 */
export const Button: React.FC<ButtonProps> = ({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  fullWidth = false,
  disabled,
  className = "",
  style,
  children,
  type = "button",
  ...rest
}) => {
  const variantClass =
    variant === "primary"
      ? "btn-ink"
      : variant === "danger"
        ? "btn-danger"
        : variant === "ghost"
          ? "btn-ghost"
          : "btn-soft";
  const sizeClass =
    size === "sm" ? "btn-size-sm" : size === "lg" ? "btn-size-lg" : "";

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={[variantClass, sizeClass, className].filter(Boolean).join(" ")}
      style={fullWidth ? { width: "100%", ...style } : style}
      {...rest}
    >
      {loading ? <LoadingOutlined spin /> : icon}
      {children}
    </button>
  );
};
