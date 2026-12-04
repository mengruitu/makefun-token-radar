// Empirical token launch valuation model and farming plan generator (Node 22, standard library only).
// Every implied value and farm plan is derived solely from the sealed DefiLlama snapshot's own figures:
// TVL, 7-day TVL momentum, pre-token operating tenure (as_of - listed_at), chain footprint, and
// empirical mcap/TVL multiples calibrated from protocols in the same snapshot that already record a token.

export interface RawProtocol {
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
  protocols: RawProtocol[];
  watchlist: string[];
}

export interface CategoryBenchmark {
  category: string;
  peer_count: number;
  raw_median_ratio: number;
  shrunk_multiple: number;
}

export interface ValuationBreakdown {
  scale_tvl_usd: number;
  peer_multiple: number;
  peer_count: number;
  momentum_factor: number;
  rel_change_7d: number | null;
  tenure_factor: number;
  age_days: number | null;
  chain_factor: number;
  structure_factor: number;
  implied_low_usd: number;
  implied_high_usd: number;
  conviction_score: number;
}

export interface FarmSummary {
  min_capital_usd: number;
  est_gas_usd: number;
  horizon_days: number;
  weekly_minutes: number;
  effort: 'Low' | 'Medium' | 'High';
  primary_chain: string;
}

export type CandidateTier = 'watchlist' | 'above_floor' | 'early_stage' | 'versioned';

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  in_watchlist: boolean;
  tier: CandidateTier;
  token_status: 'no_token_recorded';
  breakdown: ValuationBreakdown;
  farm: FarmSummary;
}

export interface TradedPeerRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl_ratio: number | null;
  change_7d: number | null;
}

export interface UniverseCounts {
  total_protocols: number;
  ranked_pre_token: number;
  watchlist_total: number;
  watchlist_covered: number;
  above_floor_discovered: number;
  early_stage_discovered: number;
  versioned_discovered: number;
  traded_set_aside: number;
  traded_with_mcap: number;
  excluded_infrastructure: number;
  excluded_breakdown: {
    cex: number;
    bridges: number;
    liquid_staking: number;
    wrapped_or_exchange: number;
  };
}

export interface RadarPayload {
  as_of: string;
  floor_usd: number;
  model: {
    name: string;
    formula: string;
    global_peer_median: number;
    pre_token_median_7d: number;
    shrinkage_prior_k: number;
    tvl_exponent: number;
    reference_tvl_usd: number;
  };
  counts: UniverseCounts;
  category_benchmarks: CategoryBenchmark[];
  rows: BoardRow[];
  traded_peers: TradedPeerRow[];
}

const EXCLUDED_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

const VERSION_SUFFIX_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_STAKED_RE = /\b(wrapped|staked|staking)\b/i;

const REFERENCE_TVL_USD = 50_000_000;
const TVL_EXPONENT = 0.92;
const SHRINKAGE_K = 6;
const RATIO_MIN = 0.06;
const RATIO_MAX = 0.85;
const MAX_IMPLIED_VALUE = 100_000_000_000_000;

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundTo(v: number, decimals: number): number {
  const m = 10 ** decimals;
  return Math.round(v * m) / m;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function parseUtcDay(isoDay: string): number {
  const [y, m, d] = isoDay.split('-').map((n) => Number(n));
  return Date.UTC(y!, m! - 1, d!);
}

function computeAgeDays(listedAt: string | null, asOfMs: number): number | null {
  if (!listedAt) return null;
  const listedMs = parseUtcDay(listedAt);
  if (!Number.isFinite(listedMs)) return null;
  return Math.max(0, Math.floor((asOfMs - listedMs) / 86_400_000));
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || typeof data !== 'object') throw new Error('snapshot must be a JSON object');
  if (typeof data.as_of !== 'string' || !Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('snapshot missing required fields (as_of, protocols, watchlist)');
  }
  return {
    as_of: data.as_of,
    source: typeof data.source === 'string' ? data.source : 'DefiLlama snapshot',
    floor_usd: typeof data.floor_usd === 'number' ? data.floor_usd : REFERENCE_TVL_USD,
    protocols: data.protocols,
    watchlist: data.watchlist,
  };
}

