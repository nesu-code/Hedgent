import type { Choice } from './tryData';
import Icon from './Icon';
import { fmtCurrent } from '../../lib/price';
import { marketName } from '../../lib/market';

/** Step 1: one big button per worry, each with the live price of the market behind it. */
export default function PickStep({ choices, selected, onPick, status, onRetry }: {
  choices: Choice[];
  selected: string | null;
  onPick: (address: string) => void;
  status: 'loading' | 'ready' | 'error';
  onRetry: () => void;
}) {
  if (status === 'loading' && !choices.length) return <div className="ty-grid" aria-label="Loading markets">{[0, 1, 2, 3].map((i) => <span key={i} className="ty-pick skel" />)}</div>;
  if (!choices.length) {
    return (
      <p className="ty-note" role="status">
        {status === 'error' ? 'Could not reach the server.' : 'No open markets right now.'}{' '}
        <button type="button" className="t-btn sm" onClick={onRetry}>Retry</button>
      </p>
    );
  }
  return (
    <div className="ty-grid" role="group" aria-label="Pick a price you worry about">
      {choices.map(({ scenario, market }) => (
        <button key={scenario.id} type="button" className="ty-pick" aria-pressed={selected === market.address} onClick={() => onPick(market.address)}>
          <Icon name={scenario.icon} size={22} />
          <b>{scenario.sentence}</b>
          <span className="ty-pick-meta"><span>{marketName(market)}</span><span className="num ty-price">{fmtCurrent(market)}</span></span>
        </button>
      ))}
    </div>
  );
}
