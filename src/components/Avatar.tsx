import React, { useState } from 'react';
import { toImageSrc } from '../lib/media';

interface AvatarProps {
  photoData?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  photoData,
  name,
  size = 'md',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const src = toImageSrc(photoData);
  const initials = (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || '?';

  if (src && !imgFailed) {
    return (
      <img
        src={src}
        alt={name || 'User avatar'}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${SIZE_CLASSES[size]} rounded-full object-cover shrink-0 bg-[#FCE3D7] dark:bg-[#3A2117] border border-black/5 dark:border-white/10 ${className}`}
      />
    );
  }

  return (
    <div
      aria-label={name || 'User avatar'}
      className={`${SIZE_CLASSES[size]} rounded-full shrink-0 flex items-center justify-center font-display font-bold bg-[#FCE3D7] text-[#A83814] dark:bg-[#3A2117] dark:text-[#F4A184] border border-[#E55828]/15 ${className}`}
    >
      {initials}
    </div>
  );
};
