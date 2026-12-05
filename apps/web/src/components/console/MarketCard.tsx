import type { Manifest, PriceInfo } from '../../lib/api';
import { formatPrice } from '../../lib/price';
import { formatDuration, formatMicros, formatUtc } from '../../lib/format';
import type { ResourceStatus } from '../../hooks/useResource';
import { Hint } from '../ui/Hint';
import { Card, CardState } from './primitives';

export default function MarketCard({ manifest, status, now, price }: { manifest: Manifest | null; status: ResourceStatus; now: number; price: PriceInfo | null }) {
  return (
    <Card id="term-market-h" title="Market">
      {manifest ? (
        <dl className="term-kv">
          <div><dt><Hint term="expiry">Expiry</Hint></dt><dd>{formatUtc(manifest.expiry)} <span className="term-dim">({formatDuration(manifest.expiry - now)})</span></dd></div>
          <div><dt>Payout range (<Hint term="band">band</Hint>)</dt><dd>{price ? `${formatPrice(price, price.lower)} – ${formatPrice(price, price.upper)}` : `${formatMicros(manifest.lowerE6)} – ${formatMicros(manifest.upperE6)}`}</dd></div>
          <div><dt>Locked per pair (<Hint term="collateral">collateral</Hint>)</dt><dd>$1.00 USDC → 1 Rises (LONG) + 1 Falls (SHORT) (HTS)</dd></div>
          <div><dt>Price sampling window</dt><dd>{manifest.observationWindowSeconds}s · max age {manifest.maxAgeSeconds}s</dd></div>
          <div><dt>AI model</dt><dd>{manifest.modelSku}</dd></div>
          <div><dt>GPU type</dt><dd>{manifest.gpuSku}</dd></div>
        </dl>
      ) : <CardState status={status} empty="No manifest — publish a series first." />}
    </Card>
  );
}
