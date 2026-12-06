import { useEffect, useMemo, useRef, useState } from 'react';
import AppShell from '../components/app/AppShell';
import AgentStep from '../components/try/AgentStep';
import AmountStep, { planFor } from '../components/try/AmountStep';
import BuyStep from '../components/try/BuyStep';
import { useDemoMode } from '../components/try/demoAdapter';
import PickStep from '../components/try/PickStep';
import SideStep from '../components/try/SideStep';
import Step, { type StepState } from '../components/try/Step';
import { pickChoices } from '../components/try/tryData';
import { useRevision } from '../hooks/useClock';
import { useResource } from '../hooks/useResource';
import type { ClaimSide, Market } from '../lib/api';
import { usd } from '../lib/market';
import { fmtCurrent } from '../lib/price';
import { chipFor } from '../lib/sides';
import '../components/try/try.css';

const REFRESH_MS = 15_000;
const STEPS = 5;
const TITLES = ['Pick a price you worry about', 'Choose what you fear', 'How much to cover', 'Buy it', 'Run our AI agent'];

export default function Try() {
  const [revision, refetch] = useRevision(REFRESH_MS);
  const demo = useDemoMode();
  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const all = useMemo(() => markets.data?.markets ?? [], [markets.data]);
  const choices = useMemo(() => pickChoices(all, demo), [all, demo]);

  const [address, setAddress] = useState<string | null>(null);
  const [side, setSide] = useState<ClaimSide | null>(null);
  const [exposure, setExposure] = useState(50);
  const [active, setActive] = useState(1);
  const [furthest, setFurthest] = useState(1);
  const moved = useRef(false);

  const market = choices.find((c) => c.market.address === address)?.market ?? all.find((m) => m.address === address);
  const scenario = choices.find((c) => c.market.address === address)?.scenario;
  const plan = market && side ? planFor(market, side, exposure) : null;

  const go = (n: number) => { moved.current = true; setActive(n); setFurthest((f) => Math.max(f, n)); };
  useEffect(() => {
    if (moved.current) document.getElementById(`ty-step-${active}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [active]);

  const stateOf = (n: number): StepState => (n === active ? 'active' : n <= furthest ? 'done' : 'locked');
  const done = Math.min(furthest - 1, STEPS);
  const summaries = [
    market && `${scenario?.sentence ?? market.seriesId} · ${fmtCurrent(market)}`,
    market && side && chipFor(market, side),
    plan && `Cover $${exposure} · pay ${usd(plan.cost)}`,
    'Simulation or wallet',
    '',
  ];

  return (
    <div className="px">
      <AppShell active="/try" markets={all} />
      <main className="gut max ty">
        <header className="ty-hero">
          <h1>Price protection for people and AI agents.</h1>
          <p>Pay a small fee now to protect yourself from a price swing. You can lose only that fee, and an AI agent can buy the protection for you.</p>
          <div className="ty-pills"><span className="chip up">No wallet needed</span><span className="chip">Wallet optional</span>{demo && <span className="chip warn">Recorded data</span>}</div>
          <div className="ty-progress" role="progressbar" aria-label="Walkthrough progress" aria-valuemin={0} aria-valuemax={STEPS} aria-valuenow={done} aria-valuetext={`Step ${active} of ${STEPS}`}>
            {Array.from({ length: STEPS }, (_, i) => <span key={i} className={i < done ? 'on' : i + 1 === active ? 'now' : ''} />)}
          </div>
        </header>

        <div className="ty-steps">
          <Step n={1} title={TITLES[0]} state={stateOf(1)} summary={summaries[0]} onEdit={() => go(1)}>
            <PickStep choices={choices} selected={address} status={markets.status} onRetry={refetch} onPick={(a) => { setAddress(a); go(2); }} />
          </Step>
          <Step n={2} title={TITLES[1]} state={market ? stateOf(2) : 'locked'} summary={summaries[1]} onEdit={() => go(2)}>
            {market && <SideStep market={market} side={side} onPick={(s) => { setSide(s); go(3); }} />}
          </Step>
          <Step n={3} title={TITLES[2]} state={market && side ? stateOf(3) : 'locked'} summary={summaries[2]} onEdit={() => go(3)}>
            {market && side && <AmountStep market={market} side={side} exposure={exposure} onChange={setExposure} onNext={() => go(4)} />}
          </Step>
          <Step n={4} title={TITLES[3]} state={plan ? stateOf(4) : 'locked'} summary={summaries[3]} onEdit={() => go(4)}>
            {market && side && plan && <BuyStep market={market} side={side} plan={plan} onNext={() => go(5)} />}
          </Step>
          <Step n={5} title={TITLES[4]} state={plan ? stateOf(5) : 'locked'} summary={summaries[4]} onEdit={() => go(5)}>
            <AgentStep markets={all} revision={revision} market={market} />
          </Step>
        </div>
        <p className="ty-fine ty-foot">Testnet only. Test tokens, no real money.</p>
      </main>
    </div>
  );
}
