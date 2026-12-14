/*
 * Token Radar v2. Every snapshot record takes one disposition in this order:
 * token identifier, trailing deployment marker, product screen, candidate.
 * Bound usable live peer market-cap/TVL ratios at the global 5th and 95th
 * percentiles. Category medians shrink toward the global median with 10
 * global pseudo-observations. FDV is bounded at $1M–$2B.
 * Logistic score weights (log-odds): 0.40 per TVL decade from $50M for scale,
 * 0.28 per 25 pp of weekly growth for usage, 0.24 × ln((age + 90)/455) for
 * maturity, 0.16 × ln(chain count) for reach, and +0.45 for the house watchlist.
 * Category judgment priors are +0.25 for user-driven token utility, −0.35 for
 * constrained mandates or rails, and 0 elsewhere. The intercept makes candidate
 * mean P equal 25%, a scenario assumption with no future launch observations.
 * AUC is a same-snapshot separation check. Watchlist construction uses the
 * token-recording label, so the check is partly entangled with the house screen.
 * Gross EV = P × FDV × 7.5% community allocation × 0.002% per-farmer capture.
 * Net EV subtracts gas, fee, time and carry, with deployed capital shown separately.
 * Board rank uses descending implied FDV, with ties broken by net EV then slug.
 * Remain offline: only the local stylesheet and generated ../data.js are used.
 */
'use strict';

