import type { IconName } from './tryData';

const PATHS: Record<IconName, string> = {
  rupiah: 'M6 17V4h5a3 3 0 0 1 0 6H6m5 0 4 7M4 13h8',
  btc: 'M8 4v12M8 4h4a2.5 2.5 0 0 1 0 5H8m0 0h5a2.5 2.5 0 0 1 0 5H8M10 2v2m0 12v2',
  gpu: 'M3 6h14v8H3zM7 10h2m2 0h2M6 17v-3m4 3v-3m4 3v-3',
  usdc: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm0 3v8m2-6c0-1-1-1.5-2-1.5S8 7.5 8 8.5s1 1.5 2 1.5 2 .5 2 1.5-1 1.5-2 1.5-2-.5-2-1.5',
  odds: 'M3 15l4-5 3 3 6-8M12 5h4v4',
  hbar: 'M6 3v14M14 3v14M6 8h8M6 12h8',
  check: 'M4 10l4 4 8-9',
  wallet: 'M3 6h13a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 0 11-3v3m1 4.5h.01',
  drop: 'M10 3s5 5 5 9a5 5 0 0 1-10 0c0-4 5-9 5-9z',
  network: 'M4 10h12M10 4v12M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14z',
  play: 'M6 4l10 6-10 6z',
  edit: 'M4 16l1-4 8-8 3 3-8 8zM11 6l3 3',
  bolt: 'M11 2L4 11h5l-1 7 7-9h-5z',
  lock: 'M5 9h10v8H5zM7 9V6a3 3 0 0 1 6 0v3',
};

export default function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ty-ico">
      <path d={PATHS[name]} />
    </svg>
  );
}
