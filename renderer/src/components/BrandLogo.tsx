import React, { useId } from 'react';

export const BrandLogo: React.FC<{ size?: number }> = ({ size = 32 }) => {
  const uid = useId();
  const bgId = `pd-bg-${uid}`;
  const rimId = `pd-rim-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="40" height="40" rx="11" fill={`url(#${bgId})`} />
      <rect x="0.75" y="0.75" width="38.5" height="38.5" rx="10.25" stroke={`url(#${rimId})`} strokeWidth="1.5" />
      {/* Modular project tiles resting cleanly over the dock bar */}
      <rect x="9" y="9" width="10" height="14" rx="3" fill="#FFFFFF" />
      <rect x="21" y="9" width="10" height="6" rx="2.5" fill="#FFFFFF" fillOpacity="0.92" />
      <rect x="21" y="17" width="10" height="6" rx="2.5" fill="#FFFFFF" fillOpacity="0.46" />
      <rect x="9" y="26.5" width="22" height="4.5" rx="2.25" fill="#FFFFFF" />
      <defs>
        <linearGradient id={bgId} x1="20" y1="0" x2="20" y2="40" gradientUnits="userSpaceOnUse">
          <stop stopColor="#23252C" />
          <stop offset="1" stopColor="#09090B" />
        </linearGradient>
        <linearGradient id={rimId} x1="20" y1="0" x2="20" y2="40" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0.04" />
        </linearGradient>
      </defs>
    </svg>
  );
};
