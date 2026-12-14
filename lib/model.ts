type Protocol = {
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
};

type Snapshot = {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
};

const screen = {
  categories: ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'],
  words: ['wrapped', 'staked', 'staking'],
  prefixes: ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'],
};
const productCategories = new Set(screen.categories);
const versionMarker = /\s(?:v\d+(?:\.\d+)?|\d+\.\d+)$/i;
const productWord = new RegExp(`\\b(?:${screen.words.join('|')})\\b`, 'i');
const exchangePrefix = new RegExp(`^(?:${screen.prefixes.join('|')})`, 'i');
const day = 86_400_000;
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const sigmoid = (score: number) => 1 / (1 + Math.exp(-score));
const roundMoney = (value: number) => Math.round(value * 100) / 100;
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const categoryName = (protocol: Protocol) => protocol.category ?? 'Uncategorized';

const assumption = {
  baseRate: 0.25,
  peerWeight: 10,
  peerClipLow: 0.05,
  peerClipHigh: 0.95,
  fdvFloor: 1_000_000,
  fdvCap: 2_000_000_000,
  allocation: 0.075,
  capture: 0.00002,
  timeRate: 15,
  capitalRate: 0.05,
  days: 30,
};

// Coefficients are log-odds scenario weights chosen before looking at AUC.
// TVL +0.40 per decade represents scale and distribution capacity.
// Momentum +0.28 per 25 percentage points represents recent usage upside.
// Age +0.24 per natural log measures maturity on a moderated time scale.
// Chains +0.16 per natural log represents distribution with diminishing returns.
// Category priors are judgment-based and use no live-token outcomes.
// Watchlist +0.45 encodes the house screen, which selects protocols recording no token.
const coefficients = { tvl: 0.40, momentum: 0.28, age: 0.24, chains: 0.16, watchlist: 0.45 };
const categoryPriors = [
  { value: 0.25, categories: ['Dexs', 'Lending', 'Derivatives', 'Prediction Market', 'Chain', 'CDP'], why: 'Recurring user activity can give a token a governance or incentive role.' },
  { value: -0.35, categories: ['RWA', 'Risk Curators', 'Onchain Capital Allocator', 'CeDeFi', 'CEX', 'Canonical Bridge', 'Crypto Card Issuer'], why: 'Mandates, access restrictions or existing distribution rails can reduce the incentive for a new token.' },
];

const gasTiers = [
  { label: 'Low-fee networks', chains: ['Arbitrum', 'Base', 'Optimism', 'Solana', 'Polygon', 'Sui', 'Aptos', 'Stellar', 'Unichain', 'Linea', 'Scroll', 'Mantle', 'zkSync Era', 'Starknet', 'Monad', 'Sonic', 'Celo', 'Sei', 'Ink', 'World Chain', 'Avalanche', 'Binance', 'Tron', 'Near', 'Hyperliquid L1'], gas: 0.50 },
  { label: 'Other listed networks', chains: [], gas: 2 },
  { label: 'Bitcoin', chains: ['Bitcoin'], gas: 4 },
  { label: 'Ethereum mainnet', chains: ['Ethereum'], gas: 6 },
];

