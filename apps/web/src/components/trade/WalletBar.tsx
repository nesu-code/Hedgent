import type { Wallet } from '../../hooks/useWallet';
import { FAUCETS, accountUrl } from '../../lib/chain';
import { formatMicros, shortId } from '../../lib/format';

export default function WalletBar({ wallet, usdcMicros }: { wallet: Wallet; usdcMicros: string | undefined }) {
  if (!wallet.account) {
    return (
      <div className="trade-wallet">
        <button type="button" className="term-btn term-btn--primary trade-connect" onClick={() => void wallet.connect()}>
          {wallet.hasProvider ? 'Connect wallet' : 'Install MetaMask to trade'}
        </button>
        {wallet.error && <p role="alert" className="term-note">{wallet.error}</p>}
      </div>
    );
  }
  if (wallet.wrongChain) {
    return (
      <div className="trade-wallet">
        <button type="button" className="term-btn term-btn--primary" onClick={() => void wallet.switchChain()}>Switch to Hedera testnet</button>
      </div>
    );
  }
  return (
    <div className="trade-wallet">
      <a className="term-badge" href={accountUrl(wallet.account)} target="_blank" rel="noreferrer">{shortId(wallet.account)} ↗</a>
      <span className="term-badge">{usdcMicros ? formatMicros(usdcMicros) : '—'} USDC</span>
      <a className="term-link" href={FAUCETS.usdc} target="_blank" rel="noreferrer">Get test USDC ↗</a>
      <a className="term-link" href={FAUCETS.hbar} target="_blank" rel="noreferrer">Get test HBAR ↗</a>
    </div>
  );
}
