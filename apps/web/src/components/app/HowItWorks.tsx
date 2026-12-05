import { useState } from 'react';
import { Hint } from '../ui/Hint';
import { Link } from 'react-router-dom';

const BANNER_KEY = 'hedgent.testnetBannerDismissed';

/** Compact first-visit guide shown where an empty positions list used to be. */
export default function HowItWorks() {
  return (
    <div className="how">
      <div className="how-head">
        <b>How this works</b>
        <Link className="t-btn sm" to="/docs">Read the docs</Link>
      </div>
      <ol className="how-steps">
        <li>
          <b>Pick what worries you.</b> Choose <Hint term="long">Price rises</Hint> if a higher price hurts you,
          or <Hint term="short">Price falls</Hint> if a lower price hurts you.
        </li>
        <li>
          <b>Pay a small amount now.</b> Take a signed <Hint term="quote">price quote</Hint> with test USDC, or <Hint term="mintPair">mint a pair</Hint> for
          $1 and keep or sell one side.
        </li>
        <li>
          <b>Get paid if the price goes against you; collect after expiry.</b> Once the final <Hint term="price">price</Hint> is set, <Hint term="redeem">redeem</Hint> for USDC.
          You can never lose more than you paid.
        </li>
      </ol>
    </div>
  );
}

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
