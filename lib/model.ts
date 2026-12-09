// LaunchLens valuation model for token-radar-01.
//
// The idea, in one paragraph: a protocol that records no token is worth, at
// launch, roughly what the market already pays for the same kind of protocol
// that does trade. So the model calibrates a market-cap/TVL multiple for each
// DefiLlama category from the snapshot's own token-bearing protocols, then
// prices every pre-token protocol as TVL x its category multiple, adjusted by
// two signals the snapshot carries: seven-day TVL momentum (demand arriving
// now) and maturity (how long the protocol has already run with no token,
// which is the track record a launch would price on). No name is hardcoded:
// every input is a figure in the sealed snapshot.
//
// Farm plans are written from the same record: the protocol's category picks
// the playbook, its chains pick the gas budget, and its TVL, age and momentum
// are woven into the steps so no two plans read alike.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface ScoredProtocol {
  protocol: Protocol;
  category_multiple: number;
  category_peers: number;
  growth_factor: number;
  maturity_factor: number;
  age_days: number | null;
  implied_value_usd: number;
  on_watchlist: boolean;
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing its protocols or watchlist array');
  }
  return raw;
}

// --- the screen: what counts as still waiting for a launch of its own ------

// Categories that are a wrapped, staked or bridged form of an asset that
// already trades, or an exchange's own books: never a launch candidate.
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

export function isProductOfTraded(p: Protocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((name) => p.name.startsWith(name));
}

/** A protocol the radar may rank: no token recorded, not a product of one that trades. */
export function isCandidate(p: Protocol): boolean {
  return recordsNoToken(p) && !isProductOfTraded(p);
}

// --- calibration: what the market pays for a dollar of TVL, by category ----

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface Calibration {
  /** multiple to use for a category, after shrinkage toward the global median */
  multipleFor(category: string | null): { multiple: number; peers: number };
  globalMultiple: number;
  /** per-category medians with at least 3 observations, for the dashboard's model panel */
  table: { category: string; peers: number; median: number }[];
}

export function calibrate(protocols: Protocol[]): Calibration {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    // Winsorise the peer ratio at 3x (and floor it at 0.01x): past that, a
    // token's price is speculation about the token itself, not a price the
    // market puts on the protocol's TVL, and one such peer would otherwise
    // poison a whole category's multiple.
    const ratio = Math.min(3, Math.max(0.01, p.mcap_usd / p.tvl_usd));
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const globalMultiple = all.length > 0 ? median(all) : 0.2;
  const table: { category: string; peers: number; median: number }[] = [];
  for (const [category, ratios] of ratiosByCategory) {
    if (ratios.length >= 3) table.push({ category, peers: ratios.length, median: median(ratios) });
  }
  table.sort((a, b) => b.peers - a.peers || a.category.localeCompare(b.category));
  return {
    globalMultiple,
    table,
    multipleFor(category: string | null) {
      const ratios = ratiosByCategory.get(category ?? 'Uncategorised');
      if (ratios === undefined || ratios.length === 0) {
        return { multiple: globalMultiple, peers: 0 };
      }
      // Shrink the category median toward the global one: a category priced
      // from 3 peers is a hint, from 15 it is evidence. Prior weight 4.
      const cat = median(ratios);
      const n = ratios.length;
      return { multiple: (n * cat + 4 * globalMultiple) / (n + 4), peers: n };
    },
  };
}

// --- the two signal factors -------------------------------------------------

/** Seven-day TVL momentum: +10% in a week lifts value 30%, capped both ways. */
export function growthFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  const raw = 1 + (change7d / 100) * 3;
  return Math.min(2, Math.max(0.6, raw));
}

export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const days = Math.floor((Date.parse(asOf) - Date.parse(listedAt)) / 86_400_000);
  return Number.isFinite(days) && days >= 0 ? days : null;
}

/** A launch prices the record behind it: ~0.72x brand new, up to 1.28x at four years. */
export function maturityFactor(age: number | null): number {
  if (age === null) return 1;
  const years = age / 365;
  return Math.min(1.28, Math.max(0.72, 0.72 + 0.14 * years));
}

export function scoreProtocol(
  p: Protocol,
  snapshot: Snapshot,
  calibration: Calibration,
  watchlist: Set<string>,
): ScoredProtocol {
  const { multiple, peers } = calibration.multipleFor(p.category);
  const growth = growthFactor(p.change_7d);
  const age = ageDays(p.listed_at, snapshot.as_of);
  const maturity = maturityFactor(age);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growth * maturity));
  return {
    protocol: p,
    category_multiple: multiple,
    category_peers: peers,
    growth_factor: growth,
    maturity_factor: maturity,
    age_days: age,
    implied_value_usd: implied,
    on_watchlist: watchlist.has(p.slug),
  };
}

// --- farm plans ---------------------------------------------------------------

