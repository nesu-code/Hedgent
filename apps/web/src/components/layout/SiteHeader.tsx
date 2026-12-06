import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PRODUCT_NAME } from '@hedgent/shared';

export default function SiteHeader() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="lp-header">
      <Link className="lp-logo" to="/" aria-label={`${PRODUCT_NAME} home`}>{PRODUCT_NAME}</Link>
      <button className="lp-menu-btn" type="button" aria-expanded={open} aria-controls="lp-nav" onClick={() => setOpen((v) => !v)}>
        {open ? 'Close' : 'Menu'}
      </button>
      <nav id="lp-nav" className={`lp-nav${open ? ' is-open' : ''}`} aria-label="Primary" onClick={() => setOpen(false)}>
        <Link to="/markets">Markets</Link>
        <Link to="/console">Console</Link>
        <Link to="/docs">Docs</Link>
        <a href="/v1/markets" target="_blank" rel="noopener noreferrer">API<span className="sr-only"> (opens in a new tab)</span></a>
        <Link className="lp-btn lp-btn--ghost lp-nav-cta" to="/app">Open app</Link>
      </nav>
    </header>
  );
}
