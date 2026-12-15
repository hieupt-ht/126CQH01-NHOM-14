const paths = {
  mail: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z', 'm3 6 9 7 9-7'],
  lock: ['M6 10h12v11H6z', 'M8 10V6a4 4 0 0 1 8 0v4', 'M12 14v3'],
  eye: ['M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
  'eye-off': ['m3 3 18 18', 'M10.5 6.1 12 6c6.5 0 10 6 10 6s-1.1 1.9-3.2 3.5', 'M6.1 7C3.4 9.1 2 12 2 12s3.5 6 10 6a13 13 0 0 0 3-.4'],
  home: ['m3 10 9-7 9 7', 'M5 9v12h5v-7h4v7h5V9'],
  lightbulb: ['M9 18h6', 'M10 22h4', 'M9 15c0-1-1-2-2-3a6 6 0 1 1 10 0c-1 1-2 2-2 3'],
  sparkles: ['m12 3-2 6-6 2 6 2 2 6 2-6 6-2-6-2-2-6Z', 'm20 2 .6 2.4L23 5l-2.4.6L20 8l-.6-2.4L17 5l2.4-.6L20 2Z'],
  image: ['M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z', 'm3 17 6-6 4 4 3-3 5 5', 'M7 7h.01'],
  'image-plus': ['M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8', 'M18 2v7m-3.5-3.5h7', 'm3 17 5-5 4 4 3-3 5 5', 'M7.5 8.5h.01'],
  'images-stack': ['M9 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M3 9v10a2 2 0 0 0 2 2h10', 'm7 14 4-4 3 3 2-2 5 4', 'M11 7h.01'],
  history: ['M3 11a9 9 0 1 1 2.7 7', 'M3 4v7h7', 'M12 7v5l3 2'],
  heart: ['M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z'],
  settings: ['M9 3h6l1 3 3 1 2 5-2 3-1 4-4 2-3-2-4-1-2-4 2-3 1-4 1-4Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
  search: ['M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Z', 'm16 16 5 5'],
  arrow: ['M4 12h16', 'm14 6 6 6-6 6'],
  chevron: ['m7 10 5 5 5-5'],
  sidebar: ['M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z', 'M9 4v16'],
  close: ['m6 6 12 12', 'M6 18 18 6'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  shield: ['m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z', 'm8 12 3 3 5-6'],
  bolt: ['m13 2-9 12h7l-1 8 10-13h-7l1-7Z'],
  paperclip: ['m20 11-8.5 8.5a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8.5-8.5'],
  palette: ['M12 3a9 9 0 1 0 0 18h1a1.8 1.8 0 0 0 1.3-3.1 1.7 1.7 0 0 1 1.2-2.9H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9Z', 'M7.5 12h.01', 'M9.5 7.5h.01', 'M14 7h.01', 'M17 10h.01'],
  frame: ['M6 2v20', 'M18 2v20', 'M2 6h20', 'M2 18h20'],
  'arrow-up': ['M12 20V4', 'm5 11 7-7 7 7'],
  grid: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M3 14h7v7H3z', 'M14 14h7v7h-7z'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 11v5', 'M12 7h.01'],
  check: ['m5 12 4 4L19 6'],
  copy: ['M9 8h11v13H9z', 'M15 8V3H4v13h5'],
  wand: ['m3 20 14-14 3 3L6 23', 'm14 9 3 3', 'M5 3v4', 'M3 5h4', 'M19 2v4', 'M17 4h4'],
  book: ['M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3z', 'M12 6v15'],
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z', 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5'],
  moon: ['M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z'],
  download: ['M12 3v12', 'm7 10 5 5 5-5', 'M4 16v4h16v-4'],
  pin: ['m16 3 5 5-3 1-3 5v4l-3 1-7-7 1-3h4l5-3 1-3Z', 'm9 15-6 6'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'm6 7 1 13h10l1-13', 'M10 11v5m4-5v5'],
  globe: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M3 12h18', 'M12 3c4 4 4 14 0 18-4-4-4-14 0-18Z'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
} as const;

export type IconName = keyof typeof paths;
export default function Icon({ name, size = 20, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {paths[name].map((path, i) => <path key={i} d={path} />)}
  </svg>;
}
