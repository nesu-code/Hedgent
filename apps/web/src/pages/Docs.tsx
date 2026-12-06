import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import AppShell from '../components/app/AppShell';
import { GLOSSARY, GLOSSARY_ORDER } from '../lib/glossary';
import './dashboard.css';
import './trade.css';

const API_DOCS = 'https://github.com/nesu-code/Hedgent/blob/main/docs/API.md';

/** Plain-English docs: how a market works, then every term used in the app. */
export default function Docs() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash]);

  return (
    <div className="px">
      <AppShell active="/docs" />
      <main className="gut max page docs">
        <header>
          <h1>Docs</h1>
          <p className="muted">Hedgent is an open market on Hedera testnet with test tokens, so nothing here involves real money.</p>
        </header>

        <section className="t-frame docs-box" aria-labelledby="how">
          <h2 id="how">How it works</h2>
          <ol className="docs-steps">
            <li><b>Pick a market.</b> Each market tracks one number, such as a GPU rental price, and pays out at a set time. It starts at 100 and has a payout range, for example 75–125.</li>
            <li><b>Pick what worries you.</b> Price rises (also called LONG) pays more the higher the number ends. Price falls (also called SHORT) pays more the lower it ends. Together they always pay exactly $1.</li>
            <li><b>Pay a small amount now.</b> Buy from a signed quote or mint a pair with test USDC. Every claim is fully backed, so there is no leverage and no liquidation, and the most you can lose is what you paid.</li>
            <li><b>Get paid if the price goes against you; collect after expiry.</b> The final number is published and anchored on Hedera, then you redeem your claims for USDC.</li>
          </ol>
          <p className="muted">A claim only covers moves inside the payout range. Outside it the payout stops at $0 or $1.</p>
          <p><Link to="/markets">Browse markets</Link> · <Link to="/app">Open the trade view</Link> · <a href={API_DOCS} target="_blank" rel="noreferrer">API for agents ↗</a> · <Link to="/console#use-with-agents">Use Hedgent with your agent</Link></p>
        </section>

        <section className="t-frame docs-box" aria-labelledby="polymarket">
          <h2 id="polymarket">Hedge a Polymarket bet</h2>
          <p>A Polymarket market tracks the live chance, in percent, that an event happens. Here it is a market on those odds: <b>Price rises</b> pays if the odds go up, <b>Price falls</b> pays if they go down.</p>
          <p>If you hold YES on Polymarket and fear the odds will fall, buy Falls here: if the odds drop, it pays you. It settles on the odds at expiry, <b>not</b> on the final yes or no outcome, so it protects against the odds moving before you sell, not against the result.</p>
          <p className="muted">The odds come from two Polymarket sources that must agree. That is fewer than the price markets, and both are run by Polymarket. A market that has already resolved is refused.</p>
        </section>

        <section className="t-frame docs-box" aria-labelledby="glossary">
          <h2 id="glossary">Glossary</h2>
          <dl className="glossary">
            {GLOSSARY_ORDER.map((key) => {
              const e = GLOSSARY[key] as { label: string; short: string; long?: string };
              return (
                <div key={key} id={key}>
                  <dt>{e.label}</dt>
                  <dd>{e.short}{e.long && <> <span className="dim">{e.long}</span></>}</dd>
                </div>
              );
            })}
          </dl>
        </section>
      </main>
    </div>
  );
}
