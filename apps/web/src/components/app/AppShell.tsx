import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Market } from '../../lib/api';
import AppGuides from './AppGuides';
import { indexValue, marketTicker } from '../../lib/market';
import { retryLive, useDemoMode, useSnapshotAt } from '../../lib/demo';
import { fmtCurrent, priceMove } from '../../lib/price';

const TAB_ICONS = {
  '/try': <path d="M6 4l10 6-10 6z" />,
  '/docs': <path d="M5 3h7l3 3v11H5zM8 9h4M8 12h4" />,
  '/markets': <path d="M4 5h12M4 10h12M4 15h12" />,
  '/app': <path d="M3 14l4-5 3 3 5-7M12 5h3v3" />,
  '/console': <><rect x="3" y="4" width="14" height="12" rx="2.5" /><path d="M6.5 8l2 2-2 2M10.5 12h3" /></>,
};

const NAV = [
  { href: '/try', label: 'Try it' },
  { href: '/markets', label: 'Markets' },
  { href: '/app', label: 'Trade' },
  { href: '/console', label: 'Console' },
  { href: '/docs', label: 'Docs' },
] as const;

/** One cell per listed market: ticker, price (index when a market has none) and its move since open. */
function Marquee({ markets }: { markets: Market[] | undefined }) {
  // One cell per asset, open markets first: settled markets would show stale prices for the same ticker.
  const seen = new Set<string>();
  const items = [...(markets ?? [])]
    .filter((m) => indexValue(m) !== null)
    .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.expiry - a.expiry)
    .filter((m) => (seen.has(marketTicker(m)) ? false : (seen.add(marketTicker(m)), true)));
  if (!items.length) return <div className="marquee" aria-hidden="true" />;
  const row = (dup: boolean) => items.map((m) => {
    const ch = priceMove(m) ?? 0;
    return (
      <div className="mq" key={`${dup ? 'b' : 'a'}${m.address}`} aria-hidden={dup || undefined}>
        <span className="sym">{marketTicker(m)}</span>
        <span className="num">{fmtCurrent(m)}</span>
        <span className={`num ${ch < 0 ? 'down' : 'up'}`}>{ch >= 0 ? '+' : ''}{ch.toFixed(2)}%</span>
      </div>
    );
  });
  return (
    <div className="marquee" aria-label="Market prices">
      <div className="marquee-track">{row(false)}{row(true)}</div>
    </div>
  );
}

/** Close a dropdown on outside click and Escape. */
export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open, close]);
  return ref;
}

/** Simplified Hedera mark (the ℏ glyph: an H with two crossbars); swap in the official asset if brand-exact art is needed. */
function HederaMark() {
  return (
    <svg className="hedera-mark" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
      <path d="M7 4v16M17 4v16M7 9.5h10M7 14.5h10" />
    </svg>
  );
}

/** Calm one-line notice while the pages show the recorded snapshot instead of the live server. */
function DemoBanner() {
  const demo = useDemoMode();
  const at = useSnapshotAt();
  const [busy, setBusy] = useState(false);
  if (!demo) return null;
  const date = at ? new Date(at * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'earlier';
  return (
    <div className="demo-banner" role="status">
      <div className="gut"><div className="max demo-banner-in">
        <span>Showing a recorded snapshot from {date}. The live server is offline. Everything here is real data from Hedera testnet; buying needs the live server.</span>
        <a href="https://github.com/nesu-code/Hedgent#readme" target="_blank" rel="noreferrer">How to run it</a>
        <button type="button" disabled={busy} onClick={() => { setBusy(true); void retryLive().finally(() => setBusy(false)); }}>{busy ? 'Checking…' : 'Try again'}</button>
      </div></div>
    </div>
  );
}

/** Sticky app header: market marquee, brand, nav, network pill and a right-hand slot (wallet). */
export default function AppShell({ active, markets, right }: { active: '/try' | '/app' | '/console' | '/markets' | '/docs'; markets?: Market[]; right?: ReactNode }) {
  return (
    <>
      <AppGuides />
      <header className="top">
        <Marquee markets={markets} />
        <div className="gut">
          <div className="top-in max">
            <Link to="/" className="brand" aria-label="Hedgent home">hedgent<i>.</i><span className="brand-tag">testnet</span></Link>
            <nav className="t-nav" aria-label="App">
              {NAV.map((n) => <Link key={n.href} to={n.href} aria-current={active === n.href ? 'page' : undefined}>{n.label}</Link>)}
              <a href="https://github.com/nesu-code/Hedgent/blob/main/docs/API.md" target="_blank" rel="noreferrer">API</a>
            </nav>
            <div className="top-right">
              <span className="pill net"><HederaMark />Hedera testnet</span>
              {right}
            </div>
          </div>
        </div>
      </header>
      <DemoBanner />
      <nav className="tabbar" aria-label="App">
        {NAV.map((n) => (
          <Link key={n.href} to={n.href} aria-current={active === n.href ? 'page' : undefined}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TAB_ICONS[n.href]}</svg>
            <span>{n.label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
