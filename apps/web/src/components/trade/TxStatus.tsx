import type { TxState } from '../../hooks/useTx';
import { txUrl } from '../../lib/chain';

export default function TxStatus({ state }: { state: TxState }) {
  if (state.phase === 'idle') return null;
  const link = 'hash' in state && state.hash
    ? <a className="term-link" href={txUrl(state.hash)} target="_blank" rel="noreferrer">HashScan ↗</a>
    : null;
  const text = {
    signing: `${state.label}: confirm in your wallet…`,
    pending: `${state.label}: waiting for Hedera consensus…`,
    confirmed: `${state.label}: confirmed.`,
    failed: `${state.label} failed: ${state.phase === 'failed' ? state.message : ''}`,
  }[state.phase];
  return (
    <p role="status" className={`trade-tx trade-tx--${state.phase}`}>
      {text} {link}
    </p>
  );
}