const L2_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast',
  'Unichain', 'Berachain', 'Mode', 'Zora', 'Taiko', 'Starknet', 'Polygon zkEVM', 'Manta',
  'Sonic', 'Abstract', 'Ink', 'Soneium', 'World Chain', 'Fraxtal', 'Bob', 'Corn',
]);

/** What one transaction roughly costs on a chain, in plain words for a step. */
function gasNote(chain: string): string {
  if (chain === 'Ethereum') return 'Ethereum mainnet gas of roughly $8-30 per transaction at normal congestion';
  if (chain === 'Solana') return 'Solana fees of about a cent per transaction';
  if (chain === 'BSC' || chain === 'Polygon') return 'fees of a few cents per transaction';
  if (L2_CHAINS.has(chain)) return 'layer-2 fees of roughly $0.05-0.60 per transaction';
  return 'fees of roughly $0.10-2 per transaction on that chain';
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${n}`;
}

type Playbook = { core: string; second: string; venue: string };

const PLAYBOOKS: Record<string, Playbook> = {
  lending: {
    core: 'Supply USDC and ETH as collateral in the main market, sized so the position stays under 60% of the borrow limit even on a bad day',
    second: 'Borrow a small amount of a second asset against the supply and repay it a few days later, so the account shows both sides of the market',
    venue: 'the supply and borrow markets',
  },
  dex: {
    core: 'Provide liquidity to the busiest stable and ETH pairs, in a tight-but-not-fragile range, and rebalance when the price leaves the range',
    second: 'Route real swaps through the aggregator or front end a few times a week, in sizes a normal trader would use, not dust',
    venue: 'the pools and the swap front end',
  },
  derivatives: {
    core: 'Open small perpetual or options positions with strict size limits, hedged on a second venue, so volume accrues without directional gambling',
    second: 'Use more than one market and more than one order type (limit, stop, post-only) across several weeks, the way an active trader actually behaves',
    venue: 'the order book and the markets list',
  },
  yield: {
    core: 'Deposit a stablecoin or ETH position into the flagship vault and leave it compounding; yield vaults reward balances that stay, not balances that visit',
    second: 'Split a second, smaller deposit across one more vault or strategy so the account holds a portfolio, not a single bet',
    venue: 'the vault list',
  },
  curator: {
    core: 'Allocate into two or three of the curator\u2019s vaults with different risk profiles, keeping the largest share in the most conservative one',
    second: 'Rebalance between vaults once a month as APYs move, and keep the deposit history unbroken across at least two quarters',
    venue: 'the curator\u2019s vault dashboard',
  },
  cdp: {
    core: 'Mint the stablecoin against ETH collateral at a conservative ratio (keep the position above 200% collateralised) and hold or deploy the minted asset',
    second: 'Use the minted stablecoin inside the protocol\u2019s own ecosystem (stability pool, staking or its DEX pairs) so the account is a user, not a minter only',
    venue: 'the vault/mint interface and the stability pool',
  },
  chain: {
    core: 'Bridge a working balance to the chain and hold it there; new chains reward wallets that keep funds and history on-chain, not bridges that pass through',
    second: 'Use three or four native dApps (a DEX, a lending market, an NFT mint) so the wallet builds a real footprint across the chain',
    venue: 'the chain\u2019s bridge and its native dApps',
  },
  staking: {
    core: 'Stake the chain\u2019s native asset or ETH through the protocol and hold the receipt position through at least one full reward cycle',
    second: 'Put the liquid receipt token to work in one lending market or DEX pool, the loop most points programs count twice',
    venue: 'the staking interface',
  },
  generic: {
    core: 'Use the protocol\u2019s main product the way its own documentation describes, with a balance large enough to matter (at least a few hundred dollars)',
    second: 'Add a second, different kind of interaction (a second product line, a governance vote, a referral-free second position) in a later week',
    venue: 'the protocol\u2019s main interface',
  },
};

function playbookFor(category: string | null): Playbook {
  switch (category) {
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
    case 'Interest Rate Derivatives':
      return PLAYBOOKS.lending!;
    case 'Dexs':
    case 'Launchpad':
      return PLAYBOOKS.dex!;
    case 'Derivatives':
    case 'Options':
    case 'Synthetics':
    case 'Prediction Market':
      return PLAYBOOKS.derivatives!;
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
    case 'Basis Trading':
    case 'Liquidity Manager':
    case 'Indexes':
    case 'Algo-Stables':
      return PLAYBOOKS.yield!;
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return PLAYBOOKS.curator!;
    case 'CDP':
    case 'Dual-Token Stablecoin':
    case 'Stablecoin Issuer':
      return PLAYBOOKS.cdp!;
    case 'Chain':
      return PLAYBOOKS.chain!;
    case 'Restaking':
    case 'Staking Pool':
      return PLAYBOOKS.staking!;
    default:
      return PLAYBOOKS.generic!;
  }
}

/** Five concrete steps, written from this protocol's own record. */
export function farmSteps(scored: ScoredProtocol): string[] {
  const p = scored.protocol;
  const book = playbookFor(p.category);
  const mainChain = p.chains[0] ?? 'Ethereum';
  const chainList = p.chains.length > 1 ? `${mainChain} first of its ${p.chains.length} chains` : mainChain;
  const ageText =
    scored.age_days === null
      ? 'DefiLlama gives no listing date for it, so treat its history as short'
      : `tracked by DefiLlama since ${p.listed_at} (${Math.round(scored.age_days / 30.4)} months of record)`;
  const momentumText =
    p.change_7d === null
      ? 'its 7-day TVL change is unreported, so size the position by TVL alone'
      : p.change_7d >= 0
        ? `its TVL grew ${p.change_7d.toFixed(1)}% in the last 7 days, so interest is arriving now`
        : `its TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in the last 7 days, so enter small and add on stabilisation`;
  return [
    `Set up on ${chainList}: fund a fresh wallet with ETH or the chain's gas token plus working capital, budgeting for ${gasNote(mainChain)}. ${p.name} holds ${money(p.tvl_usd)} of TVL and is ${ageText}.`,
    `Core position on ${p.name}: ${book.core}. Reach it through ${book.venue}, and keep the position open rather than round-tripping it in a day.`,
    `Second line of activity: ${book.second}. Space it at least a week after the first deposit so the account ages like a user's, not a script's.`,
    `Keep a weekly cadence for 8-12 weeks: one or two genuine interactions a week, check the protocol's points, quests or leaderboard page each visit, and note that ${momentumText}. Consistent weeks beat one large day almost everywhere points exist.`,
    `Cost and risk: expect roughly $15-60 a month in gas and spreads at a $1,000-5,000 position size, and 20-30 minutes a week. The risks are smart-contract risk and, where positions can be liquidated, liquidation: cap the total at money you can leave untouched until a launch, and withdraw if the contract is paused or its audits are called into question.`,
  ];
}