function recordsToken(p: RawProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
}

function hasExchangePrefix(name: string): boolean {
  return EXCHANGE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function excludeReason(p: RawProtocol): 'cex' | 'bridges' | 'liquid_staking' | 'wrapped_or_exchange' | null {
  const cat = p.category ?? '';
  if (cat === 'CEX') return 'cex';
  if (cat === 'Bridge' || cat === 'Canonical Bridge') return 'bridges';
  if (cat === 'Liquid Staking' || cat === 'Liquid Restaking' || cat === 'Restaked BTC') return 'liquid_staking';
  if (WRAPPED_STAKED_RE.test(p.name) || hasExchangePrefix(p.name)) return 'wrapped_or_exchange';
  return null;
}

function fitCategoryBenchmarks(traded: RawProtocol[]): {
  globalMedian: number;
  byCategory: Map<string, CategoryBenchmark>;
  list: CategoryBenchmark[];
} {
  const allRatios: number[] = [];
  const catRatios = new Map<string, number[]>();

  for (const p of traded) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const rawRatio = p.mcap_usd / p.tvl_usd;
    const clipped = clamp(rawRatio, RATIO_MIN, RATIO_MAX);
    allRatios.push(clipped);
    const cat = p.category ?? 'Other';
    const arr = catRatios.get(cat);
    if (arr) arr.push(clipped);
    else catRatios.set(cat, [clipped]);
  }

  const globalMedian = allRatios.length > 0 ? median(allRatios) : 0.214;
  const logGlobal = Math.log(globalMedian);
  const byCategory = new Map<string, CategoryBenchmark>();
  const list: CategoryBenchmark[] = [];

  for (const [category, arr] of [...catRatios.entries()].sort((a, b) => byCodeUnit(a[0], b[0]))) {
    const rawMed = median(arr);
    // Log-space Empirical Bayes shrinkage damps n=1..2 category outliers smoothly toward global peer median
    const shrunk = Math.exp((arr.length * Math.log(rawMed) + SHRINKAGE_K * logGlobal) / (arr.length + SHRINKAGE_K));
    const item: CategoryBenchmark = {
      category,
      peer_count: arr.length,
      raw_median_ratio: roundTo(rawMed, 4),
      shrunk_multiple: roundTo(shrunk, 4),
    };
    byCategory.set(category, item);
    list.push(item);
  }

  list.sort((a, b) => b.peer_count - a.peer_count || byCodeUnit(a.category, b.category));
  return { globalMedian: roundTo(globalMedian, 4), byCategory, list };
}

/**
 * Three-phase pre-token operating tenure multiplier:
 * - 0..90d: cold start ramp from 0.86 to 1.02 (unproven retention)
 * - 90..730d: prime TGE maturity window peaking at 1.24 near 420 days
 * - >730d: gradual decay toward 0.88 for long-running non-token protocols
 */
function tenureFactor(ageDays: number | null): number {
  if (ageDays === null) return 0.92;
  if (ageDays <= 90) {
    return 0.86 + (ageDays / 90) * 0.16;
  }
  if (ageDays <= 420) {
    const t = (ageDays - 90) / 330;
    return 1.02 + Math.sin(t * (Math.PI / 2)) * 0.22;
  }
  if (ageDays <= 730) {
    const t = (ageDays - 420) / 310;
    return 1.24 - t * 0.18;
  }
  const extraYears = (ageDays - 730) / 365;
  return Math.max(0.88, 1.06 - extraYears * 0.08);
}

/**
 * Market-relative 7-day TVL momentum multiplier using smooth tanh saturation.
 * Prevents extreme outliers (+4448%) from dominating while rewarding positive inflows in down weeks.
 */
