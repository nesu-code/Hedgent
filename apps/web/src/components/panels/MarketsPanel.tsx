import { MARKET_TABS } from '../../data/landingContent';
import { PanelBlock, PanelNote } from '../ui/PanelPrimitives';
import Tabs, { type TabDefinition } from '../ui/Tabs';

const MARKET_TAB_DEFINITIONS: TabDefinition<'long' | 'short'>[] = MARKET_TABS.map((tab) => ({
  id: tab.id,
  label: tab.label,
  content: (
    <>
      <h3>{tab.heading}</h3>
      <p>{tab.body}</p>
    </>
  ),
}));

export default function MarketsPanel() {
  return (
    <>
      <h2 id="panel-title">
        Two sides.
        <br />
        One shared pool.
      </h2>
      <p>
        See how a 1 test USDC pair splits between rising (LONG) and falling (SHORT) AI cost
        positions.
      </p>
      <PanelBlock
        kicker="HOW PAIRS WORK · HEDERA TESTNET"
        title="1 test USDC → 1 LONG + 1 SHORT"
        body="Each pair locks 1 test USDC upfront. When the window ends, LONG and SHORT share that 1 USDC based on where the AI cost index finishes."
      />
      <Tabs ariaLabel="Position direction" items={MARKET_TAB_DEFINITIONS} defaultTabId="long" />
      <PanelNote>
        Design preview only. Wallet login and live trading are disabled here, and final ranges and
        fees depend on each market setup.
      </PanelNote>
    </>
  );
}
