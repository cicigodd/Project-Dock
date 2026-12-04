import React from "react";

interface SkeletonBlockProps {
  width?: string | number;
  height?: string | number;
  radius?: number;
  style?: React.CSSProperties;
}

export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({
  width = "100%",
  height = 16,
  radius = 10,
  style,
}) => (
  <div
    className="titanium-shimmer"
    style={{
      width,
      height,
      borderRadius: radius,
      flexShrink: 0,
      ...style,
    }}
  />
);

/**
 * 首屏 Bento 双栏看板骨架屏（替代白屏居中 Spin，消除加载高度跳变）
 */
export const BentoDashboardSkeleton: React.FC = () => (
  <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
    <div className="bento-hero-grid">
      <div
        className="titanium-card-hero"
        style={{
          padding: "24px 26px",
          display: "flex",
          flexDirection: "column",
          gap: 18,
          minHeight: 280,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <SkeletonBlock width={140} height={14} radius={8} />
          <SkeletonBlock width={96} height={26} radius={999} />
        </div>
        <div>
          <SkeletonBlock width={120} height={14} radius={8} style={{ marginBottom: 10 }} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <SkeletonBlock width={148} height={34} radius={12} />
            <SkeletonBlock width={110} height={34} radius={12} />
          </div>
        </div>
        <SkeletonBlock width="100%" height={68} radius={16} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "auto" }}>
          <SkeletonBlock width={130} height={32} radius={12} />
          <div style={{ display: "flex", gap: 8 }}>
            <SkeletonBlock width={86} height={36} radius={16} />
            <SkeletonBlock width={98} height={36} radius={16} />
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="titanium-card" style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
          <SkeletonBlock width="58%" height={18} radius={8} />
          <SkeletonBlock width="84%" height={14} radius={8} />
          <SkeletonBlock width="100%" height={46} radius={14} />
        </div>
        <div className="titanium-card" style={{ padding: "16px 22px", display: "flex", flexDirection: "column", gap: 14, flex: 1 }}>
          {[0, 1, 2].map((i) => (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1 }}>
                <SkeletonBlock width={26} height={26} radius={999} />
                <SkeletonBlock width="55%" height={18} radius={8} />
              </div>
              <SkeletonBlock width={72} height={28} radius={12} />
            </div>
          ))}
        </div>
      </div>
    </div>

    <div className="titanium-card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
      <SkeletonBlock width="60%" height={34} radius={999} />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderTop: i > 0 ? "1px solid var(--border-divider)" : "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1 }}>
            <SkeletonBlock width={28} height={28} radius={999} />
            <SkeletonBlock width="42%" height={18} radius={8} />
          </div>
          <SkeletonBlock width={140} height={28} radius={12} />
        </div>
      ))}
    </div>
  </div>
);

/**
 * 持仓 / 通知设置等单列堆叠页面骨架屏
 */
export const CardsPageSkeleton: React.FC = () => (
  <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
    <div className="titanium-card-hero" style={{ padding: "24px 26px", display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <SkeletonBlock width={180} height={18} radius={8} />
        <SkeletonBlock width={96} height={28} radius={999} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 16 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <SkeletonBlock width={70} height={12} radius={6} />
            <SkeletonBlock width={110} height={28} radius={10} />
          </div>
        ))}
      </div>
    </div>
    <SkeletonBlock width={280} height={38} radius={999} />
    {[0, 1].map((i) => (
      <div key={i} className="titanium-card" style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
        <SkeletonBlock width="45%" height={20} radius={8} />
        <SkeletonBlock width="100%" height={54} radius={14} />
      </div>
    ))}
  </div>
);
