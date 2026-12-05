export type PanelId = 'protocol' | 'markets' | 'agents' | 'docs';

export interface NavItem {
  id: PanelId;
  label: string;
  href: `#${PanelId}`;
}

export interface VideoCardItem {
  tag: string;
  src: string;
  poster: string;
  alt: string;
}

export interface ProtocolStep {
  num: string;
  title: string;
  body: string;
}

export interface AgentFlowStep {
  title: string;
  body: string;
}

export interface FaqItem {
  question: string;
  answer: string;
  defaultOpen?: boolean;
}

export interface MarketTabItem {
  id: 'long' | 'short';
  label: string;
  heading: string;
  body: string;
}

export interface ValuePillar {
  num: string;
  tag: string;
  title: string;
  body: string;
  metric: string;
  panelId: PanelId;
  actionLabel: string;
}

export interface ScenarioPreset {
  label: string;
  deltaPercent: number;
}

export interface Web3Capability {
  num: string;
  tag: string;
  title: string;
  body: string;
}

export const PANEL_LABELS: Record<PanelId, string> = {
  protocol: '01 / How it works',
  markets: '02 / Positions',
  agents: '03 / For agents',
  docs: '04 / FAQ',
};

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'protocol', label: 'How It Works', href: '#protocol' },
  { id: 'markets', label: 'Markets', href: '#markets' },
  { id: 'agents', label: 'For Agents', href: '#agents' },
  { id: 'docs', label: 'FAQ', href: '#docs' },
];

export const HERO_HEADING_LINES = ['Lock Your Costs.', 'Keep Your Margin.'] as const;

export const HERO_STATS = [
  '100% USDC backed',
  'Zero liquidations',
  'Built on Hedera',
] as const;

export const VIDEO_CARDS: readonly VideoCardItem[] = [
  {
    tag: '01',
    src: 'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261014_112045_3d09b14a-44a9-4830-bc86-d6d8e460bedf.mp4',
    poster:
      'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261014_111754_0c3978f2-425f-4ae0-99c8-c780e92a324c.png',
    alt: 'Translucent glass head with orange and blue light refracting through it like neural pathways',
  },
  {
    tag: '02',
    src: 'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261014_112045_fc31ee88-6c5a-4665-847a-e9b407066c57.mp4',
    poster:
      'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261014_111752_ae6b51f4-e325-4738-9e67-dade05812a36.png',
    alt: 'Open palm beneath a floating glass prism refracting blue and orange light',
  },
  {
    tag: '03',
    src: 'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261014_112045_b9226ac8-aa60-41f7-92d5-3a6cfa93575d.mp4',
    poster:
      'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261014_111752_01ce2f34-8072-41a2-8379-d69c699e6fd1.png',
    alt: 'Person in fog wearing a minimal visor headset lit by a thin orange line',
  },
];

export const VALUE_PILLARS: readonly ValuePillar[] = [
  {
    num: '01',
    tag: 'THE SQUEEZE',
    title: 'Flat revenue. Volatile bills.',
    body: 'Your AI agent sells tasks at a fixed price, but LLM and GPU costs swing without warning.',
    metric: 'Unhedged margin gets squeezed',
    panelId: 'protocol',
    actionLabel: 'How Hedgent helps',
  },
  {
    num: '02',
    tag: 'COST SHIELD',
    title: 'Go LONG on rising compute.',
    body: 'Open a LONG position backed by USDC. When AI token and GPU rates climb, your payout rises too.',
    metric: 'Offsets sudden compute spikes',
    panelId: 'markets',
    actionLabel: 'See LONG vs SHORT',
  },
  {
    num: '03',
    tag: 'GUARDRAILS',
    title: 'Your agent trades safely.',
    body: 'Your agent reads its own compute spend and picks a side — never exceeding the budget you set.',
    metric: 'Bounded risk · Zero leverage',
    panelId: 'agents',
    actionLabel: 'See agent workflow',
  },
  {
    num: '04',
    tag: 'ONCHAIN PROOF',
    title: 'Transparent USDC settlement.',
    body: 'Every position is 100% backed upfront on Hedera and settles cleanly in USDC when time is up.',
    metric: 'Verifiable on Hedera',
    panelId: 'docs',
    actionLabel: 'Read FAQ',
  },
];