// --- the board ------------------------------------------------------------------

export interface BuiltBoard {
  rows: BoardRow[];
  scored: ScoredProtocol[];
  calibration: Calibration;
  candidateCount: number;
  liveSetAside: number;
}

export function buildBoard(snapshot: Snapshot): BuiltBoard {
  const calibration = calibrate(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const scored: ScoredProtocol[] = [];
  let liveSetAside = 0;
  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) {
      liveSetAside++;
      continue;
    }
    if (isProductOfTraded(p)) continue;
    scored.push(scoreProtocol(p, snapshot, calibration, watchlist));
  }
  scored.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.protocol.tvl_usd - a.protocol.tvl_usd ||
      a.protocol.slug.localeCompare(b.protocol.slug),
  );
  const rows: BoardRow[] = scored.map((s, i) => ({
    slug: s.protocol.slug,
    name: s.protocol.name,
    rank: i + 1,
    implied_value_usd: s.implied_value_usd,
    farm_steps: farmSteps(s),
  }));
  return { rows, scored, calibration, candidateCount: scored.length, liveSetAside };
}

/** The gate's board rules, checked locally so a bad board never leaves the machine. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100-4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  let allEqual = true;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (!known.has(row.slug)) return `row ${i + 1} names an invented slug: ${row.slug}`;
    if (seen.has(row.slug)) return `slug appears twice: ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `ranks are not exactly 1..N at row ${i + 1}`;
    if (row.implied_value_usd > previous) return `implied value rises at rank ${row.rank}`;
    if (row.implied_value_usd !== rows[0]!.implied_value_usd) allEqual = false;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${row.slug} has a farm step of ${len} characters`;
    }
  }
  if (allEqual) return 'every implied value is the same: the board ranks nothing';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol missing from the board: ${slug}`;
  }
  return null;
}

// --- the dashboard's data ---------------------------------------------------------

export function dataScript(snapshot: Snapshot, built: BuiltBoard): string {
  const bySlug = new Map(built.scored.map((s) => [s.protocol.slug, s]));
  const rows = built.rows.map((row) => {
    const s = bySlug.get(row.slug)!;
    const p = s.protocol;
    return {
      slug: row.slug,
      name: row.name,
      rank: row.rank,
      implied_value_usd: row.implied_value_usd,
      farm_steps: row.farm_steps,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: s.age_days,
      on_watchlist: s.on_watchlist,
      category_multiple: Number(s.category_multiple.toFixed(4)),
      category_peers: s.category_peers,
      growth_factor: Number(s.growth_factor.toFixed(3)),
      maturity_factor: Number(s.maturity_factor.toFixed(3)),
    };
  });
  const payload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocol_count: snapshot.protocols.length,
    watchlist_count: snapshot.watchlist.length,
    candidate_count: built.candidateCount,
    live_set_aside: built.liveSetAside,
    global_multiple: Number(built.calibration.globalMultiple.toFixed(4)),
    calibration_table: built.calibration.table.map((t) => ({
      category: t.category,
      peers: t.peers,
      median: Number(t.median.toFixed(3)),
    })),
    rows,
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}
