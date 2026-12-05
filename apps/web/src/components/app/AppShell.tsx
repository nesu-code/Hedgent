import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Market } from '../../lib/api';
import { Hint } from '../ui/Hint';
import GlossaryPanel, { openGlossary } from './Glossary';
import AppGuides from './AppGuides';
import { indexValue, marketTicker } from '../../lib/market';

const TAB_ICONS = {
  '/markets': <path d="M4 5h12M4 10h12M4 15h12" />,
  '/app': <path d="M3 14l4-5 3 3 5-7M12 5h3v3" />,
  '/console': <><rect x="3" y="4" width="14" height="12" rx="2.5" /><path d="M6.5 8l2 2-2 2M10.5 12h3" /></>,
};

const NAV = [
  { href: '/markets', label: 'Markets' },
  { href: '/app', label: 'Trade' },
  { href: '/console', label: 'Console' },
] as const;

/** One cell per listed market: ticker, index and its move from the 100 baseline. */
function Marquee({ markets }: { markets: Market[] | undefined }) {
  const items = (markets ?? []).filter((m) => indexValue(m) !== null);
  if (!items.length) return <div className="marquee" aria-hidden="true" />;
  const row = (dup: boolean) => items.map((m) => {
    const idx = indexValue(m) as number;
    const ch = idx - 100;
    return (
      <div className="mq" key={`${dup ? 'b' : 'a'}${m.address}`} aria-hidden={dup || undefined}>
        <span className="sym">{marketTicker(m)}</span>
        <span className="num">{idx.toFixed(2)}</span>
        <span className={`num ${ch < 0 ? 'down' : 'up'}`}>{ch >= 0 ? '+' : ''}{ch.toFixed(2)}%</span>
      </div>
    );
  });
  return (
    <div className="marquee" aria-label="Market indexes">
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

/** Sticky app header: market marquee, brand, nav, network pill and a right-hand slot (wallet). */
export default function AppShell({ active, markets, right }: { active: '/app' | '/console' | '/markets'; markets?: Market[]; right?: ReactNode }) {
  return (
    <>
      <AppGuides />
      <GlossaryPanel />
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
              <span className="pill net"><HederaMark /><Hint term="testnet">Hedera testnet</Hint></span>
              <button type="button" className="t-btn sm" onClick={openGlossary} aria-label="Open glossary">Glossary</button>
              {right}
            </div>
          </div>
        </div>
      </header>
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
