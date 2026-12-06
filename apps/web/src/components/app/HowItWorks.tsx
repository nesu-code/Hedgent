import { useState } from 'react';
import { Link } from 'react-router-dom';

const BANNER_KEY = 'hedgent.testnetBannerDismissed';

/** One-line, dismissible reminder that this is a practice network. */
export function TestnetBanner() {
  const [shown, setShown] = useState(() => {
    try { return localStorage.getItem(BANNER_KEY) !== '1'; } catch { return true; }
  });
  if (!shown) return null;
  const dismiss = () => {
    try { localStorage.setItem(BANNER_KEY, '1'); } catch { /* private mode: dismiss for this visit only */ }
    setShown(false);
  };
  return (
    <div className="gut">
      <div className="max testnet-bar" role="note">
        <span>Testnet: no real money. Test tokens only.</span>
        <span className="testnet-actions">
          <Link className="link" to="/docs">Docs</Link>
          <button type="button" className="testnet-x" aria-label="Dismiss testnet notice" onClick={dismiss}>×</button>
        </span>
      </div>
    </div>
  );
}
