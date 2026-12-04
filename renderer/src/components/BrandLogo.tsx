import React from 'react';

export const BrandLogo: React.FC<{ size?: number }> = ({ size = 34 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 40 40"
    fill="none"
    aria-hidden="true"
    style={{ flexShrink: 0 }}
  >
    <rect width="40" height="40" rx="12" fill="url(#pd-bg)" />
    <rect x="8" y="9" width="24" height="5.5" rx="2.75" fill="#F8FAFC" fillOpacity="0.96" />
    <circle cx="11.5" cy="11.75" r="1.6" fill="#10B981" />
    <rect x="8" y="17.25" width="24" height="5.5" rx="2.75" fill="#F8FAFC" fillOpacity="0.92" />
    <circle cx="11.5" cy="20" r="1.6" fill="#3B82F6" />
    <rect x="8" y="25.5" width="24" height="5.5" rx="2.75" fill="#F8FAFC" fillOpacity="0.88" />
    <circle cx="11.5" cy="28.25" r="1.6" fill="#F59E0B" />
    <defs>
      <linearGradient id="pd-bg" x1="2" y1="2" x2="38" y2="38" gradientUnits="userSpaceOnUse">
        <stop stopColor="#0F172A" />
        <stop offset="1" stopColor="#1E3A8A" />
      </linearGradient>
    </defs>
  </svg>
);
