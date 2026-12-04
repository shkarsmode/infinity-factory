import type { JSX } from 'preact';

// Small line icons for the interface (drawn here, no icon font).

const P: Record<string, JSX.Element> = {
  research: (
    <>
      <path d="M9 3h6M10 3v5.5L5.2 17.4A2.4 2.4 0 0 0 7.3 21h9.4a2.4 2.4 0 0 0 2.1-3.6L14 8.5V3" />
      <path d="M7.5 14h9" />
    </>
  ),
  market: (
    <>
      <path d="M4 19V5M4 19h16" />
      <path d="M7 15l4-4 3 3 5-6" />
      <path d="M16 8h3v3" />
    </>
  ),
  contracts: (
    <>
      <path d="M7 3h7l4 4v14H7z" />
      <path d="M14 3v4h4M10 12h5M10 16h5" />
    </>
  ),
  stats: (
    <>
      <path d="M5 20V11M10 20V5M15 20v-7M20 20V9" />
    </>
  ),
  land: (
    <>
      <path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3z" />
      <path d="M9 4v13M15 7v13" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3L5.5 5.5" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 17h.01" />
    </>
  ),
  demolish: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  pause: (
    <>
      <path d="M9 5v14M15 5v14" />
    </>
  ),
  play: (
    <>
      <path d="M7 5l12 7-12 7z" />
    </>
  ),
  close: (
    <>
      <path d="M6 6l12 12M18 6L6 18" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="1.5" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </>
  ),
  power: (
    <>
      <path d="M13 2L5 13.5h6L10 22l9-12h-6z" />
    </>
  ),
  rotate: (
    <>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="1" />
      <path d="M16 8V4H4v12h4" />
    </>
  ),
  engine: (
    <>
      <path d="M12 12c-2-2.6-3.6-4-5.6-4a4 4 0 0 0 0 8c2 0 3.6-1.4 5.6-4zm0 0c2 2.6 3.6 4 5.6 4a4 4 0 0 0 0-8c-2 0-3.6 1.4-5.6 4z" />
    </>
  ),
  save: (
    <>
      <path d="M5 4h11l3 3v13H5z" />
      <path d="M8 4v5h7V4M8 20v-6h8v6" />
    </>
  ),
  bot: (
    <>
      <rect x="5" y="8" width="14" height="11" rx="2.5" />
      <path d="M12 8V4.5M9.5 13h.01M14.5 13h.01M9.5 16.2h5M3 12.5v3M21 12.5v3" />
      <circle cx="12" cy="3.6" r="1.1" />
    </>
  ),
};

export function Glyph({ name, size }: { name: string; size?: number }) {
  return (
    <svg class="g" viewBox="0 0 24 24" style={size ? { width: size, height: size } : undefined}>
      {P[name]}
    </svg>
  );
}

export function InfinityMark({ class: cls = 'inf' }: { class?: string }) {
  return (
    <svg class={cls} viewBox="0 0 100 50" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round">
      <path d="M50 25c-9-12-16-18-26-18a18 18 0 0 0 0 36c10 0 17-6 26-18zm0 0c9 12 16 18 26 18a18 18 0 0 0 0-36c-10 0-17 6-26 18z" />
    </svg>
  );
}
