/**
 * Single source of truth for every term the in-app screens explain.
 * `short` is a plain-English line (<= 140 chars). `long` adds a concrete example.
 * Rendered by <Hint term="..."> and by the glossary panel.
 */
export interface GlossaryEntry {
  label: string;
  short: string;
  long?: string;
}

export const GLOSSARY = {
  testnet: {
    label: 'Hedera testnet / test USDC',
    short: 'A practice network. Everything here uses test tokens with no real-world value, so no real money is at risk.',
    long: 'Test HBAR pays network fees and test USDC is the money you trade with. Both are free from the faucets.',
  },
  market: {
    label: 'Market',
    short: 'One bet on one price, with its own band and expiry. Anyone can trade it from their own wallet.',
    long: 'Example: the H100 market tracks the rental price of an H100 GPU and ends on a fixed date.',
  },
  price: {
    label: 'Price',
    short: 'The real price a market follows, such as BTC in dollars or an H100 GPU per hour. It is what you are betting on.',
    long: 'Example: if H100 costs $2.74/hr when the market opens and $3.00/hr later, the price is up about 9.5%.',
  },
  index: {
    label: 'Index (100 at open)',
    short: 'The same price on a scale where the opening price is 100. The contract uses it; 110 means 10% above the opening price.',
    long: 'You do not need it to trade. Payouts are calculated from it, so it is shown only where the rules are explained.',
  },
  band: {
    label: 'Band',
    short: 'The price range a market pays across. A Rises claim starts paying above the bottom price and pays $1 at the top price.',
    long: 'If the band is $2.06 to $3.43 an hour, a Rises claim pays $0 at $2.06 or less and $1 at $3.43 or more. A Falls claim is the other way round.',
  },
  expiry: {
    label: 'Expiry',
    short: 'The date and time the market stops trading. The final index is then recorded and claims can be paid out.',
  },
  claim: {
    label: 'Claim',
    short: 'A token that pays between $0 and $1 in USDC after the market ends. Each market has Rises and Falls claims (also called LONG and SHORT).',
  },
  long: {
    label: 'Price rises',
    short: 'Also called LONG. Pays more if the price ends HIGH. Useful if your own costs rise with it, since it offsets the extra bill.',
    long: 'A Rises claim pays $0 at or below the band bottom, $1 at or above the top, and scales in between. If you rent GPUs and prices jump, it pays you back.',
  },
  short: {
    label: 'Price falls',
    short: 'Also called SHORT. Pays more if the price ends LOW. It pays whatever a Rises claim does not, so the two always add up to $1.',
    long: 'If the final price sits halfway through the band, Rises pays $0.50 and Falls pays $0.50. At the band top Falls pays $0.',
  },
  pairRule: {
    label: '1 Rises + 1 Falls = $1',
    short: 'Together the two sides (LONG and SHORT) always redeem for exactly $1, whatever the index does. That is why every claim is fully backed.',
  },
  fairValue: {
    label: 'Fair value',
    short: 'What a claim would pay if the market ended right now at the current price. A reference price, not a guarantee.',
    long: 'Example: with the price halfway through the band, the Rises fair value is $0.50. The price will probably move before expiry.',
  },
  quote: {
    label: 'Quote',
    short: 'A price offer for claims, signed by the market maker and valid for about 60 seconds.',
    long: 'You buy it by approving USDC and then filling the quote from your own wallet. If it expires first, ask for a new one.',
  },
  spread: {
    label: 'Spread / edge',
    short: "How much a quote costs above fair value. Here it is about 2%, which is the maker's margin.",
    long: 'If fair value is $0.50, a quote around $0.51 includes about 2% on top.',
  },
  collateral: {
    label: 'Collateral',
    short: 'USDC locked in the market contract to back every claim at $1. Nothing is lent out and nothing is borrowed.',
    long: 'This is why there is no leverage and no liquidation: the full $1 per pair is already set aside.',
  },
  leverage: {
    label: 'Leverage / liquidation',
    short: 'Not used. You never borrow, and no one can force-close your position. You can lose at most what you paid.',
  },
  maxLoss: {
    label: 'Max loss',
    short: 'The most you can lose: the USDC you pay up front. A claim cannot go below $0.',
    long: 'Buying 5 claims at $0.52 each costs $2.60. That $2.60 is your worst case.',
  },
  maxPayout: {
    label: 'Max payout',
    short: 'The most the claims can pay back, $1 each. It happens when the price ends at the far edge of the band for your side.',
  },
  maxProfit: {
    label: 'Max profit',
    short: 'Best case: the full $1 per claim minus what you paid.',
  },
  breakEven: {
    label: 'Break-even price',
    short: 'The final price at which your claim pays back exactly what you paid. Better than that, you profit.',
  },
  mintPair: {
    label: 'Mint pair',
    short: 'Lock $1 USDC to create 1 Rises (LONG) and 1 Falls (SHORT) claim. Keep both, or sell one side and keep the other.',
    long: 'Holding both sides always redeems for $1, so minting is a way to get claims without buying a quote.',
  },
  redeem: {
    label: 'Redeem',
    short: 'After settlement, swap your claims for USDC at their final payout.',
    long: 'If Rises settled at $0.80 and you hold 5, redeeming returns $4.00.',
  },
  settlement: {
    label: 'Settlement',
    short: "After expiry an operator publishes the final index, then calls settle. That fixes each claim's final payout.",
    long: 'The final index is recorded on Hedera Consensus Service first, so anyone can check it.',
  },
  settlementDeadline: {
    label: 'Settlement deadline',
    short: 'The time by which the operator is expected to publish the final index and settle the market.',
  },
  evidence: {
    label: 'Evidence',
    short: 'The signed record of an index reading and the data sources behind it. Open it to verify where the number came from.',
  },
  anchor: {
    label: 'HCS anchor',
    short: 'A timestamped copy of the evidence posted to Hedera Consensus Service (HCS), so it cannot be quietly changed later.',
  },
  replay: {
    label: 'Replay',
    short: 'Historical or simulated data. It shows how the system works but is never proof of real cost movement.',
  },
  live: {
    label: 'Live',
    short: 'Readings taken from a current public price feed, as opposed to replayed or simulated numbers.',
  },
  inBand: {
    label: 'In band / out of band',
    short: "Whether the latest price sits inside the market's band. Outside it, one side already pays the maximum.",
  },
  x402: {
    label: 'x402',
    short: 'A pay-per-request standard over HTTP. The agent pays a small amount of USDC for each AI or data call it makes.',
  },
  hedgeRun: {
    label: 'Hedge run',
    short: 'One cycle of the agent: pay for data and a model, decide a side, then try to buy it.',
  },
  decision: {
    label: 'Decision',
    short: 'The side (LONG, SHORT, or hold) the AI agent chose in a run, with its stated reason.',
  },
  guardrail: {
    label: 'Guardrail',
    short: 'Hard limits on what the agent may spend, plus a human approval step above a set amount. It can block a run.',
  },
  order: {
    label: 'Order',
    short: "What happened to the agent's purchase: filled on-chain, submitted and pending, or never placed.",
  },
  payments: {
    label: 'x402 payments',
    short: "The USDC the agent paid per request: one for the AI model's answer and, if bought, one for the index snapshot.",
  },
  proofChain: {
    label: 'Proof chain',
    short: 'Every step of one agent run with a link to its on-chain record: payment, decision, purchase, payout and net cost.',
  },
  netBill: {
    label: 'Net bill',
    short: "The run's total cost: what the agent paid for data, plus the premium for claims, minus any payout it received.",
  },
  ledger: {
    label: 'Service ledger',
    short: 'Income and spending of the data service itself: snapshot sales in, AI usage out.',
  },
  positions: {
    label: 'Positions',
    short: 'The Rises (LONG) and Falls (SHORT) claims your wallet holds, with their current value or final payout.',
  },
  activity: {
    label: 'Activity',
    short: 'Recent purchases in this market: when, which side (Rises or Falls), how many claims, and at what price.',
  },
  marketInfo: {
    label: 'Market info',
    short: "The market's rules: what it tracks, its band, expiry and contract, plus a link to the latest evidence.",
  },
  wallet: {
    label: 'Wallet / network',
    short: 'Your crypto wallet signs every purchase, so Hedgent never holds your funds. The network must be Hedera testnet.',
  },
  usdc: {
    label: 'USDC',
    short: 'A dollar-pegged token. On testnet it is a free test version and worth nothing outside this demo.',
  },
  positionPreview: {
    label: 'Position preview',
    short: 'A what-if calculator: pick a side and a final cost change to see the payout. It does not place any order.',
  },
  costMove: {
    label: 'Settlement move',
    short: 'A hypothetical change in the price by expiry. Slide it to see how the payout changes.',
  },
  exposure: {
    label: 'Exposure',
    short: 'A cost or asset whose price move would hurt you, with its dollar size. The agent hedges each one.',
    long: 'Example: $12,000 a month of GPU rental hurts when GPU prices rise.',
  },
  hedgeRatio: {
    label: 'Hedge ratio',
    short: 'How much of an exposure you want covered. 50% means the agent aims to offset half of the possible loss.',
  },
  coverage: {
    label: 'Coverage',
    short: 'How much of the target hedge the agent already holds. It only pays inside the market range, not beyond it.',
  },
  runway: {
    label: 'Runway',
    short: 'One screen showing if the agent is protected: what it is exposed to, what it hedged, spent and got paid.',
  },
  polymarketOdds: {
    label: 'Polymarket odds',
    short: 'A market on the live chance, in percent, that a Polymarket market shows for YES. Rises pays if the odds go up, Falls if they go down.',
    long: 'It settles on the odds at expiry, not on how the event finally resolves. If you hold YES on Polymarket and fear the odds will fall, buy Falls here: if they drop, it pays you. It uses two sources, both from Polymarket, so it is thinner than the price markets.',
  },
  scenario: {
    label: 'Simulation',
    short: 'A what-if using a made-up price move. It is not a forecast and not a real result.',
    long: 'It shows roughly what the hedge would pay if the price moved that far, within the market payout range.',
  },
} satisfies Record<string, GlossaryEntry>;