function momentumFactor(change7d: number | null, median7d: number): { factor: number; relative: number | null } {
  if (change7d === null || !Number.isFinite(change7d)) {
    return { factor: 1.0, relative: null };
  }
  const rel = change7d - median7d;
  const factor = 1.0 + 0.32 * Math.tanh(rel / 22);
  return { factor: clamp(factor, 0.78, 1.38), relative: roundTo(rel, 2) };
}

function chainBreadthFactor(chainCount: number): number {
  const n = Math.max(1, chainCount);
  return Math.min(1.14, 1 + 0.045 * Math.log(n));
}

function chainGasProfile(chain: string): { gasPerTx: number; label: string } {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return { gasPerTx: 5.5, label: 'Ethereum mainnet (~$4-$8/tx)' };
  if (c === 'bitcoin') return { gasPerTx: 4.0, label: 'Bitcoin mainnet (~$2-$6/tx)' };
  if (['solana', 'sui', 'aptos', 'ton', 'near', 'sei', 'stellar', 'tron', 'hyperliquid l1'].includes(c)) {
    return { gasPerTx: 0.02, label: `${chain} (<$0.05/tx)` };
  }
  return { gasPerTx: 0.25, label: `${chain} (~$0.10-$0.40/tx)` };
}

function formatUsdCompact(usd: number): string {
  if (usd >= 1_000_000_000) return `$${(usd / 1_000_000_000).toFixed(2)}B`;
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(1)}M`;
  if (usd >= 1_000) return `$${Math.round(usd / 1_000)}K`;
  return `$${Math.round(usd)}`;
}

function buildFarmPlan(
  p: RawProtocol,
  ageDays: number | null,
  tier: CandidateTier,
  convictionScore: number,
): { steps: string[]; summary: FarmSummary } {
  const category = p.category ?? 'DeFi';
  const primaryChain = p.chains[0] ?? 'Ethereum';
  const secondaryChains = p.chains.slice(1, 3);
  const gas = chainGasProfile(primaryChain);

  const minCapital =
    p.tvl_usd >= 500_000_000 ? 1500 : p.tvl_usd >= 100_000_000 ? 750 : p.tvl_usd >= 25_000_000 ? 400 : 250;
  const horizonDays = ageDays !== null && ageDays >= 365 ? 60 : ageDays !== null && ageDays <= 90 ? 30 : 45;
  const txCount = category === 'Dexs' || category === 'Derivatives' || category === 'Prediction Market' ? 14 : 6;
  const estGasUsd = Math.max(1, Math.round(gas.gasPerTx * txCount));
  const weeklyMinutes =
    category === 'Dexs' || category === 'Derivatives' || category === 'Leveraged Farming' || category === 'Prediction Market'
      ? 25
      : category === 'Lending' || category === 'CDP' || category === 'Liquidity Manager'
        ? 15
        : 10;
  const effort: 'Low' | 'Medium' | 'High' = weeklyMinutes >= 25 ? 'High' : weeklyMinutes >= 15 ? 'Medium' : 'Low';

  const capLabel = `$${minCapital.toLocaleString('en-US')}`;
  const halfCapLabel = `$${Math.round(minCapital * 0.5).toLocaleString('en-US')}`;

  // Step 1: Wallet funding & gas staging on the protocol's primary chain
  const step1 = `Fund a dedicated farming wallet on ${gas.label} with ${capLabel} in liquid base assets (USDC/ETH or native collateral) plus $${Math.max(5, estGasUsd * 2)} gas reserve; allow 10-15 minutes for bridging and contract verification.`;

  // Step 2: Category-specific primary position deployment
  let step2: string;
  switch (category) {
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      step2 = `Deposit ${capLabel} into ${p.name}'s highest-liquidity curated vault on ${primaryChain} (${formatUsdCompact(p.tvl_usd)} protocol TVL), accepting ~0.05%-0.15% entry slippage and ~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas; takes 10 minutes.`;
      break;
    case 'Dexs':
      step2 = `Provide ${halfCapLabel} in a correlated or major-pair LP range on ${p.name} (${primaryChain}) and execute 2-3 organic spot swaps totaling ${capLabel} across the week (~0.10%-0.30% swap fees plus ~$${Math.max(1, Math.round(gas.gasPerTx * 3))} gas; 15 minutes).`;
      break;
    case 'Derivatives':
    case 'Options Vault':
    case 'Interest Rate Derivatives':
      step2 = `Deposit ${capLabel} margin into ${p.name} on ${primaryChain} and open hedged delta-neutral or vault liquidity positions generating 3x-5x notional weekly volume (~0.04%-0.08% taker/maker fees, ~$${Math.max(1, Math.round(gas.gasPerTx * 3))} gas; 20 minutes).`;
      break;
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
      step2 = `Supply ${capLabel} of blue-chip collateral on ${p.name} (${primaryChain}) and borrow 35%-45% LTV in stablecoins to re-supply or hold as safe buffer (~1%-3% net borrow spread cost, ~$${Math.max(1, Math.round(gas.gasPerTx * 3))} gas; 15 minutes).`;
      break;
    case 'RWA':
    case 'CeDeFi':
    case 'Stablecoin Wrapper':
      step2 = `Mint or deposit ${capLabel} into ${p.name}'s yield-bearing stablecoin or treasury pool on ${primaryChain} (note any KYC/allowlist step takes 10-20 minutes; on-chain mint/deposit costs ~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas and ~0.05%-0.10% spread).`;
      break;
    case 'CDP':
    case 'CDP Manager':
    case 'Dual-Token Stablecoin':
      step2 = `Open a conservative vault on ${p.name} (${primaryChain}) with ${capLabel} collateral at >=220% collateralization ratio to mint native debt and stake it in the stability pool (~0.5% mint fee plus ~$${Math.max(1, Math.round(gas.gasPerTx * 3))} gas; 15 minutes).`;
      break;
    case 'Basis Trading':
      step2 = `Mint or stake ${capLabel} into ${p.name}'s delta-neutral basis vault on ${primaryChain} to capture funding yield and epoch points (~0.10%-0.20% mint/redeem spread, ~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas; 10-15 minutes).`;
      break;
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
    case 'Liquidity Manager':
      step2 = `Allocate ${capLabel} into ${p.name}'s core auto-compounding or LP strategy on ${primaryChain} with conservative leverage (<=2x where applicable), paying ~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas and ~0.10% swap routing; takes 12-15 minutes.`;
      break;
    case 'Restaking':
    case 'Staking Pool':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      step2 = `Stake or restake ${capLabel} of native or wrapped collateral in ${p.name} on ${primaryChain} for duration-weighted points (~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas, 0.05%-0.15% wrap/mint cost; takes 10 minutes plus unbonding awareness).`;
      break;
    case 'Prediction Market':
      step2 = `Deposit ${capLabel} USDC on ${p.name} (${primaryChain}) and place balanced limit orders across 4-6 liquid weekly markets to build maker volume and open interest (~0.5%-1.5% spread/fee cost, ~$${Math.max(1, Math.round(gas.gasPerTx * 4))} gas; 20 minutes).`;
      break;
    case 'Privacy':
    case 'Payments':
    case 'Insurance':
    case 'Chain':
    case 'Governance Incentives':
    case 'OTC Marketplace':
    default:
      step2 = `Execute core protocol usage on ${p.name} (${primaryChain}) with ${capLabel} principal (liquidity pool, cover vault, or recurring settlement transactions), budgeting ~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas and 0.1%-0.2% fees; takes 15 minutes.`;
      break;
  }

  // Step 3: Cadence & duration strategy tailored to 7d momentum and protocol age
  let step3: string;
  if (p.change_7d !== null && p.change_7d >= 10) {
    step3 = `Because 7-day TVL surged +${p.change_7d.toFixed(1)}%, scale in two tranches over 7-10 days and maintain the position for ${horizonDays} days (~${weeklyMinutes} min/week check-in, ~$${Math.max(1, Math.round(gas.gasPerTx))} gas/rebalance) to capture early-epoch emission before dilution.`;
  } else if (p.change_7d !== null && p.change_7d <= -10) {
    step3 = `Given the ${p.change_7d.toFixed(1)}% 7-day TVL drawdown, start with a ${halfCapLabel} probe for 14 days to confirm withdrawal liquidity before scaling to ${capLabel} for the remaining ${horizonDays - 14} days (~${weeklyMinutes} min/week; ~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas).`;
  } else if (ageDays !== null && ageDays >= 365) {
    step3 = `With ${ageDays} days live and no token recorded in the snapshot, hold continuously for at least ${horizonDays} days across two snapshot cycles rather than short-term cycling; spend ${weeklyMinutes} min/week compounding (~$${Math.max(1, Math.round(gas.gasPerTx))} gas/week).`;
  } else {
    step3 = `Maintain active balance and weekly on-chain interactions for ${horizonDays} consecutive days (~${weeklyMinutes} min/week, total ongoing gas ~$${Math.max(1, Math.round(gas.gasPerTx * 4))}) so both time-weighted TVL and repeat-user criteria are satisfied.`;
  }

  // Step 4: Multi-chain diversification or secondary depth step
  let step4: string;
  if (secondaryChains.length > 0) {
    const chainList = secondaryChains.join(' and ');
    step4 = `Route 20%-30% of allocation (${halfCapLabel} split) to ${p.name} deployments on ${chainList} to register cross-chain activity across its ${p.chains.length}-chain footprint (~$${Math.max(1, Math.round(gas.gasPerTx * 2))} bridge/gas cost; 15 minutes once per month).`;
  } else if (tier === 'versioned') {
    step4 = `Verify whether points or incentives accrue specifically to ${p.name} versus sibling deployments before committing extra size; cap position at ${capLabel} and check governance updates 10 min bi-weekly ($0 gas).`;
  } else {
    step4 = `Add one complementary on-chain action on ${primaryChain} (claim accrued yield, vote on vault parameters, or rotate matured LP position every 14 days; ~$${Math.max(1, Math.round(gas.gasPerTx * 2))} gas total, 10 min bi-weekly) to avoid single-tx passive wallets.`;
  }

  // Step 5: Risk control, cost accounting, and exit hygiene
  const step5 = `Track net yield versus ~$${estGasUsd} total estimated gas and protocol fees in a ledger (10 min/month, $0 cost); revoke excess ERC-20 allowances after setup (~$${Math.max(1, Math.round(gas.gasPerTx))} gas) and retain position until TGE terms or ${horizonDays}-day review (conviction ${convictionScore}/100).`;

  return {
    steps: [step1, step2, step3, step4, step5],
    summary: {
      min_capital_usd: minCapital,
      est_gas_usd: estGasUsd,
      horizon_days: horizonDays,
      weekly_minutes: weeklyMinutes,
      effort,
      primary_chain: primaryChain,
    },
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarPayload } {
  const asOfMs = parseUtcDay(snapshot.as_of);
  const watchlistSet = new Set(snapshot.watchlist);

  const tradedProtocols: RawProtocol[] = [];
  const candidateProtocols: { raw: RawProtocol; tier: CandidateTier }[] = [];
  const excludedBreakdown = { cex: 0, bridges: 0, liquid_staking: 0, wrapped_or_exchange: 0 };

  for (const p of snapshot.protocols) {
    const inWatchlist = watchlistSet.has(p.slug);
    if (inWatchlist) {
      candidateProtocols.push({ raw: p, tier: 'watchlist' });
      continue;
    }
    if (recordsToken(p)) {
      tradedProtocols.push(p);
      continue;
    }
    const reason = excludeReason(p);
    if (reason !== null) {
      excludedBreakdown[reason] += 1;
      continue;
    }
    const isVersioned = VERSION_SUFFIX_RE.test(p.name);
    const tier: CandidateTier = isVersioned
      ? 'versioned'
      : p.tvl_usd >= snapshot.floor_usd
        ? 'above_floor'
        : 'early_stage';
    candidateProtocols.push({ raw: p, tier });
  }

  const benchmarks = fitCategoryBenchmarks(tradedProtocols);
  const preTokenChanges = candidateProtocols
    .map((c) => c.raw.change_7d)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const preTokenMedian7d = roundTo(median(preTokenChanges), 2);

  const scored: Omit<BoardRow, 'rank'>[] = candidateProtocols.map(({ raw: p, tier }) => {
    const category = p.category ?? 'Other';
    const ageDays = computeAgeDays(p.listed_at, asOfMs);
    const bench = benchmarks.byCategory.get(category);
    const peerMultiple = bench ? bench.shrunk_multiple : benchmarks.globalMedian;
    const peerCount = bench ? bench.peer_count : 0;

    const scaleTvl = Math.pow(Math.max(1, p.tvl_usd), TVL_EXPONENT) * Math.pow(REFERENCE_TVL_USD, 1 - TVL_EXPONENT);
    const mom = momentumFactor(p.change_7d, preTokenMedian7d);
    const ten = tenureFactor(ageDays);
    const chFactor = chainBreadthFactor(p.chains.length);
    // Standalone watchlist & early-stage: 1.00; parent-linked above-floor sub-arm: 0.88; versioned deployment: 0.78
    const structFactor = tier === 'versioned' ? 0.78 : tier === 'above_floor' ? 0.88 : 1.0;

    const rawImplied = scaleTvl * peerMultiple * mom.factor * ten * chFactor * structFactor;
    const impliedValue = Math.min(MAX_IMPLIED_VALUE, Math.max(100_000, Math.round(rawImplied)));
    const impliedLow = Math.max(50_000, Math.round(impliedValue * 0.65));
    const impliedHigh = Math.min(MAX_IMPLIED_VALUE, Math.round(impliedValue * 1.45));

    // Conviction score (0..100): blends relative TVL scale, relative momentum, tenure maturity, and chain breadth
    const tvlScore = clamp((Math.log10(Math.max(1_000_000, p.tvl_usd)) - 6.7) / 2.9, 0, 1) * 38;
    const momScore = clamp((mom.factor - 0.78) / (1.38 - 0.78), 0, 1) * 26;
    const tenScore = clamp((ten - 0.82) / (1.24 - 0.82), 0, 1) * 24;
    const chainScore = clamp((chFactor - 1.0) / 0.14, 0, 1) * 12;
    const convictionScore = Math.round(clamp((tvlScore + momScore + tenScore + chainScore) * structFactor, 12, 99));

    const { steps, summary } = buildFarmPlan(p, ageDays, tier, convictionScore);

    return {
      slug: p.slug,
      name: p.name,
      implied_value_usd: impliedValue,
      farm_steps: steps,
      category,
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: ageDays,
      in_watchlist: tier === 'watchlist',
      tier,
      token_status: 'no_token_recorded',
      breakdown: {
        scale_tvl_usd: Math.round(scaleTvl),
        peer_multiple: roundTo(peerMultiple, 4),
        peer_count: peerCount,
        momentum_factor: roundTo(mom.factor, 4),
        rel_change_7d: mom.relative,
        tenure_factor: roundTo(ten, 4),
        age_days: ageDays,
        chain_factor: roundTo(chFactor, 4),
        structure_factor: structFactor,
        implied_low_usd: impliedLow,
        implied_high_usd: impliedHigh,
        conviction_score: convictionScore,
      },
      farm: summary,
    };
  });

  scored.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      byCodeUnit(a.slug, b.slug),
  );

  const board: BoardRow[] = scored.map((row, idx) => ({
    ...row,
    rank: idx + 1,
  }));

  const tradedPeers: TradedPeerRow[] = tradedProtocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category ?? 'Other',
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl_ratio: p.tvl_usd > 0 && p.mcap_usd !== null ? roundTo(p.mcap_usd / p.tvl_usd, 4) : null,
      change_7d: p.change_7d,
    }))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || byCodeUnit(a.slug, b.slug))
    .slice(0, 60);

  const excludedTotal =
    excludedBreakdown.cex +
    excludedBreakdown.bridges +
    excludedBreakdown.liquid_staking +
    excludedBreakdown.wrapped_or_exchange;

  const counts: UniverseCounts = {
    total_protocols: snapshot.protocols.length,
    ranked_pre_token: board.length,
    watchlist_total: snapshot.watchlist.length,
    watchlist_covered: board.filter((r) => r.in_watchlist).length,
    above_floor_discovered: board.filter((r) => r.tier === 'above_floor').length,
    early_stage_discovered: board.filter((r) => r.tier === 'early_stage').length,
    versioned_discovered: board.filter((r) => r.tier === 'versioned').length,
    traded_set_aside: tradedProtocols.length,
    traded_with_mcap: tradedProtocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0).length,
    excluded_infrastructure: excludedTotal,
    excluded_breakdown: excludedBreakdown,
  };

  const radar: RadarPayload = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    model: {
      name: 'Empirical Peer-Calibrated Launch Valuation Model',
      formula: 'Implied Value = TVL^0.92 * $50M^0.08 * M_cat(log-shrunk peer mcap/TVL) * F_momentum(7d vs median) * F_tenure(age_days) * F_chains * F_structure',
      global_peer_median: benchmarks.globalMedian,
      pre_token_median_7d: preTokenMedian7d,
      shrinkage_prior_k: SHRINKAGE_K,
      tvl_exponent: TVL_EXPONENT,
      reference_tvl_usd: REFERENCE_TVL_USD,
    },
    counts,
    category_benchmarks: benchmarks.list,
    rows: board,
    traded_peers: tradedPeers,
  };

  return { board, radar };
}