export const SCENARIO_PRESETS: readonly ScenarioPreset[] = [
  { label: 'GPU Drop (-25%)', deltaPercent: -25 },
  { label: 'Flat Market (0%)', deltaPercent: 0 },
  { label: 'AI Spike (+18%)', deltaPercent: 18 },
  { label: 'Peak Surge (+30%)', deltaPercent: 30 },
];

export const WEB3_CAPABILITIES: readonly Web3Capability[] = [
  {
    num: '01',
    tag: 'AGENT TREASURY',
    title: 'Built for autonomous AI wallets',
    body: 'Agents pay for compute onchain, monitor their own spend, and hedge automatically without manual dashboards.',
  },
  {
    num: '02',
    tag: 'FULL COLLATERAL',
    title: '100% USDC backed, zero liquidations',
    body: 'Every LONG and SHORT pair is backed upfront by $1 USDC on Hedera. No margin calls, no borrowed debt.',
  },
  {
    num: '03',
    tag: 'HEDERA NATIVE',
    title: 'Fast, low-fee settlement & proof',
    body: 'Predictable sub-cent fees and public onchain settlement so every hedge outcome can be verified in seconds.',
  },
];

export const PROTOCOL_GRID_STEPS: readonly ProtocolStep[] = [
  {
    num: '01 / TRACK SPEND',
    title: 'Sized from real usage.',
    body: 'Your agent checks what it actually spent on AI compute before deciding if it needs protection.',
  },
  {
    num: '02 / PICK A SIDE',
    title: 'Simple LONG or SHORT.',
    body: 'Go LONG to hedge rising AI costs, SHORT if you expect prices to cool, or HOLD inside your cap.',
  },
];

export const PROTOCOL_FINAL_STEP: ProtocolStep = {
  num: '03 / SETTLE IN USDC',
  title: 'Measure what you saved.',
  body: 'When the market closes, winning claims redeem directly for USDC to offset your higher AI bills.',
};

export const MARKET_TABS: readonly MarketTabItem[] = [
  {
    id: 'long',
    label: 'LONG',
    heading: 'Protect against rising AI costs.',
    body: 'Built for AI builders and agents. If token and GPU prices surge, your LONG claim pays out more USDC to cushion the bill.',
  },
  {
    id: 'short',
    label: 'SHORT',
    heading: 'Earn when compute gets cheaper.',
    body: 'Built for traders taking the other side. If AI and GPU prices fall, your SHORT claim captures the upside from the same $1 USDC pool.',
  },
];

export const AGENT_FLOW_STEPS: readonly AgentFlowStep[] = [
  {
    title: 'Pay & track compute.',
    body: 'Your agent pays for its AI calls and sees the real cost per run.',
  },
  {
    title: 'Read market prices.',
    body: 'It checks whether LLM token and GPU rental costs are trending up or down.',
  },
  {
    title: 'Hedge within your cap.',
    body: 'It picks LONG, SHORT, or HOLD — strictly bounded by the USDC budget you approve.',
  },
  {
    title: 'Settle automatically.',
    body: 'At expiry, claims redeem in USDC with a public proof trail on Hedera.',
  },
];

export const DOCS_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'Who is Hedgent built for?',
    answer:
      'AI agent builders whose revenue is fixed while LLM and GPU costs fluctuate, plus traders who want directional exposure to AI compute prices.',
    defaultOpen: true,
  },
  {
    question: 'Can I get liquidated?',
    answer:
      'No. Every LONG/SHORT pair is 100% backed by $1 USDC upfront. Your maximum downside is strictly limited to what you put in.',
  },
  {
    question: 'Why build on Hedera?',
    answer:
      'AI agents execute frequent micro-transactions. Hedera gives fast finality, low predictable fees, native USDC support, and verifiable onchain logs.',
  },
  {
    question: 'Is this live on mainnet?',
    answer:
      'Not yet — this is our ETHGlobal Agentic Markets preview running on Hedera testnet. No real funds or wallet connections are active on this page.',
  },
];

export function isPanelId(value: string): value is PanelId {
  return value in PANEL_LABELS;
}