const data = window.RADAR_DATA;
const get = id => document.getElementById(id);
const integer = new Intl.NumberFormat('en-US');
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const pct = (value, digits = 1) => value == null ? '—' : `${(value * 100).toFixed(digits)}%`;
const fixed = (value, digits = 3) => value == null ? '—' : value.toFixed(digits);
const sign = value => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(3)}`;
const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const positive = value => value >= 0 ? 'positive' : 'negative';
const filters = ['search', 'category', 'chain', 'min-tvl', 'watchlist'];
const viewNames = ['board', 'detail', 'method', 'accounting'];
let sortKey = 'rank';
let direction = 1;
let lastProtocol = null;

function show(view, moveFocus = true) {
  for (const name of viewNames) get(name).hidden = name !== view;
  for (const button of document.querySelectorAll('[data-view]')) {
    const active = button.dataset.view === view || (button.dataset.view === 'board' && view === 'detail');
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (!moveFocus) return;
  const heading = get(view).querySelector('h2');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  window.scrollTo(0, 0);
}

function fillFilters() {
  const options = [
    ['category', new Set(data.rows.map(row => row.category))],
    ['chain', new Set(data.rows.flatMap(row => row.chains))],
  ];
  for (const [id, entries] of options) {
    for (const value of [...entries].sort((a, b) => a.localeCompare(b))) get(id).add(new Option(value, value));
  }
}

function renderBoard() {
  const search = get('search').value.trim().toLocaleLowerCase();
  const category = get('category').value;
  const chain = get('chain').value;
  const floor = Number(get('min-tvl').value);
  const watched = get('watchlist').checked;
  const rows = data.rows.filter(row => row.name.toLocaleLowerCase().includes(search) &&
    (!category || row.category === category) && (!chain || row.chains.includes(chain)) &&
    row.tvl_usd >= floor && (!watched || row.watchlist));
  rows.sort((a, b) => direction * (a[sortKey] - b[sortKey]) || a.rank - b.rank);
  get('result-count').textContent = `${integer.format(rows.length)} of ${integer.format(data.rows.length)} candidates`;
  for (const th of document.querySelectorAll('th[data-key]')) {
    if (th.dataset.key === sortKey) th.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  }
  get('ranked-rows').innerHTML = rows.length ? rows.map(row => {
    const chains = [row.farm_chain, ...row.chains.filter(chain => chain !== row.farm_chain)];
    const chainText = row.chains.length ? `${esc(chains[0])}${row.chains.length > 1 ? ` <span class="extra">+${row.chains.length - 1}</span>` : ''}` : '—';
    return `<tr data-slug="${esc(row.slug)}">
      <td class="rank num">${String(row.rank).padStart(2, '0')}</td>
      <th scope="row"><button type="button" class="protocol">${esc(row.name)}</button>${row.watchlist ? '<span class="watch-dot" title="House watchlist" aria-label="House watchlist"></span>' : ''}</th>
      <td class="category-cell">${esc(row.category)}</td><td class="chain-cell" title="${esc(row.chains.join(', '))}">${chainText}</td>
      <td class="num" title="${dollars.format(row.tvl_usd)}">${compact.format(row.tvl_usd)}</td>
      <td class="num"><span class="prob"><span class="prob-bar" aria-hidden="true"><i style="width:${row.launch_probability * 100}%"></i></span>${pct(row.launch_probability)}</span></td>
      <td class="num" title="${dollars.format(row.implied_value_usd)}">${compact.format(row.implied_value_usd)}</td>
      <td class="num">${dollars.format(row.farm_cost_usd)}</td>
      <td class="num net ${positive(row.net_expected_value_usd)}">${dollars.format(row.net_expected_value_usd)}</td>
      <td class="num ratio">${fixed(row.ev_per_cost, 2)}×</td>
    </tr>`;
  }).join('') : '<tr><td class="empty" colspan="10">No candidates match these filters.</td></tr>';
}

function renderSummary() {
  const { accounting, snapshot } = data;
  get('snapshot-date').dateTime = snapshot.date;
  get('snapshot-date').textContent = snapshot.date;
  const setAside = accounting.setAsides.length;
  const live = accounting.dispositions.find(group => group.key === 'live').count;
  const ranked = accounting.dispositions.find(group => group.key === 'ranked').count;
  const blocks = [
    ['Snapshot protocols', accounting.total, 'total'],
    ['Live token recorded', live, 'live'],
    ['Set aside', setAside, 'muted'],
    ['Ranked candidates', ranked, 'active'],
  ];
  get('summary').innerHTML = blocks.map(([label, count, style], i) =>
    `${i ? `<span class="operator" aria-hidden="true">${i === 1 ? '=' : '+'}</span>` : ''}<div class="summary-item ${style}"><strong>${integer.format(count)}</strong><span>${label}</span></div>`).join('');
}

function renderDetail(row, moveFocus = true) {
  lastProtocol = row.slug;
  const { assumption, intercept } = data;
  const ratio = row.valuation;
  const detail = get('detail');
  detail.innerHTML = `
    <button class="back" type="button" id="back">← Ranked board</button>
    <div class="heading detail-heading"><div><h2 id="detail-title">${esc(row.name)}</h2>
      <p>Rank ${row.rank} · ${esc(row.category)} · ${esc(row.chains.join(', ') || 'Network unspecified')}${row.watchlist ? ' · House watchlist' : ''}</p></div>
      <span class="count">Ranked pre-token candidate</span>
    </div>
    <div class="detail-metrics">
      <div><span>12-month launch P</span><strong>${pct(row.launch_probability)}</strong></div>
      <div><span>Implied FDV</span><strong title="${dollars.format(row.implied_value_usd)}">${compact.format(row.implied_value_usd)}</strong></div>
      <div><span>Expected airdrop</span><strong>${dollars.format(row.expected_airdrop_usd)}</strong></div>
      <div><span>Farm cost</span><strong>${dollars.format(row.farm_cost_usd)}</strong></div>
      <div><span>Net expected value</span><strong class="${positive(row.net_expected_value_usd)}">${dollars.format(row.net_expected_value_usd)}</strong></div>
    </div>
    <div class="detail-grid">
      <article class="panel plan">
        <h3>${assumption.days}-day farm plan</h3>
        <p class="subline">${esc(row.farm_chain)} · ${dollars.format(row.capital_usd)} capital · ${row.time_minutes} min active time · ${row.actions} actions</p>
        <ol>${row.farm_steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>
      </article>
      <article class="panel breakdown">
        <h3>Launch probability breakdown</h3>
        <p class="subline">Intercept ${sign(intercept)} · Contributions in log-odds</p>
        <dl>${row.probability_terms.map(term => `<div><dt><strong>${esc(term.name)}</strong><span>${esc(term.input)}</span></dt><dd>${sign(term.value)}</dd></div>`).join('')}</dl>
        <p class="formula">${pct(row.launch_probability, 3)} × ${dollars.format(row.implied_value_usd)} × ${pct(assumption.allocation)} × ${pct(assumption.capture, 3)} ≈ <strong>${dollars.format(row.expected_airdrop_usd)}</strong></p>
        <p class="formula">${dollars.format(row.expected_airdrop_usd)} − ${dollars.format(row.farm_cost_usd)} = <strong>${dollars.format(row.net_expected_value_usd)}</strong> net · ${fixed(row.ev_per_cost, 2)}× gross EV / cost</p>
        <p class="note">FDV uses ${integer.format(ratio.n)} category peers. Shrunk multiple ${fixed(ratio.ratio)}× on ${dollars.format(row.tvl_usd)} TVL, within the model floor and cap.</p>
      </article>
    </div>
    <p class="disposition"><strong>Classification.</strong> ${esc(row.reason)}.</p>`;
  get('back').addEventListener('click', () => {
    show('board', false);
    const link = [...get('ranked-rows').querySelectorAll('tr')].find(tr => tr.dataset.slug === lastProtocol)?.querySelector('button');
    link?.focus();
  });
  show('detail', moveFocus);
}

function renderMethod() {
  const { accounting, assumption, categoryPriors, coefficients, gasTiers, farmProfiles, intercept, peers, screen, validation, snapshot } = data;
  get('validation').innerHTML = `
    <div class="metric"><span>In-sample separation AUC</span><strong>${fixed(validation.auc, 4)}</strong><p>All ${accounting.total} records compared by token status · ${fixed(validation.aucWithoutWatchlist, 4)} with the watchlist term removed.</p></div>
    <div class="metric"><span>Mean P · watchlist</span><strong>${pct(validation.watchlist.mean, 2)}</strong><p>${validation.watchlist.count} ranked candidates on the house watchlist.</p></div>
    <div class="metric"><span>Mean P · outside watchlist</span><strong>${pct(validation.other.mean, 2)}</strong><p>${validation.other.count} ranked candidates outside the watchlist.</p></div>`;
  get('model-cards').innerHTML = `
    <article class="panel">
      <h3>Coverage &amp; FDV</h3>
      <p>A CoinGecko ID or ticker records a live token. For the rest, screen trailing version markers such as V2, v2.1 or 2.0, then screen product categories (${esc(screen.categories.join(', '))}), whole words (${esc(screen.words.join(', '))}) and name prefixes (${esc(screen.prefixes.join(', '))}). Rank the remaining records. ${accounting.atFloor} meet the ${compact.format(snapshot.floor)} house floor and ${accounting.belowFloor} fall below it.</p>
      <p>Use live peers with positive market cap and TVL. Bound market cap ÷ TVL at the global 5th and 95th percentiles (${fixed(peers.lower)}×–${fixed(peers.upper)}×) to limit outliers. Give the category median weight <var>n / (n + ${assumption.peerWeight})</var> for <var>n</var> category observations and the rest to the global median of <strong>${fixed(peers.global)}×</strong> from ${peers.n} peers.</p>
      <p>Multiply the shrunk ratio by candidate TVL, clamp to ${compact.format(assumption.fdvFloor)}–${compact.format(assumption.fdvCap)} and round to whole dollars. Circulating market cap is a proxy for the implied FDV scenario.</p>
      <h4>Expected airdrop</h4>
      <p>P × FDV × <strong>${pct(assumption.allocation)}</strong> community share × <strong>${pct(assumption.capture, 3)}</strong> farmer capture. Allocation uses a midpoint between 5% and 10% for a community tranche. Capture models one modest participant among 50,000 equal claims on that tranche.</p>
    </article>
    <article class="panel">
      <h3>12-month launch probability</h3>
      <p>Use sigmoid of the intercept plus six contributions. The intercept <strong>${sign(intercept)}</strong> yields a <strong>${pct(assumption.baseRate, 0)}</strong> candidate mean, a one-in-four scenario for established onchain projects.</p>
      <dl class="coefficients">
        <div><dt>TVL</dt><dd>${sign(coefficients.tvl)} × log₁₀(TVL / $50M), with TVL bounded to $5M–$5B. Scale supports distribution.</dd></div>
        <div><dt>7-day growth</dt><dd>${sign(coefficients.momentum)} × change / 25, clipped at ±25 percentage points. Missing uses 0%. Growth proxies for recent usage.</dd></div>
        <div><dt>Listing age</dt><dd>${sign(coefficients.age)} × ln((days + 90) / 455). Use 0–1,825 days or 365 if missing. Listing history proxies for maturity.</dd></div>
        <div><dt>Chains</dt><dd>${sign(coefficients.chains)} × ln(distinct chains), using 1–8. More chains proxy for reach.</dd></div>
        <div><dt>Category</dt><dd>${categoryPriors.map(item => `${sign(item.value)} for ${esc(item.categories.join(', '))}. ${esc(item.why)}`).join(' ')} 0 elsewhere.</dd></div>
        <div><dt>Watchlist</dt><dd>${sign(coefficients.watchlist)} for membership, 0 otherwise. The house screen adds a qualification signal.</dd></div>
      </dl>
    </article>
  `;
  get('cost-cards').innerHTML = `
    <article class="panel">
      <h3>Farm cost &amp; ranking</h3>
      <p>Choose the cheapest listed chain by modeled per-action gas, breaking ties alphabetically. Use published eligibility, live quotes and exit terms before deployment.</p>
      <p>Total cost = actions × gas + modeled venue fees + active time at ${dollars.format(assumption.timeRate)}/hour + ${assumption.days}-day carry at ${pct(assumption.capitalRate, 0)} annualized. Net EV subtracts that cost from gross EV. EV / cost uses gross EV.</p>
      <p>Board rank follows descending implied FDV, with ties broken by higher net EV and then by slug. Use net EV to compare farm plans. Select the Net EV column to sort by it.</p>
      <table class="assumption-table"><thead><tr><th>Network tier</th><th>Gas / action</th></tr></thead>
      <tbody>${gasTiers.map(tier => `<tr><td><strong>${esc(tier.label)}</strong>${tier.chains.length > 1 ? `<small>${esc(tier.chains.join(', '))}</small>` : ''}</td><td class="num">${dollars.format(tier.gas)}</td></tr>`).join('')}</tbody></table>
    </article>
    <article class="panel">
      <h3>Category budgets</h3>
      <table class="assumption-table"><thead><tr><th>Profile</th><th>Capital</th><th>Actions</th><th>Minutes</th><th>Fees</th></tr></thead>
      <tbody>${farmProfiles.map(profile => `<tr><td title="${esc(profile.categories.join(', ') || 'All remaining categories')}">${esc(profile.label)}</td><td class="num">${dollars.format(profile.capital)}</td><td class="num">${profile.actions}</td><td class="num">${profile.minutes}</td><td class="num">${dollars.format(profile.fee)}</td></tr>`).join('')}</tbody></table>
      <p class="note">Hover a profile to see its snapshot categories. Capital is deployed exposure and only its carry enters farm cost.</p>
    </article>
  `;
  get('limits').innerHTML = `<h3>Limitations</h3>
    <p>AUC measures in-sample separation on this snapshot. It does not validate future launches. House watchlist selection uses token-recording status, so that feature is entangled with the AUC label. The median-based FDV inherits peer selection and circulating-supply effects. Recent TVL can move with asset prices.</p>
    <p>The snapshot omits parent-protocol records, eligibility, points, token plans, minimum deposits, fees and current routes. Treat the farm plans as budget scenarios conditional on public access. Gas and fees can vary. Losses from slippage, market moves, custody and smart-contract risk are outside the modeled cost. A payout can be zero.</p>`;
}

function renderAccounting() {
  const { accounting, snapshot } = data;
  get('equation').innerHTML = `${accounting.dispositions.map(group => `<div><strong>${integer.format(group.count)}</strong><span>${esc(group.label)}</span></div>`).join('')}
    <div class="equation-total"><strong>${integer.format(accounting.total)}</strong><span>Total snapshot protocols</span></div>`;
  const groups = accounting.dispositions.filter(group => ['versioned', 'product'].includes(group.key));
  get('set-asides').innerHTML = groups.map(group => {
    const excluded = accounting.setAsides.filter(row => row.disposition === group.key);
    return `<article class="panel ledger-panel"><div class="ledger-heading"><div><h3>${esc(group.label)}</h3>
      <p>${group.key === 'versioned' ? 'Protocols with a trailing version marker in the snapshot name.' : 'Protocols screened by product category, a whole word, or an exchange prefix.'}</p></div><span class="count">${excluded.length}</span></div>
      <table class="ledger-table"><thead><tr><th scope="col">Protocol</th><th scope="col">Reason</th></tr></thead>
      <tbody>${excluded.map(row => `<tr><th scope="row">${esc(row.name)}<small>${esc(row.slug)}</small></th><td>${esc(row.reason)}</td></tr>`).join('')}</tbody></table></article>`;
  }).join('') + `<p class="disposition">Of the ranked candidates, ${accounting.atFloor} meet the ${compact.format(snapshot.floor)} house floor and ${accounting.belowFloor} are below it. The house watchlist also uses parent-protocol metadata outside this snapshot.</p>`;
}

if (!data) {
  get('error').hidden = false;
  get('error').textContent = 'Dashboard data is missing. Serve the generated output directory with data.js beside dashboard/.';
} else {
  renderSummary();
  fillFilters();
  renderBoard();
  renderMethod();
  renderAccounting();
  for (const id of filters) get(id).addEventListener('input', renderBoard);
  for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => show(button.dataset.view));
  for (const th of document.querySelectorAll('th[data-key]')) {
    th.querySelector('button').addEventListener('click', () => {
      direction = sortKey === th.dataset.key ? -direction : th.dataset.key === 'rank' ? 1 : -1;
      sortKey = th.dataset.key;
      renderBoard();
    });
  }
  get('ranked-rows').addEventListener('click', event => {
    const slug = event.target.closest('tr[data-slug]')?.dataset.slug;
    const row = slug && data.rows.find(candidate => candidate.slug === slug);
    if (row) renderDetail(row);
  });
  const shot = new URLSearchParams(location.search).get('shot');
  if (shot === 'detail' && data.rows.length) renderDetail(data.rows[0], false);
  else show(['method', 'accounting'].includes(shot) ? shot : 'board', false);
}
