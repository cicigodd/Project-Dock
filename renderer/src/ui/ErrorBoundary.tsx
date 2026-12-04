import React from "react";
import { TitaniumCard } from "./TitaniumCard";
import { Button } from "./Button";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * 全局钛金容错边界：出现未捕获异常时避免白屏崩溃，提供可一键恢复卡片
 */
export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : "页面渲染出现意外异常",
    };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div
        style={{
          minHeight: "60vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
        }}
      >
        <TitaniumCard
          variant="hero"
          style={{ maxWidth: 420, width: "100%", padding: "28px 24px", textAlign: "center" }}
        >
          <div style={{ fontSize: 18, fontWeight: 800, color: "var(--text-primary)" }}>
            页面遇到了一点小问题
          </div>
          <div
            style={{
              fontSize: 12,
              color: "var(--text-secondary)",
              marginTop: 8,
              wordBreak: "break-word",
            }}
          >
            {this.state.message}
          </div>
          <div style={{ marginTop: 18, display: "flex", justifyContent: "center", gap: 10 }}>
            <Button
              variant="soft"
              onClick={() => this.setState({ hasError: false, message: "" })}
            >
              重试当前视图
            </Button>
            <Button variant="primary" onClick={() => window.location.reload()}>
              刷新页面
            </Button>
          </div>
        </TitaniumCard>
      </div>
    );
  }
}