// Each budget covers opening, one meaningful follow-up, and exit. Capital is
// exposure. Cost comprises gas, modeled venue fees, time and carry on capital.
const farmProfiles = [
  {
    label: 'DEX liquidity', categories: ['Dexs', 'Liquidity Manager'], capital: 250, actions: 4, minutes: 35, fee: 2,
    enter: 'Provide liquidity to a liquid, established pool using a balanced pair. Review pool fees, price range and impermanent loss before depositing.',
    follow: 'Revisit the pool weekly, record liquidity-days and accrued fees, and adjust the position once if it falls out of range.',
    exit: 'Remove liquidity and reconcile both assets, execution fees and any impermanent loss.',
  },
  {
    label: 'Lending', categories: ['Lending', 'Uncollateralized Lending', 'Collateral Markets'], capital: 250, actions: 3, minutes: 30, fee: 0,
    enter: 'Supply an accepted stablecoin to a liquid lending market after checking utilization, caps and withdrawal liquidity. Keep borrowing disabled for this budget.',
    follow: 'Check market utilization and withdrawal capacity weekly, and log supply-days or any published lender points.',
    exit: 'Withdraw the supply after checking available liquidity and reconcile principal and interest.',
  },
  {
    label: 'Trading and derivatives', categories: ['Derivatives', 'Interest Rate Derivatives', 'Basis Trading', 'Prediction Market', 'OTC Marketplace'], capital: 200, actions: 5, minutes: 45, fee: 4,
    enter: 'Fund an eligible account and open one small, liquid position for genuine trading use. Use minimal leverage, or none where supported, and check the venue minimum and fee schedule.',
    follow: 'Record genuine volume, fees and funding or settlement terms. Review open risk weekly and close early if exposure exceeds your budget.',
    exit: 'Close or settle the position, withdraw available collateral and reconcile trading, funding and settlement costs.',
  },
  {
    label: 'Vaults and yield', categories: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Leveraged Farming', 'Farm', 'CeDeFi', 'Indexes'], capital: 250, actions: 3, minutes: 35, fee: 1,
    enter: 'Locate a public vault or strategy attributed to the protocol and deposit into an eligible liquid market with no added leverage. Check the curator mandate, underlying exposures and redemption terms.',
    follow: 'Track deposit-days and check strategy changes, liquidity and any published points weekly. Verify that the vault credits activity to this protocol.',
    exit: 'Request redemption, allow for any queue, and reconcile shares, principal and realized fees.',
  },
  {
    label: 'Stablecoin and collateral', categories: ['CDP', 'CDP Manager', 'Dual-Token Stablecoin', 'Stablecoin Wrapper'], capital: 300, actions: 5, minutes: 45, fee: 3,
    enter: 'Use an eligible mint or wrapper route where public. If opening a debt position, keep collateral at least twice the required minimum and hold the minted asset for repayment.',
    follow: 'Review collateralization, peg and redemption capacity weekly. Log mint or wrapper activity and close early if the collateral buffer falls.',
    exit: 'Repay all outstanding debt or redeem the wrapper and recover available collateral after fees.',
  },
  {
    label: 'RWA subscriptions', categories: ['RWA'], capital: 300, actions: 3, minutes: 45, fee: 2,
    enter: 'Check jurisdiction, access, minimum subscription and redemption timing. Subscribe to a public eligible product only if the quoted minimum and terms fit the budget.',
    follow: 'Track holding days, issuer updates and redemption windows. Record only rewards or activity credits the issuer publishes.',
    exit: 'Request redemption at the first eligible window and reconcile realized fees and any unsettled balance.',
  },
  {
    label: 'Staking and BTC products', categories: ['Staking Pool', 'Restaking', 'Anchor BTC', 'Decentralized BTC'], capital: 250, actions: 4, minutes: 40, fee: 3,
    enter: 'Check the supported staking, delegation or BTC deposit route, its custody and any unbonding delay. Use the smallest eligible position inside the budget.',
    follow: 'Check position health and any published activity credits weekly. Track slashing, custody and exit risk while funds are committed.',
    exit: 'Initiate unstaking or redemption when eligible and reconcile available principal after unbonding.',
  },
  {
    label: 'Transfers and network use', categories: ['Chain', 'Cross Chain Bridge', 'Payments', 'Crypto Card Issuer'], capital: 150, actions: 5, minutes: 40, fee: 5,
    enter: 'Verify an official public route and test a small transfer, bridge or payment to a supported destination you control or genuinely intend to pay.',
    follow: 'Confirm settlement and use an eligible application or payment flow once more for a genuine purpose. Log transfer IDs and quoted fees.',
    exit: 'Withdraw unspent funds over a supported route and reconcile transfer, destination and venue fees.',
  },
  {
    label: 'Cover and governance', categories: ['Insurance', 'Governance Incentives'], capital: 150, actions: 3, minutes: 35, fee: 4,
    enter: 'Check whether public cover or a governance incentive market is available. Use only a small, relevant cover quote or eligible delegation action inside the budget.',
    follow: 'Record coverage terms or delegation activity and check status and any published participation criteria weekly.',
    exit: 'Close any redeemable position and account for premiums or participation fees already spent.',
  },
  {
    label: 'Other public products', categories: [], capital: 150, actions: 3, minutes: 30, fee: 2,
    enter: 'Identify a public product with a documented minimum and exit route. Test the smallest supported deposit or transaction within the budget.',
    follow: 'Check the official activity or points record weekly and keep a log of deposits, withdrawals and fees.',
    exit: 'Withdraw any liquid balance through the documented route and reconcile venue and network fees.',
  },
];

