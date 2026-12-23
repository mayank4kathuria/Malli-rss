import { useId } from 'react';

export function BrandMark({ size = 36 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" className="brand-mark">
      <defs>
        <linearGradient id={`bg-${id}`} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8290ff" />
          <stop offset="1" stopColor="#5a66f0" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill={`url(#bg-${id})`} />
      <circle cx="13" cy="27" r="2.6" fill="white" />
      <path d="M12 20.5a7.5 7.5 0 0 1 7.5 7.5" stroke="white" strokeWidth="3" strokeLinecap="round" />
      <path d="M12 14a14 14 0 0 1 14 14" stroke="white" strokeWidth="3" strokeLinecap="round" opacity="0.94" />
      <path d="M12 8.5a19.5 19.5 0 0 1 19.5 19.5" stroke="white" strokeWidth="2.6" strokeLinecap="round" opacity="0.5" />
    </svg>
  );
}