export type GlossaryTerm = keyof typeof GLOSSARY;

/** Order for the glossary panel: the terms people hit first come first. */
export const GLOSSARY_ORDER: GlossaryTerm[] = [
  'testnet', 'market', 'price', 'index', 'band', 'expiry', 'claim', 'long', 'short', 'pairRule', 'fairValue', 'quote', 'spread',
  'collateral', 'leverage', 'maxLoss', 'maxPayout', 'maxProfit', 'breakEven', 'mintPair', 'redeem', 'settlement',
  'settlementDeadline', 'evidence', 'anchor', 'replay', 'live', 'inBand', 'x402', 'hedgeRun', 'decision', 'guardrail',
  'order', 'payments', 'proofChain', 'netBill', 'ledger', 'positions', 'activity', 'marketInfo', 'wallet', 'usdc',
  'positionPreview', 'costMove', 'runway', 'exposure', 'hedgeRatio', 'coverage', 'scenario', 'polymarketOdds',
];

/** Plain-English one-liner per market, from the underlying kind the API returns. Never invents data. */
export function marketBlurb(underlying: { kind: string } | null | undefined): string {
  switch (underlying?.kind) {
    case 'gpu': return 'Pays more if H100 GPU rental prices rise';
    case 'hbar-usd': return 'Pays more if HBAR/USD rises';
    case 'polymarket': return 'Pays more if the Polymarket odds rise';
    case 'ai-cost-blend': return 'Pays more if LLM + GPU costs rise';
    default: {
      // Spot kinds look like 'btc-usd', 'eth-usd', 'paxg-usd', 'usdt-usd'.
      const k = underlying?.kind ?? '';
      return k.endsWith('-usd') ? `Pays more if ${k.slice(0, -4).toUpperCase()}/USD rises` : 'Pays more if the tracked price rises';
    }
  }
}