export function parseSnapshot(text: string): Snapshot {
  const parsed = JSON.parse(text) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols) || !Array.isArray(parsed.watchlist) ||
      !Number.isFinite(Date.parse(parsed.as_of)) || !Number.isFinite(parsed.floor_usd)) {
    throw new Error('Snapshot is missing protocols, watchlist, a valid date or a TVL floor.');
  }
  const slugs = new Set<string>();
  for (const row of parsed.protocols) {
    if (!row || typeof row.slug !== 'string' || !row.slug || /\s/.test(row.slug) || slugs.has(row.slug) ||
        typeof row.name !== 'string' || !row.name.trim() || !Array.isArray(row.chains) ||
        !row.chains.every(chain => typeof chain === 'string' && chain.trim()) ||
        !Number.isFinite(row.tvl_usd) || row.tvl_usd <= 0) {
      throw new Error(`Invalid or repeated protocol in snapshot: ${row?.slug}`);
    }
    slugs.add(row.slug);
  }
  if (!parsed.watchlist.every(slug => slugs.has(slug))) {
    throw new Error('Snapshot watchlist contains a slug absent from protocols.');
  }
  return parsed;
}

function classify(row: Protocol) {
  if (row.gecko_id || row.symbol) {
    return { disposition: 'live', reason: 'CoinGecko ID or ticker recorded' } as const;
  }
  const marker = row.name.match(versionMarker);
  if (marker) {
    return { disposition: 'versioned', reason: `Trailing deployment marker ${marker[0].trim()}` } as const;
  }
  const word = row.name.match(productWord);
  const prefix = row.name.match(exchangePrefix);
  if (row.category && productCategories.has(row.category)) {
    return { disposition: 'product', reason: `Product category · ${row.category}` } as const;
  }
  if (word) return { disposition: 'product', reason: `Product word · ${word[0]}` } as const;
  if (prefix) return { disposition: 'product', reason: `Exchange prefix · ${prefix[0]}` } as const;
  return { disposition: 'ranked', reason: 'Records no token and passes the observable deployment and product screens' } as const;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantile(sorted: number[], percentile: number) {
  const index = percentile * (sorted.length - 1);
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}

function peerModel(live: Protocol[]) {
  const groups = new Map<string, number[]>();
  const ratios: number[] = [];
  for (const row of live) {
    if (row.mcap_usd == null || !Number.isFinite(row.mcap_usd) || row.mcap_usd <= 0) continue;
    const ratio = row.mcap_usd / row.tvl_usd;
    const category = categoryName(row);
    const peers = groups.get(category) ?? [];
    peers.push(ratio);
    groups.set(category, peers);
    ratios.push(ratio);
  }
  if (!ratios.length) throw new Error('No live-token records with usable market cap and TVL.');
  ratios.sort((a, b) => a - b);
  const global = median(ratios);
  // Shrinkage alone left a single 400× ratio large enough to drive a
  // candidate to the FDV cap. Bound peer ratios to the global 5th–95th
  // percentiles before computing category medians to limit such leverage.
  const lower = quantile(ratios, assumption.peerClipLow);
  const upper = quantile(ratios, assumption.peerClipHigh);
  return {
    n: ratios.length,
    global,
    lower,
    upper,
    estimate(row: Protocol) {
      const peers = groups.get(categoryName(row)) ?? [];
      const n = peers.length;
      const local = n ? median(peers.map(ratio => clamp(ratio, lower, upper))) : null;
      const ratio = (n * (local ?? global) + assumption.peerWeight * global) / (n + assumption.peerWeight);
      return { n, local, global, ratio, fdv: Math.round(clamp(ratio * row.tvl_usd, assumption.fdvFloor, assumption.fdvCap)) };
    },
  };
}

function features(row: Protocol, asOf: number, watchlist: Set<string>) {
  const tvl = Math.log10(clamp(row.tvl_usd, 5_000_000, 5_000_000_000) / 50_000_000);
  const isMomentumKnown = row.change_7d != null && Number.isFinite(row.change_7d);
  const momentum = clamp(isMomentumKnown ? row.change_7d! : 0, -25, 25);
  const date = row.listed_at ? Date.parse(row.listed_at) : NaN;
  const age = Number.isFinite(date) ? clamp(Math.floor((asOf - date) / day), 0, 1825) : 365;
  const count = new Set(row.chains).size;
  const category = categoryName(row);
  const prior = categoryPriors.find(group => group.categories.includes(category))?.value ?? 0;
  const watched = watchlist.has(row.slug);
  return [
    { name: 'TVL', input: `${tvl.toFixed(2)} log₁₀ units from $50M`, value: coefficients.tvl * tvl },
    { name: '7-day TVL change', input: isMomentumKnown ? `${momentum}% after clipping` : 'Missing · 0% imputed', value: coefficients.momentum * momentum / 25 },
    { name: 'Time since listing', input: Number.isFinite(date) ? `${age} days after clipping` : 'Missing · 365 days imputed', value: coefficients.age * Math.log((age + 90) / 455) },
    { name: 'Chain footprint', input: `${count} listed · ${clamp(count, 1, 8)} scored`, value: coefficients.chains * Math.log(clamp(count, 1, 8)) },
    { name: 'Category prior', input: category, value: prior },
    { name: 'House watchlist', input: watched ? 'On watchlist' : 'Outside watchlist', value: watched ? coefficients.watchlist : 0 },
  ];
}

function calibrate(offsets: number[]) {
  let low = -100;
  let high = 100;
  for (let iteration = 0; iteration < 70; iteration++) {
    const middle = (low + high) / 2;
    const mean = offsets.reduce((sum, value) => sum + sigmoid(middle + value), 0) / offsets.length;
    if (mean < assumption.baseRate) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

// Pairwise AUC counts ties as half a win. Cross-sectional labels describe
// token recording today and supply no 12-month launch outcomes or training data.
function separationAuc(rows: { live: boolean; probability: number }[]) {
  const positives = rows.filter(row => row.live);
  const negatives = rows.filter(row => !row.live);
  if (!positives.length || !negatives.length) return null;
  let wins = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive.probability > negative.probability) wins++;
      if (positive.probability === negative.probability) wins += 0.5;
    }
  }
  return wins / (positives.length * negatives.length);
}

