import React from 'react';

// Keep the original artwork intact. Add the supplied logo as src/assets/athayasai-logo.png.
const artwork = import.meta.glob('../assets/athayasai-logo.{png,jpg,jpeg,webp}', { eager: true, query: '?url', import: 'default' });
const logoUrl = Object.values(artwork)[0] as string | undefined;

export function BrandLogo({ className = '' }: { className?: string }) {
  return logoUrl ? (
    <img className={`brand-logo ${className}`} src={logoUrl} alt="อัธยาศัย ATHAYASAI BAR & CHILL" />
  ) : (
    <div className={`brand-wordmark ${className}`} aria-label="อัธยาศัย ATHAYASAI BAR & CHILL">
      <strong>อัธยาศัย</strong><span>ATHAYASAI</span><small>BAR & CHILL</small>
    </div>
  );
}
