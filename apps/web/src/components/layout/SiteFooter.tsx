import { PRODUCT_NAME } from '@hedgent/shared';

interface SiteFooterProps {
  motionPaused: boolean;
  reducedMotion: boolean;
  inert?: boolean;
  onToggleMotion: () => void;
}

export default function SiteFooter({
  motionPaused,
  reducedMotion,
  inert = false,
  onToggleMotion,
}: SiteFooterProps) {
  return (
    <footer className="foot" inert={inert || undefined}>
      <div className="side">// Agentic markets · Testnet</div>
      <button
        className="motion-control"
        type="button"
        aria-pressed={motionPaused}
        aria-label={motionPaused ? 'Play background videos' : 'Pause background videos'}
        disabled={reducedMotion}
        title={
          reducedMotion ? 'Motion is paused to respect your reduced-motion preference.' : ''
        }
        onClick={onToggleMotion}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d={motionPaused ? 'M2 0l7 5-7 5z' : 'M1 0h3v10H1zm5 0h3v10H6z'} />
        </svg>
        <span>{motionPaused ? 'Motion paused' : 'Pause motion'}</span>
      </button>
      <p className="meta">
        // {PRODUCT_NAME} · ETHGlobal |{' '}
        <a href="https://hedera.com/" target="_blank" rel="noopener noreferrer">
          Built on Hedera ↗
        </a>
      </p>
    </footer>
  );
}
