import React from 'react';

interface YesayaLogoProps {
  size?: number;
  className?: string;
}

export const YesayaWordmark: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`yesaya-small-caps ${className}`.trim()}>yesaya</span>
);

export function renderWithYesayaSmallCaps(text: string): React.ReactNode {
  const parts = text.split(/\b(yesaya)\b/gi);
  return parts.map((part, idx) =>
    part.toLowerCase() === 'yesaya' ? (
      <YesayaWordmark key={idx} />
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

export const YesayaLogo: React.FC<YesayaLogoProps> = ({ size = 40, className = '' }) => {
  const idSuffix = React.useId().replace(/:/g, '');
  const frameGradId = `yesayaFrameGrad-${idSuffix}`;
  const smileGradId = `yesayaSmileGrad-${idSuffix}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="yesaya logo"
    >
      <defs>
        <linearGradient id={frameGradId} x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF5C28" />
          <stop offset="100%" stopColor="#FFB800" />
        </linearGradient>
        <linearGradient id={smileGradId} x1="18" y1="36" x2="46" y2="45" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF5C28" />
          <stop offset="100%" stopColor="#FFB800" />
        </linearGradient>
      </defs>
      {/* Rounded-square gradient frame */}
      <rect x="2" y="2" width="60" height="60" rx="18" fill={`url(#${frameGradId})`} />
      {/* Warm cream interior (#FCF4E9) */}
      <rect x="6.5" y="6.5" width="51" height="51" rx="14" fill="#FCF4E9" />
      {/* Left eye (#FF5C28) */}
      <circle cx="23.5" cy="25.5" r="4" fill="#FF5C28" />
      {/* Right eye (#141414) */}
      <circle cx="40.5" cy="25.5" r="4" fill="#141414" />
      {/* Minimalist smile arc (#FF5C28 -> #FFB800) */}
      <path
        d="M20 37.5C23.2 43.2 27.6 46 32 46C36.4 46 40.8 43.2 44 37.5"
        stroke={`url(#${smileGradId})`}
        strokeWidth="4.5"
        strokeLinecap="round"
      />
    </svg>
  );
};
