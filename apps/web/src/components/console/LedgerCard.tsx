import type { BookEntry, Books } from '../../lib/api';
import { formatMicros } from '../../lib/format';
import type { ResourceStatus } from '../../hooks/useResource';
import { Hint } from '../ui/Hint';
import { Card, CardState, ExtLink } from './primitives';

export default function LedgerCard({ books, status }: { books: Books | undefined; status: ResourceStatus }) {
  // With builder accounts declared, only outside buyers count as earnings; our own purchases are shown apart.
  const outside = books?.netMeasured?.builderAccountsConfigured ? BigInt(books.netMeasured.independentRevenueMicros) : null;
  const earned = books ? (outside ?? BigInt(books.revenueMicros)) : null;
  const ownBought = books && outside !== null ? BigInt(books.revenueMicros) - outside : null;
  const net = books && earned !== null ? earned - BigInt(books.expenseMicros) : null;

  return (
    <Card
      id="term-books-h"
      title={<Hint term="ledger">Service ledger</Hint>}
      className="term-card--runs"
      aside={books && <span className="term-dim">{books.scope} · {books.qualification}</span>}
    >
      {books ? (
        <>
          <dl className="term-books">
            <div><dt>{outside !== null ? 'Earned from outside buyers' : 'Earned from index sales'}</dt><dd>{formatMicros(earned ?? 0n)} <span>USDC</span></dd></div>
            {ownBought !== null && <div><dt>Bought by our own accounts (not counted)</dt><dd>{formatMicros(ownBought)} <span>USDC</span></dd></div>}
            <div><dt>Spent on AI calls</dt><dd>{formatMicros(books.expenseMicros)} <span>USDC</span></dd></div>
            <div><dt>Net</dt><dd className={net !== null && net >= 0n ? 'term-long' : 'term-short'}>
              {net !== null ? formatMicros(net) : '—'} <span>USDC</span>
            </dd></div>
            <div><dt>Seller</dt><dd className="term-mono">{books.sellerAccountId}</dd></div>
          </dl>
          <div className="term-ledger-cols">
            <LedgerList title={outside !== null ? 'All sales (incl. our own)' : 'Earned'} entries={books.revenue} empty="No snapshot sales yet." detail={(e) => `from ${e.payerAccountId}`} />
            <LedgerList
              title="AI spend"
              entries={books.expenses}
              empty="No paid inputs yet."
              detail={(e) => `${e.inputTokens ?? '?'}/${e.outputTokens ?? '?'} tok → ${e.payeeAccountId}`}
            />
          </div>
        </>
      ) : <CardState status={status} empty="Snapshot sales ledger is not configured." />}
    </Card>
  );
}

function LedgerList({ title, entries, empty, detail }: {
  title: string;
  entries: BookEntry[];
  empty: string;
  detail: (entry: BookEntry) => string;
}) {
  return (
    <div>
      <h3 className="term-ledger-h">{title}</h3>
      {entries.length ? (
        <ul className="term-ledger">
          {entries.map((e) => (
            <li key={e.transactionId}>
              <ExtLink href={e.hashscanUrl}>${formatMicros(e.amountMicros)}</ExtLink>
              <span className="term-dim">{detail(e)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="term-note">{empty}</p>}
    </div>
  );
}
