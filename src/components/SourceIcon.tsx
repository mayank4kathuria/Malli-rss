import { useEffect, useState } from 'react';
import { initialsOf } from '../utils';

interface Props {
  name: string;
  iconUrl?: string | null;
  color?: string;
  size?: number;
}

/** Source avatar: favicon when available, otherwise a colored monogram. */
export function SourceIcon({ name, iconUrl, color = '#6d7cff', size = 28 }: Props) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [iconUrl]);
  const showImage = Boolean(iconUrl) && !failed;
  return (
    <span
      className="source-icon"
      style={{
        width: size,
        height: size,
        background: showImage ? 'var(--surface-3)' : color,
        fontSize: Math.max(10, Math.round(size * 0.38)),
        borderRadius: Math.round(size * 0.3),
      }}
      aria-hidden="true"
    >
      {showImage ? (
        <img src={iconUrl ?? ''} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
}
