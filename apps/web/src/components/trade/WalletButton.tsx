import type { Wallet } from '../../hooks/useWallet';
import { accountUrl } from '../../lib/chain';
import { formatMicros, shortId } from '../../lib/format';

export default function WalletButton({ wallet, usdcMicros }: { wallet: Wallet; usdcMicros: string | undefined }) {
  if (!wallet.account) {
    return (
      <button type="button" className="px-btn px-btn--primary" onClick={() => void wallet.connect()}>
        {wallet.hasProvider ? 'Connect wallet' : 'Install MetaMask'}
      </button>
    );
  }
  if (wallet.wrongChain) {
    return <button type="button" className="px-btn px-btn--warn" onClick={() => void wallet.switchChain()}>Switch to Hedera</button>;
  }
  return (
    <a className="px-wallet" href={accountUrl(wallet.account)} target="_blank" rel="noreferrer" title="View account on HashScan">
      <span className="px-wallet-bal">{usdcMicros ? formatMicros(usdcMicros).replace(/(\.\d{2})\d+$/, '$1') : '—'} USDC</span>
      <span className="px-wallet-addr">{shortId(wallet.account)}</span>
    </a>
  );
}