function farmPlan(row: Protocol, expected: number) {
  const profile = farmProfiles.find(item => item.categories.includes(categoryName(row))) ?? farmProfiles.at(-1)!;
  const options = [...new Set(row.chains)].map(chain => ({
    chain,
    tier: gasTiers.find(item => item.chains.includes(chain)) ?? gasTiers[1],
  }));
  options.sort((a, b) => a.tier.gas - b.tier.gas || byText(a.chain, b.chain));
  const chain = options[0]?.chain ?? 'Unspecified network';
  const gas = roundMoney(profile.actions * (options[0]?.tier.gas ?? gasTiers[1].gas));
  const time = roundMoney(profile.minutes / 60 * assumption.timeRate);
  const carry = roundMoney(profile.capital * assumption.capitalRate * assumption.days / 365);
  const cost = roundMoney(gas + time + carry + profile.fee);
  const net = roundMoney(expected - cost);
  const steps = [
    `Start on ${chain}, the lowest modeled gas option among listed networks. Check the official app for public access, the route, eligibility and live fees. Follow a published points program only if eligible. Skip if the route or budget is unavailable.`,
    `On ${chain}, budget ${money.format(profile.capital)} deployable capital. ${profile.enter}`,
    `Over ${assumption.days} days, allow ${profile.minutes} minutes of active time total. ${profile.follow}`,
    `Plan exit on ${chain}. ${profile.exit} Budget ${profile.actions} transaction actions, ${money.format(gas)} gas and ${money.format(profile.fee)} venue or route fees in total.`,
    `Expected airdrop ${money.format(expected)}. Estimated cost ${money.format(cost)} including gas, venue fees, ${money.format(time)} time and ${money.format(carry)} capital carry. Net expected value ${money.format(net)}. Capital remains exposed to loss and access or payout may be zero.`,
  ];
  return { chain, gas, time, carry, cost, net, steps, minutes: profile.minutes, capital: profile.capital, actions: profile.actions, fee: profile.fee };
}

