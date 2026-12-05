import type { ReactNode } from 'react';
import { useResource } from '../../hooks/useResource';
import { useWallet } from '../../hooks/useWallet';
import type { Market, Positions } from '../../lib/api';
import AppShell from '../app/AppShell';
import { TestnetBanner } from '../app/HowItWorks';
import { ToastProvider } from '../app/Toasts';
import WalletButton from '../trade/WalletButton';
import '../../pages/dashboard.css';
import '../../pages/trade.css';
import '../../pages/markets.css';

/** Page chrome shared by the markets list and the market detail: nav (Markets stays active), wallet, testnet notice. */
export default function MarketsFrame({ markets, revision, children }: { markets: Market[] | undefined; revision: number; children: ReactNode }) {
  const wallet = useWallet();
  const positions = useResource<Positions>(wallet.account ? `/v1/positions/${wallet.account}` : null, revision);
  return (
    <ToastProvider>
      <div className="px">
        <AppShell active="/markets" markets={markets} right={<WalletButton wallet={wallet} usdcMicros={positions.data?.usdcMicros} loading={positions.status === 'loading'} />} />
        <TestnetBanner />
        <main className="gut max page">{children}</main>
      </div>
    </ToastProvider>
  );
}
