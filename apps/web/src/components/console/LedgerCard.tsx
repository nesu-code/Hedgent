import type { BookEntry, Books } from '../../lib/api';
import { formatMicros } from '../../lib/format';
import type { ResourceStatus } from '../../hooks/useResource';
import { Hint } from '../ui/Hint';
import { Card, CardState, ExtLink } from './primitives';

export default function LedgerCard({ books, status }: { books: Books | undefined; status: ResourceStatus }) {
  const net = books ? BigInt(books.revenueMicros) - BigInt(books.expenseMicros) : null;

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
            <div><dt>Snapshot revenue</dt><dd>{formatMicros(books.revenueMicros)} <span>USDC</span></dd></div>
            <div><dt>Inference expense</dt><dd>{formatMicros(books.expenseMicros)} <span>USDC</span></dd></div>
            <div><dt>Net</dt><dd className={net !== null && net >= 0n ? 'term-long' : 'term-short'}>
              {net !== null ? formatMicros(net) : '—'} <span>USDC</span>
            </dd></div>
            <div><dt>Seller</dt><dd className="term-mono">{books.sellerAccountId}</dd></div>
          </dl>
          <div className="term-ledger-cols">
            <LedgerList title="Revenue" entries={books.revenue} empty="No snapshot sales yet." detail={(e) => `from ${e.payerAccountId}`} />
            <LedgerList
              title="Inference spend"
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