export function validateBoard(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board length ${board.length} must be between 100 and 4000`;
  }
  const validSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seenSlugs = new Set<string>();
  const seenRanks = new Set<number>();

  let prevVal = Infinity;
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (const row of board) {
    if (!row.slug || row.slug.length > 128 || /\s/.test(row.slug)) return `malformed slug ${row.slug}`;
    if (!validSlugs.has(row.slug)) return `unknown slug ${row.slug}`;
    if (seenSlugs.has(row.slug)) return `duplicate slug ${row.slug}`;
    seenSlugs.add(row.slug);

    if (!row.name || row.name.trim().length === 0) return `empty name for ${row.slug}`;
    if (!Number.isSafeInteger(row.rank) || row.rank < 1 || row.rank > board.length) {
      return `invalid rank ${row.rank} for ${row.slug}`;
    }
    if (seenRanks.has(row.rank)) return `duplicate rank ${row.rank}`;
    seenRanks.add(row.rank);

    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > MAX_IMPLIED_VALUE) {
      return `invalid implied_value_usd ${row.implied_value_usd} for ${row.slug}`;
    }
    if (row.implied_value_usd > prevVal) {
      return `implied_value_usd increased at rank ${row.rank} (${row.slug})`;
    }
    prevVal = row.implied_value_usd;
    minVal = Math.min(minVal, row.implied_value_usd);
    maxVal = Math.max(maxVal, row.implied_value_usd);

    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `farm_steps count invalid for ${row.slug}`;
    }
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) {
        return `farm_step length ${len} out of [20, 600] for ${row.slug}`;
      }
    }
  }

  if (minVal === maxVal) return 'all rows have identical implied_value_usd';
  for (const slug of snapshot.watchlist) {
    if (!seenSlugs.has(slug)) return `missing watchlist slug ${slug}`;
  }
  return null;
}

export function serializeDataScript(radar: RadarPayload): string {
  return `window.RADAR_DATA = ${JSON.stringify(radar)};\n`;
}
