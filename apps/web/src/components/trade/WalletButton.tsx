import { useCallback, useState } from 'react';
import type { Wallet } from '../../hooks/useWallet';
import { accountUrl } from '../../lib/chain';
import { formatMicros, shortId } from '../../lib/format';
import { Hint, InfoTip } from '../ui/Hint';
import { useDismiss } from '../app/AppShell';

export default function WalletButton({ wallet, usdcMicros, loading = false }: { wallet: Wallet; usdcMicros: string | undefined; loading?: boolean }) {
  const [menu, setMenu] = useState(false);
  const close = useCallback(() => setMenu(false), []);
  const ref = useDismiss<HTMLDivElement>(menu, close);

  if (!wallet.account) {
    return (
      <button type="button" className="t-btn acc" style={{ height: 42, padding: '0 18px' }} onClick={() => void wallet.connect()}>
        {wallet.hasProvider ? 'Connect wallet' : 'Install MetaMask'}
      </button>
    );
  }
  if (wallet.wrongChain) {
    return <button type="button" className="t-btn" style={{ height: 42, color: 'var(--warn)', borderColor: 'var(--warn)' }} onClick={() => void wallet.switchChain()}>Switch to Hedera</button>;
  }
  // No USDC (or no data yet, e.g. a fresh wallet) reads as 0.00; the skeleton only shows while loading.
  const bal = usdcMicros ? formatMicros(usdcMicros).replace(/(\.\d{2})\d+$/, '$1') : loading ? null : '0.00';
  return (
    <div className="wallet" ref={ref}>
      <span className="bal num">{bal ?? <span className="skel" style={{ width: 48 }} aria-label="Loading" />} <Hint term="usdc">USDC</Hint></span>
      <button type="button" className="addr num" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>{shortId(wallet.account)}</button>
      <InfoTip term="wallet" />
      {menu && (
        <div className="t-menu">
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(wallet.account ?? '').catch(() => {}); close(); }}>Copy address</button>
          <a href={accountUrl(wallet.account)} target="_blank" rel="noreferrer" onClick={close}>View on HashScan ↗</a>
        </div>
      )}
    </div>
  );
}