export function buildRadar(snapshot: Snapshot) {
  const watchlist = new Set(snapshot.watchlist);
  const asOf = Date.parse(snapshot.as_of);
  const records = snapshot.protocols.map(protocol => {
    const classification = classify(protocol);
    const terms = features(protocol, asOf, watchlist);
    const offset = terms.reduce((sum, term) => sum + term.value, 0);
    return { protocol, ...classification, terms, offset };
  });
  const candidates = records.filter(row => row.disposition === 'ranked');
  const intercept = calibrate(candidates.map(row => row.offset));
  const peers = peerModel(records.filter(row => row.disposition === 'live').map(row => row.protocol));
  const ranked = candidates.map(record => {
    const p = record.protocol;
    const probability = sigmoid(intercept + record.offset);
    const valuation = peers.estimate(p);
    const expected = roundMoney(probability * valuation.fdv * assumption.allocation * assumption.capture);
    const plan = farmPlan(p, expected);
    return {
      slug: p.slug, name: p.name, rank: 0, category: categoryName(p), chains: p.chains, tvl_usd: p.tvl_usd,
      watchlist: watchlist.has(p.slug), disposition: record.disposition, reason: record.reason,
      launch_probability: probability, implied_value_usd: valuation.fdv, expected_airdrop_usd: expected,
      farm_cost_usd: plan.cost, net_expected_value_usd: plan.net, ev_per_cost: expected / plan.cost,
      farm_steps: plan.steps, farm_chain: plan.chain, capital_usd: plan.capital, gas_usd: plan.gas, fee_usd: plan.fee,
      time_minutes: plan.minutes, time_cost_usd: plan.time, capital_carry_usd: plan.carry, actions: plan.actions,
      valuation, probability_terms: record.terms,
    };
  });
  ranked.sort((a, b) => b.implied_value_usd - a.implied_value_usd ||
    b.net_expected_value_usd - a.net_expected_value_usd || byText(a.slug, b.slug));
  const rows = ranked.map((row, i) => ({ ...row, rank: i + 1 }));
  const dispositions = [
    { key: 'live', label: 'Live token recorded' },
    { key: 'versioned', label: 'Versioned deployments' },
    { key: 'product', label: 'Wrapped, staked, bridged or exchange products' },
    { key: 'ranked', label: 'Ranked pre-token candidates' },
  ].map(group => ({ ...group, count: records.filter(row => row.disposition === group.key).length }));
  const setAsides = records.filter(row => row.disposition === 'versioned' || row.disposition === 'product')
    .map(({ protocol, disposition, reason }) => ({ slug: protocol.slug, name: protocol.name, category: categoryName(protocol), disposition, reason }))
    .sort((a, b) => byText(a.name, b.name) || byText(a.slug, b.slug));
  const meanFor = (watched: boolean) => {
    const group = rows.filter(row => row.watchlist === watched);
    return { count: group.length, mean: group.length ? group.reduce((sum, row) => sum + row.launch_probability, 0) / group.length : null };
  };
  const validation = {
    auc: separationAuc(records.map(row => ({ live: row.disposition === 'live', probability: sigmoid(intercept + row.offset) }))),
    aucWithoutWatchlist: separationAuc(records.map(row => ({
      live: row.disposition === 'live',
      probability: sigmoid(intercept + row.offset - (watchlist.has(row.protocol.slug) ? coefficients.watchlist : 0)),
    }))),
    watchlist: meanFor(true),
    other: meanFor(false),
  };
  const accounting = {
    total: records.length, dispositions, setAsides,
    atFloor: rows.filter(row => row.tvl_usd >= snapshot.floor_usd).length,
    belowFloor: rows.filter(row => row.tvl_usd < snapshot.floor_usd).length,
  };
  const board = { rows, snapshot_date: snapshot.as_of };
  validateBoard(board, snapshot, candidates.map(row => row.protocol.slug));
  const dashboard = {
    rows, accounting, validation, intercept, assumption, coefficients, categoryPriors, gasTiers, screen,
    farmProfiles: farmProfiles.map(({ label, categories, capital, actions, minutes, fee }) => ({ label, categories, capital, actions, minutes, fee })),
    snapshot: { date: snapshot.as_of, floor: snapshot.floor_usd, source: 'DefiLlama frozen protocol snapshot' },
    peers: { n: peers.n, global: peers.global, lower: peers.lower, upper: peers.upper },
  };
  return { board, dashboard };
}

