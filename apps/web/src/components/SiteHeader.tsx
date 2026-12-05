import { Link } from 'react-router-dom';

function Logomark() {
  return (
    <svg className="logomark" width="22" height="22" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="12" fill="none" stroke="var(--accent)" strokeWidth="4" />
      <path d="M19 16v32m26-32v32M19 27h26M19 37h26" stroke="var(--accent)" strokeWidth="5" fill="none" />
    </svg>
  );
}

export default function SiteHeader({ withNav = true }: { withNav?: boolean }) {
  return (
    <header className="site-header">
      <Link to="/" className="brand" aria-label="Hedgent home">
        <Logomark />
        <span className="brand-name">Hedgent</span>
      </Link>
      {withNav ? (
        <nav className="site-nav" aria-label="Primary">
          <a href="#protocol">Protocol</a>
          <a href="#market">Market</a>
          <Link to="/proof/demo">Proof</Link>
        </nav>
      ) : (
        <nav className="site-nav" aria-label="Primary">
          <Link to="/">Home</Link>
        </nav>
      )}
      <span className="header-tag">Hedera testnet build</span>
    </header>
  );
}
