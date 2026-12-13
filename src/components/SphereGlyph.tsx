import type { Sphere } from '../types';

/**
 * Our own simple line glyphs for the nine Spheres (not the book symbols).
 * 24x24, drawn with currentColor so they inherit gold, violet or ink.
 */
const PATHS: Record<Sphere, JSX.Element> = {
  Correspondence: (
    <>
      <circle cx="8.6" cy="12" r="6.3" />
      <circle cx="15.4" cy="12" r="6.3" />
    </>
  ),
  // a die: chance and fate
  Entropy: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <circle cx="8.5" cy="8.5" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="15.5" cy="15.5" r="1" fill="currentColor" />
    </>
  ),
  Forces: <path d="M13.5 2.5 5.5 13h6l-1.5 8.5 8-11h-6z" />,
  Life: (
    <>
      <path d="M3.77 20.19C3.77 9.66 10.79 3.23 20.73 3.81 21.32 13.75 14.88 20.19 3.77 20.19z" />
      <path d="M3.77 20.19l10.53-10.53" />
    </>
  ),
  // a cut gem: matter shaped and transmuted
  Matter: (
    <>
      <path d="M7 4.5h10l4 5-9 10.5L3 9.5z" />
      <path d="M3 9.5h18M9.5 4.5 8 9.5l4 10.5 4-10.5-1.5-5" />
    </>
  ),
  // a spiral: thought turning inward
  Mind: <path d="M12.9 12.05c1.15 0 1.86 -0.86 1.72 -1.86 -0.29 -1.59 -2.16 -2.3 -3.59 -1.59 -2.01 1.01 -2.3 3.74 -1.01 5.46 1.72 2.3 5.31 2.44 7.34 0.44 2.59 -2.59 2.3 -7.04 -0.44 -9.49 -3.31 -2.88 -8.62 -2.59 -11.5 0.71 -3.31 3.74 -2.88 9.77 1.01 12.94 4.16 3.59 10.92 3.01 14.37 -1.44" />,
  // a five-pointed star: Quintessence, the fifth element
  Prime: <path d="M12 3.2l2.6 6 6.4.6-4.9 4.2 1.5 6.3L12 17l-5.6 3.3 1.5-6.3L3 9.8l6.4-.6z" />,
  // a little ghost
  Spirit: (
    <>
      <path d="M5.5 20.5V10a6.5 6.5 0 0 1 13 0v10.5l-2.2-1.6-2.1 1.6-2.2-1.6-2.2 1.6-2.1-1.6z" />
      <circle cx="9.6" cy="10.2" r="1" fill="currentColor" />
      <circle cx="14.4" cy="10.2" r="1" fill="currentColor" />
    </>
  ),
  Time: <path d="M6 3h12M6 21h12M7 3c0 6 10 12 10 18M17 3c0 6-10 12-10 18" />,
};

/**
 * Optical centring: each glyph sits halfway between the middle of its outline and the
 * middle of its ink (measured), so a top-heavy gem or a star doesn't look as if it drifts.
 */
const NUDGE: Partial<Record<Sphere, string>> = {
  Forces: '0.25 0',
  Life: '0 -0.2',
  Matter: '0 0.5',
  Mind: '0.1 -0.1',
  Prime: '0 -0.2',
  Spirit: '0 -0.25',
};

export function SphereGlyph({ sphere, size = 20 }: { sphere: Sphere; size?: number }) {
  return (
    <svg
      className="sphere-glyph"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {NUDGE[sphere] ? <g transform={`translate(${NUDGE[sphere]})`}>{PATHS[sphere]}</g> : PATHS[sphere]}
    </svg>
  );
}