function validateBoard(board: { rows: { slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[] }[] }, snapshot: Snapshot, candidateSlugs: string[]) {
  const { rows } = board;
  if (rows.length < 100 || rows.length > 4000 || rows.length !== candidateSlugs.length) {
    throw new Error(`Invalid or incomplete board row count: ${rows.length}`);
  }
  const input = new Set(snapshot.protocols.map(row => row.slug));
  const candidates = new Set(candidateSlugs);
  const seen = new Set<string>();
  const values = new Set<number>();
  for (const [index, row] of rows.entries()) {
    if (!input.has(row.slug) || !candidates.has(row.slug) || seen.has(row.slug) || /\s/.test(row.slug) || row.slug.length > 128 ||
        !row.name.trim() || row.rank !== index + 1 || !Number.isSafeInteger(row.implied_value_usd) ||
        row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000 ||
        row.farm_steps.length < 3 || row.farm_steps.length > 12 ||
        row.farm_steps.some(step => typeof step !== 'string' || step.trim().length < 20 || step.trim().length > 600)) {
      throw new Error(`Invalid board row: ${row.slug}`);
    }
    if (index > 0 && row.implied_value_usd > rows[index - 1].implied_value_usd) {
      throw new Error(`Implied FDV increases at rank ${row.rank}: ${row.slug}`);
    }
    seen.add(row.slug);
    values.add(row.implied_value_usd);
  }
  if (!snapshot.watchlist.every(slug => seen.has(slug))) {
    throw new Error('Board is missing a house watchlist protocol.');
  }
  if (values.size < 2 || Buffer.byteLength(JSON.stringify(board) + '\n') > 8 * 1024 * 1024) {
    throw new Error('Board values must vary and serialized board must fit within 8 MiB.');
  }
}
