(function () {
  'use strict';

  const DATA = window.RADAR_DATA;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.body.innerHTML = '<div style="padding:32px;color:#e8effa;font-family:sans-serif">Radar data bundle (../data.js) not found. Run <code>node main.ts</code> to generate output data.</div>';
    return;
  }

  const TIER_META = {
    all: { label: 'All Ranked', cls: 'pill-accent' },
    watchlist: { label: 'Watchlist Core', cls: 'pill-watchlist' },
    early_stage: { label: 'Early Stage <$50M', cls: 'pill-early' },
    above_floor: { label: 'Above-Floor', cls: 'pill-above' },
    versioned: { label: 'Versioned', cls: 'pill-versioned' },
  };

  const state = {
    view: 'board',
    tier: 'all',
    preset: '',
    search: '',
    category: 'all',
    chain: 'all',
    momentum: 'all',
    effort: 'all',
    sortKey: 'rank',
    sortDir: 'asc',
    page: 1,
    pageSize: 25,
    selectedSlug: null,
  };

  const maxImplied = Math.max(...DATA.rows.map((r) => r.implied_value_usd), 1);

  function fmtUsd(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e4) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function fmtPct(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'Unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y (' + days + 'd)';
    if (days >= 60) return Math.round(days / 30) + 'm (' + days + 'd)';
    return days + 'd';
  }

  function esc(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tierPill(tier) {
    const m = TIER_META[tier] || { label: tier, cls: 'pill-neutral' };
    return '<span class="pill ' + m.cls + '">' + esc(m.label) + '</span>';
  }

  function applyPreset(name) {
    state.preset = name;
    state.search = '';
    state.category = 'all';
    state.chain = 'all';
    state.momentum = 'all';
    state.effort = 'all';
    state.tier = 'all';
    state.sortKey = 'rank';
    state.sortDir = 'asc';
    state.page = 1;
    if (name === 'early_gems') {
      state.tier = 'early_stage';
      state.momentum = 'positive';
    } else if (name === 'watchlist_top') {
      state.tier = 'watchlist';
    } else if (name === 'low_effort') {
      state.effort = 'Low';
      state.sortKey = 'conviction';
      state.sortDir = 'desc';
    }
  }

  function applyQueryParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('preset')) applyPreset(params.get('preset'));
    if (params.get('view')) state.view = params.get('view');
    if (params.get('tier') && TIER_META[params.get('tier')]) state.tier = params.get('tier');
    if (params.get('q')) state.search = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('momentum')) state.momentum = params.get('momentum');
    if (params.get('effort')) state.effort = params.get('effort');
    if (params.get('sort')) {
      const parts = params.get('sort').split(':');
      if (parts[0]) state.sortKey = parts[0];
      if (parts[1] === 'asc' || parts[1] === 'desc') state.sortDir = parts[1];
    }
    if (params.get('slug')) state.selectedSlug = params.get('slug');
  }

  function getFilteredRows() {
    const q = state.search.trim().toLowerCase();
    const med7d = DATA.model.pre_token_median_7d;
    const filtered = DATA.rows.filter((r) => {
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !r.chains.includes(state.chain)) return false;
      if (state.effort !== 'all' && r.farm.effort !== state.effort) return false;
      if (state.momentum === 'positive' && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.momentum === 'outperform' && !(r.change_7d !== null && r.change_7d > med7d)) return false;
      if (state.momentum === 'surge' && !(r.change_7d !== null && r.change_7d >= 10)) return false;
      if (q) {
        const hay = (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = state.sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      let va, vb;
      switch (state.sortKey) {
        case 'name': return a.name.localeCompare(b.name) * dir;
        case 'implied_value_usd': va = a.implied_value_usd; vb = b.implied_value_usd; break;
        case 'tvl':
        case 'tvl_usd': va = a.tvl_usd; vb = b.tvl_usd; break;
        case 'change_7d': va = a.change_7d ?? -9999; vb = b.change_7d ?? -9999; break;
        case 'age_days': va = a.age_days ?? -1; vb = b.age_days ?? -1; break;
        case 'conviction': va = a.breakdown.conviction_score; vb = b.breakdown.conviction_score; break;
        case 'min_capital': va = a.farm.min_capital_usd; vb = b.farm.min_capital_usd; break;
        case 'rank':
        default: va = a.rank; vb = b.rank; break;
      }
      if (va !== vb) return (va - vb) * dir;
      return a.rank - b.rank;
    });
    return filtered;
  }

  function renderKpis(filtered) {
    const c = DATA.counts;
    const sumImplied = filtered.reduce((s, r) => s + r.implied_value_usd, 0);
    const sumTvl = filtered.reduce((s, r) => s + r.tvl_usd, 0);
    const posCount = filtered.filter((r) => r.change_7d !== null && r.change_7d > 0).length;
    const isSubset = filtered.length !== DATA.rows.length;

    const kpis = [
      {
        label: isSubset ? 'Matching Protocols' : 'Ranked Pre-Token',
        value: String(filtered.length),
        cls: 'accent',
        sub: isSubset
          ? 'of ' + c.ranked_pre_token + ' ranked · ' + filtered.filter((r) => r.in_watchlist).length + ' watchlist'
          : c.watchlist_covered + '/' + c.watchlist_total + ' watchlist · ' + c.early_stage_discovered + ' early <$50M',
      },
      {
        label: isSubset ? 'Filtered Implied Value' : 'Total Implied Value',
        value: fmtUsd(sumImplied),
        cls: '',
        sub: 'Top: ' + (filtered[0] ? filtered[0].name + ' (' + fmtUsd(filtered[0].implied_value_usd) + ')' : '—'),
      },
      {
        label: isSubset ? 'Filtered TVL' : 'Pre-Token TVL',
        value: fmtUsd(sumTvl),
        cls: '',
        sub: posCount + ' positive 7d · market med ' + fmtPct(DATA.model.pre_token_median_7d),
      },
      {
        label: 'Peer Median Multiple',
        value: DATA.model.global_peer_median.toFixed(3) + 'x',
        cls: 'emerald',
        sub: 'Calibrated on ' + c.traded_with_mcap + ' traded mcap/TVL peers',
      },
      {
        label: 'Separated Universe',
        value: c.traded_set_aside + ' Traded',
        cls: '',
        sub: c.excluded_infrastructure + ' CEX/Bridge/LST excluded of ' + c.total_protocols + ' total',
      },
    ];

    document.getElementById('kpi-grid').innerHTML = kpis
      .map(
        (k) =>
          '<article class="kpi-card">' +
          '<div class="kpi-label">' + esc(k.label) + '</div>' +
          '<div class="kpi-value ' + k.cls + '">' + esc(k.value) + '</div>' +
          '<div class="kpi-sub">' + esc(k.sub) + '</div>' +
          '</article>',
      )
      .join('');
  }

  function renderTierChips() {
    const counts = {
      all: DATA.rows.length,
      watchlist: DATA.counts.watchlist_covered,
      early_stage: DATA.counts.early_stage_discovered,
      above_floor: DATA.counts.above_floor_discovered,
      versioned: DATA.counts.versioned_discovered,
    };
    const keys = ['all', 'watchlist', 'early_stage', 'above_floor', 'versioned'];
    document.getElementById('tier-chips').innerHTML = keys
      .map(
        (k) =>
          '<button type="button" class="chip-btn ' +
          (state.tier === k ? 'is-active' : '') +
          '" data-tier="' + k + '">' +
          esc(TIER_META[k].label) + ' (' + counts[k] + ')</button>',
      )
      .join('');
  }

  function populateDropdowns() {
    const catCounts = new Map();
    const chainCounts = new Map();
    for (const r of DATA.rows) {
      catCounts.set(r.category, (catCounts.get(r.category) || 0) + 1);
      for (const ch of r.chains) chainCounts.set(ch, (chainCounts.get(ch) || 0) + 1);
    }

    const catSel = document.getElementById('filter-category');
    [...catCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([cat, cnt]) => {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat + ' (' + cnt + ')';
        catSel.appendChild(opt);
      });

    const chainSel = document.getElementById('filter-chain');
    [...chainCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([ch, cnt]) => {
        const opt = document.createElement('option');
        opt.value = ch;
        opt.textContent = ch + ' (' + cnt + ')';
        chainSel.appendChild(opt);
      });
  }

  function syncControlsFromState() {
    document.getElementById('search-input').value = state.search;
    document.getElementById('filter-category').value = state.category;
    document.getElementById('filter-chain').value = state.chain;
    document.getElementById('filter-momentum').value = state.momentum;
    document.getElementById('filter-effort').value = state.effort;
    const sortVal = state.sortKey + ':' + state.sortDir;
    const sortSel = document.getElementById('sort-select');
    if ([...sortSel.options].some((o) => o.value === sortVal)) sortSel.value = sortVal;
  }

  function renderActiveBar(filtered) {
    const tags = [];
    if (state.tier !== 'all') tags.push('Tier: ' + TIER_META[state.tier].label);
    if (state.category !== 'all') tags.push('Category: ' + state.category);
    if (state.chain !== 'all') tags.push('Chain: ' + state.chain);
    if (state.momentum !== 'all') tags.push('7d: ' + state.momentum);
    if (state.effort !== 'all') tags.push('Effort: ' + state.effort);
    if (state.search.trim()) tags.push('Query: "' + state.search.trim() + '"');

    const left =
      tags.length > 0
        ? '<div class="active-tags"><span>Active filters:</span>' +
          tags.map((t) => '<span class="pill pill-accent">' + esc(t) + '</span>').join('') +
          '</div>'
        : '<div class="active-tags"><span>Click any row to inspect factor valuation waterfall &amp; concrete 5-step farm plan.</span></div>';

    const right =
      '<span>Showing <strong>' + filtered.length + '</strong> of ' + DATA.rows.length + ' pre-token protocols</span>';
    document.getElementById('active-bar').innerHTML = left + right;
  }

  function renderModelRibbon() {
    const m = DATA.model;
    const c = DATA.counts;
    document.getElementById('ribbon-formula').innerHTML =
      '<strong>Model:</strong> TVL^' + m.tvl_exponent + ' &times; $50M^0.08 &times; M_cat (k=' + m.shrinkage_prior_k + ', ' + c.traded_with_mcap + ' peers, med ' + m.global_peer_median.toFixed(3) + 'x) &times; F_7d &times; F_age &times; F_chains &times; F_struct';
    document.querySelectorAll('.preset-btn').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-preset') === state.preset);
    });
  }

  function renderBoardTable(filtered) {
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    const start = (state.page - 1) * state.pageSize;
    const slice = filtered.slice(start, start + state.pageSize);

    document.querySelectorAll('#radar-table thead th').forEach((th) => {
      const key = th.getAttribute('data-sort');
      const isSorted = key === state.sortKey || (key === 'tvl_usd' && state.sortKey === 'tvl');
      th.classList.toggle('is-sorted', isSorted);
      th.classList.toggle('dir-asc', isSorted && state.sortDir === 'asc');
      th.classList.toggle('dir-desc', isSorted && state.sortDir === 'desc');
    });

    const tbody = document.getElementById('board-tbody');
    if (slice.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:34px;color:var(--text-dim)">No protocols match the active filters. Click Reset to restore the full board.</td></tr>';
    } else {
      tbody.innerHTML = slice
        .map((r) => {
          const barPct = Math.max(4, Math.round((Math.log10(r.implied_value_usd) / Math.log10(maxImplied)) * 100));
          const chgCls = r.change_7d === null ? 'muted' : r.change_7d >= 0 ? 'pos' : 'neg';
          const conv = r.breakdown.conviction_score;
          const convCls = conv >= 72 ? 'conv-hi' : conv >= 52 ? 'conv-mid' : 'conv-lo';
          const chainsLabel =
            r.chains.length <= 2 ? r.chains.join(', ') : r.chains.slice(0, 2).join(', ') + ' +' + (r.chains.length - 2);
          const selectedCls = r.slug === state.selectedSlug ? 'is-selected' : '';
          const effMult = (r.implied_value_usd / Math.max(1, r.tvl_usd)).toFixed(2) + 'x TVL';

          return (
            '<tr data-slug="' + esc(r.slug) + '" class="' + selectedCls + '">' +
            '<td><span class="rank-num ' + (r.rank <= 3 ? 'top3' : '') + '">#' + r.rank + '</span></td>' +
            '<td><div class="proto-cell">' +
              '<div class="proto-top"><span class="proto-name">' + esc(r.name) + '</span>' + tierPill(r.tier) + '</div>' +
              '<div class="proto-sub"><span>' + esc(r.category) + '</span><span>&middot;</span><span>' + esc(chainsLabel) + '</span></div>' +
            '</div></td>' +
            '<td class="num val-cell">' +
              '<div class="val-main">' + fmtUsd(r.implied_value_usd) + '</div>' +
              '<div class="val-mult">' + esc(effMult) + '</div>' +
              '<div class="val-bar-track"><div class="val-bar-fill" style="width:' + barPct + '%"></div></div>' +
            '</td>' +
            '<td class="num mono">' + fmtUsd(r.tvl_usd) + '</td>' +
            '<td class="num mono ' + chgCls + '">' + fmtPct(r.change_7d) + '</td>' +
            '<td class="num mono muted">' + fmtAge(r.age_days) + '</td>' +
            '<td class="num"><span class="conv-badge ' + convCls + '">' + conv + '</span></td>' +
            '<td class="farm-cell">' +
              '<div class="farm-line">' + fmtUsd(r.farm.min_capital_usd) + ' &middot; ' + r.farm.horizon_days + 'd &middot; ~' + fmtUsd(r.farm.est_gas_usd) + ' gas</div>' +
              '<div class="farm-meta">' + esc(r.farm.effort) + ' effort &middot; ' + r.farm.weekly_minutes + 'm/wk &middot; ' + r.farm_steps.length + ' steps</div>' +
            '</td>' +
            '</tr>'
          );
        })
        .join('');
    }

    const from = filtered.length === 0 ? 0 : start + 1;
    const to = Math.min(filtered.length, start + state.pageSize);
    document.getElementById('table-footer').innerHTML =
      '<span>Rows ' + from + '–' + to + ' of ' + filtered.length + ' · Ranked by implied launch value (USD)</span>' +
      '<div class="pager">' +
      '<button type="button" class="btn-ghost" id="prev-page"' + (state.page <= 1 ? ' disabled' : '') + '>Prev</button>' +
      '<span>Page ' + state.page + ' / ' + totalPages + '</span>' +
      '<button type="button" class="btn-ghost" id="next-page"' + (state.page >= totalPages ? ' disabled' : '') + '>Next</button>' +
      '</div>';

    const prevBtn = document.getElementById('prev-page');
    const nextBtn = document.getElementById('next-page');
    if (prevBtn) prevBtn.addEventListener('click', () => { state.page = Math.max(1, state.page - 1); render(); });
    if (nextBtn) nextBtn.addEventListener('click', () => { state.page = Math.min(totalPages, state.page + 1); render(); });
  }

  function factorRowHtml(label, mult, subtitle, baseline, scaleMax) {
    const base = baseline || 1.0;
    const maxV = scaleMax || 1.45;
    const pct = Math.min(100, Math.max(10, Math.round((mult / maxV) * 100)));
    const ratio = mult / base;
    const color = ratio >= 1.03 ? 'var(--emerald)' : ratio <= 0.94 ? 'var(--rose)' : 'var(--accent)';
    return (
      '<div class="factor-row">' +
      '<div class="factor-name">' + esc(label) + '<div style="font-size:10.5px;color:var(--text-muted);font-weight:400">' + esc(subtitle) + '</div></div>' +
      '<div class="factor-bar-bg"><div class="factor-bar" style="width:' + pct + '%;background:' + color + '"></div></div>' +
      '<div class="factor-val" style="color:' + color + '">' + mult.toFixed(3) + 'x</div>' +
      '</div>'
    );
  }

  function openDetail(slug) {
    const row = DATA.rows.find((r) => r.slug === slug);
    if (!row) return;
    state.selectedSlug = slug;

    const b = row.breakdown;
    const f = row.farm;

    document.getElementById('drawer-badges').innerHTML =
      '<span class="pill pill-accent">Rank #' + row.rank + '</span>' +
      tierPill(row.tier) +
      '<span class="pill pill-neutral">No token recorded</span>';
    document.getElementById('drawer-title').textContent = row.name;
    document.getElementById('drawer-meta').textContent =
      row.category + ' · slug: ' + row.slug + ' · Chains (' + row.chains.length + '): ' + row.chains.join(', ');

    const body = document.getElementById('drawer-body');
    body.innerHTML =
      '<div class="detail-hero">' +
        '<div class="stat-box"><div class="k">Implied Launch Value</div><div class="v" style="color:var(--accent)">' + fmtUsd(row.implied_value_usd) + '</div><div class="s">Range ' + fmtUsd(b.implied_low_usd) + ' – ' + fmtUsd(b.implied_high_usd) + '</div></div>' +
        '<div class="stat-box"><div class="k">Snapshot TVL</div><div class="v">' + fmtUsd(row.tvl_usd) + '</div><div class="s">7d delta ' + fmtPct(row.change_7d) + ' (rel ' + fmtPct(b.rel_change_7d) + ')</div></div>' +
        '<div class="stat-box"><div class="k">Conviction &amp; Tenure</div><div class="v" style="color:var(--emerald)">' + b.conviction_score + '/100</div><div class="s">Listed ' + esc(row.listed_at || 'n/a') + ' · ' + fmtAge(row.age_days) + '</div></div>' +
      '</div>' +

      '<div class="detail-columns">' +
        '<div class="detail-col">' +
          '<div class="panel-block">' +
            '<h3>Valuation Factor Waterfall (Derived from Snapshot)</h3>' +
            '<div class="factor-list">' +
              '<div class="factor-row"><div class="factor-name">Scale-Adjusted TVL<div style="font-size:10.5px;color:var(--text-muted);font-weight:400">TVL^0.92 * $50M^0.08</div></div><div class="factor-bar-bg"><div class="factor-bar" style="width:82%;background:var(--accent)"></div></div><div class="factor-val">' + fmtUsd(b.scale_tvl_usd) + '</div></div>' +
              factorRowHtml('Category Peer Multiple', b.peer_multiple, b.peer_count > 0 ? b.peer_count + ' traded ' + row.category + ' peer' + (b.peer_count === 1 ? '' : 's') + ' vs ' + DATA.model.global_peer_median.toFixed(3) + 'x med' : 'Global traded peer median', DATA.model.global_peer_median, 0.55) +
              factorRowHtml('7d Relative Momentum', b.momentum_factor, 'vs ' + fmtPct(DATA.model.pre_token_median_7d) + ' pre-token median', 1.0, 1.45) +
              factorRowHtml('Pre-Token Tenure', b.tenure_factor, b.age_days !== null ? b.age_days + ' days since DefiLlama listing' : 'Unreported listing date', 1.0, 1.45) +
              factorRowHtml('Multi-Chain Breadth', b.chain_factor, row.chains.length + ' active chain' + (row.chains.length === 1 ? '' : 's'), 1.0, 1.45) +
              factorRowHtml('Structure Factor', b.structure_factor, row.tier === 'versioned' ? 'Versioned deployment (0.78x)' : row.tier === 'above_floor' ? 'Parent-linked sub-arm (0.88x)' : 'Standalone pre-token (1.00x)', 1.0, 1.45) +
            '</div>' +
            '<div class="formula-check">Verification: ' + fmtUsd(b.scale_tvl_usd) + ' &times; ' + b.peer_multiple.toFixed(3) + ' &times; ' + b.momentum_factor.toFixed(3) + ' &times; ' + b.tenure_factor.toFixed(3) + ' &times; ' + b.chain_factor.toFixed(3) + ' &times; ' + b.structure_factor.toFixed(2) + ' = <strong>' + fmtUsd(row.implied_value_usd) + '</strong></div>' +
          '</div>' +
          '<div class="notice-box">DefiLlama snapshot record check (as of ' + esc(DATA.as_of) + '): both <code>gecko_id</code> and <code>symbol</code> are null for <strong>' + esc(row.name) + '</strong>. This means the snapshot records no token, not proof that no token exists or will launch.</div>' +
        '</div>' +

        '<div class="detail-col">' +
          '<div class="panel-block">' +
            '<h3>Concrete Farming Plan (' + row.farm_steps.length + ' Steps)</h3>' +
            '<div class="farm-summary-strip">' +
              '<div class="mini-pill"><div class="k">Min Capital</div><div class="v">' + fmtUsd(f.min_capital_usd) + '</div></div>' +
              '<div class="mini-pill"><div class="k">Est. Total Gas</div><div class="v">~' + fmtUsd(f.est_gas_usd) + '</div></div>' +
              '<div class="mini-pill"><div class="k">Horizon</div><div class="v">' + f.horizon_days + ' days</div></div>' +
              '<div class="mini-pill"><div class="k">Cadence</div><div class="v">' + f.weekly_minutes + 'm/wk (' + esc(f.effort) + ')</div></div>' +
            '</div>' +
            '<ol class="step-list">' +
              row.farm_steps.map((s, idx) => '<li class="step-item"><span class="step-idx">' + (idx + 1) + '</span><span>' + esc(s) + '</span></li>').join('') +
            '</ol>' +
          '</div>' +
        '</div>' +
      '</div>';

    document.getElementById('drawer-backdrop').classList.remove('is-hidden');
    document.getElementById('detail-drawer').classList.remove('is-hidden');
    renderBoardTable(getFilteredRows());
  }

  function closeDetail() {
    state.selectedSlug = null;
    document.getElementById('drawer-backdrop').classList.add('is-hidden');
    document.getElementById('detail-drawer').classList.add('is-hidden');
    renderBoardTable(getFilteredRows());
  }

  function stepDetail(delta) {
    if (!state.selectedSlug) return;
    const rows = getFilteredRows();
    const idx = rows.findIndex((r) => r.slug === state.selectedSlug);
    if (idx < 0) return;
    const next = rows[(idx + delta + rows.length) % rows.length];
    if (next) openDetail(next.slug);
  }

  function renderPeersView() {
    const el = document.getElementById('view-peers');
    const c = DATA.counts;
    const rowsHtml = DATA.traded_peers
      .map((p) => {
        const chgCls = p.change_7d === null ? 'muted' : p.change_7d >= 0 ? 'pos' : 'neg';
        return (
          '<tr>' +
          '<td><strong>' + esc(p.name) + '</strong> <span class="pill pill-neutral">' + esc(p.symbol || '—') + '</span></td>' +
          '<td>' + esc(p.category) + '</td>' +
          '<td class="num mono">' + fmtUsd(p.mcap_usd) + '</td>' +
          '<td class="num mono">' + fmtUsd(p.tvl_usd) + '</td>' +
          '<td class="num mono" style="color:var(--accent)">' + (p.mcap_tvl_ratio !== null ? p.mcap_tvl_ratio.toFixed(3) + 'x' : '—') + '</td>' +
          '<td class="num mono ' + chgCls + '">' + fmtPct(p.change_7d) + '</td>' +
          '</tr>'
        );
      })
      .join('');

    el.innerHTML =
      '<div class="panel-block" style="margin-bottom:14px">' +
      '<h3>Separated Traded-Token Protocols (' + c.traded_set_aside + ' Set Aside · Top 60 by Market Cap Shown)</h3>' +
      '<p style="margin:0;color:var(--text-dim);font-size:12.5px">Every protocol with a recorded <code>gecko_id</code>, <code>symbol</code>, or <code>mcap_usd</code> is excluded from the pre-token radar board. The ' + c.traded_with_mcap + ' traded protocols carrying both TVL and market cap calibrate our empirical category valuation multiples (global median ' + DATA.model.global_peer_median.toFixed(3) + 'x).</p>' +
      '</div>' +
      '<div class="table-card"><div class="table-wrap"><table class="radar-table">' +
      '<thead><tr><th>Protocol &amp; Ticker</th><th>Category</th><th class="num">Market Cap</th><th class="num">TVL</th><th class="num">Mcap / TVL</th><th class="num">7d Delta</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody></table></div></div>';
  }

  function renderModelView() {
    const el = document.getElementById('view-model');
    const m = DATA.model;
    const c = DATA.counts;
    const ex = c.excluded_breakdown;
    const maxMult = Math.max(...DATA.category_benchmarks.map((b) => b.shrunk_multiple), 0.6);

    const benchHtml = DATA.category_benchmarks
      .slice(0, 18)
      .map((b) => {
        const w = Math.max(8, Math.round((b.shrunk_multiple / maxMult) * 100));
        return (
          '<div class="bench-row">' +
          '<span>' + esc(b.category) + '</span>' +
          '<span class="mono muted">n=' + b.peer_count + '</span>' +
          '<div class="factor-bar-bg"><div class="factor-bar" style="width:' + w + '%;background:var(--accent)"></div></div>' +
          '<span class="mono" style="text-align:right;color:var(--accent)">' + b.shrunk_multiple.toFixed(3) + 'x</span>' +
          '</div>'
        );
      })
      .join('');

    el.innerHTML =
      '<div class="split-grid">' +
        '<div class="panel-block">' +
          '<h3>Empirical Launch Valuation Formula</h3>' +
          '<pre class="formula-code">' + esc(m.formula) + '</pre>' +
          '<div class="funnel-list">' +
            '<div class="funnel-row"><span>1. Scale-Adjusted TVL</span><strong class="mono">TVL^' + m.tvl_exponent + ' * $50M^0.08</strong></div>' +
            '<div class="funnel-row"><span>2. Category Peer Multiple (k=' + m.shrinkage_prior_k + ' shrinkage)</span><strong class="mono">Global med ' + m.global_peer_median.toFixed(3) + 'x</strong></div>' +
            '<div class="funnel-row"><span>3. 7d Momentum Factor (tanh vs ' + fmtPct(m.pre_token_median_7d) + ')</span><strong class="mono">0.78x – 1.38x</strong></div>' +
            '<div class="funnel-row"><span>4. Pre-Token Tenure Curve (as_of - listed_at)</span><strong class="mono">0.82x – 1.24x</strong></div>' +
            '<div class="funnel-row"><span>5. Multi-Chain Breadth &amp; Structure</span><strong class="mono">1.00–1.14x &middot; 0.78x ver</strong></div>' +
          '</div>' +
          '<h3 style="margin-top:16px">Snapshot Universe Separation (' + c.total_protocols + ' Protocols)</h3>' +
          '<div class="funnel-list">' +
            '<div class="funnel-row"><span>Ranked Pre-Token Radar Board (Watchlist ' + c.watchlist_covered + '/' + c.watchlist_total + ')</span><strong class="mono" style="color:var(--emerald)">' + c.ranked_pre_token + '</strong></div>' +
            '<div class="funnel-row"><span>Traded-Token Protocols Set Aside (Peer Calibration)</span><strong class="mono" style="color:var(--accent)">' + c.traded_set_aside + '</strong></div>' +
            '<div class="funnel-row"><span>Excluded Infrastructure (CEX ' + ex.cex + ' · Bridges ' + ex.bridges + ' · LST/LRT ' + ex.liquid_staking + ' · Wrapped/Exch ' + ex.wrapped_or_exchange + ')</span><strong class="mono muted">' + c.excluded_infrastructure + '</strong></div>' +
          '</div>' +
        '</div>' +
        '<div class="panel-block">' +
          '<h3>Fitted Category Multiples (from Snapshot Traded Peers)</h3>' +
          benchHtml +
        '</div>' +
      '</div>';
  }

  function switchView(view) {
    state.view = view;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-view') === view));
    document.getElementById('view-board').classList.toggle('is-hidden', view !== 'board');
    document.getElementById('view-peers').classList.toggle('is-hidden', view !== 'peers');
    document.getElementById('view-model').classList.toggle('is-hidden', view !== 'model');
  }

  function render() {
    const filtered = getFilteredRows();
    renderKpis(filtered);
    renderModelRibbon();
    renderTierChips();
    renderActiveBar(filtered);
    renderBoardTable(filtered);
    switchView(state.view);
  }

  function wireEvents() {
    document.getElementById('snapshot-badge').textContent = 'Snapshot ' + DATA.as_of + ' · ' + DATA.counts.ranked_pre_token + ' Pre-Token';
    document.getElementById('tab-board').textContent = 'Radar Board (' + DATA.counts.ranked_pre_token + ')';
    document.getElementById('tab-peers').textContent = 'Traded Peers (' + DATA.counts.traded_set_aside + ')';

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.getAttribute('data-view')));
    });

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyPreset(btn.getAttribute('data-preset'));
        syncControlsFromState();
        switchView('board');
        render();
      });
    });

    document.getElementById('tier-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tier]');
      if (!btn) return;
      state.preset = '';
      state.tier = btn.getAttribute('data-tier');
      state.page = 1;
      render();
    });

    document.getElementById('search-input').addEventListener('input', (e) => {
      state.search = e.target.value;
      state.page = 1;
      render();
    });

    document.getElementById('filter-category').addEventListener('change', (e) => {
      state.category = e.target.value;
      state.page = 1;
      render();
    });

    document.getElementById('filter-chain').addEventListener('change', (e) => {
      state.chain = e.target.value;
      state.page = 1;
      render();
    });

    document.getElementById('filter-momentum').addEventListener('change', (e) => {
      state.momentum = e.target.value;
      state.page = 1;
      render();
    });

    document.getElementById('filter-effort').addEventListener('change', (e) => {
      state.effort = e.target.value;
      state.page = 1;
      render();
    });

    document.getElementById('sort-select').addEventListener('change', (e) => {
      const [k, d] = e.target.value.split(':');
      state.sortKey = k;
      state.sortDir = d;
      state.page = 1;
      render();
    });

    document.getElementById('reset-filters').addEventListener('click', () => {
      state.tier = 'all';
      state.preset = '';
      state.search = '';
      state.category = 'all';
      state.chain = 'all';
      state.momentum = 'all';
      state.effort = 'all';
      state.sortKey = 'rank';
      state.sortDir = 'asc';
      state.page = 1;
      syncControlsFromState();
      render();
    });

    document.querySelectorAll('#radar-table thead th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortKey = key;
          state.sortDir = key === 'rank' || key === 'name' || key === 'min_capital' ? 'asc' : 'desc';
        }
        state.page = 1;
        syncControlsFromState();
        render();
      });
    });

    document.getElementById('board-tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (!tr) return;
      openDetail(tr.getAttribute('data-slug'));
    });

    document.getElementById('drawer-close').addEventListener('click', closeDetail);
    document.getElementById('drawer-backdrop').addEventListener('click', closeDetail);
    document.getElementById('drawer-prev').addEventListener('click', () => stepDetail(-1));
    document.getElementById('drawer-next').addEventListener('click', () => stepDetail(1));
    document.addEventListener('keydown', (e) => {
      if (!state.selectedSlug) return;
      if (e.key === 'Escape') closeDetail();
      else if (e.key === 'ArrowDown') { e.preventDefault(); stepDetail(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); stepDetail(-1); }
    });
  }

  populateDropdowns();
  applyQueryParams();
  syncControlsFromState();
  wireEvents();
  renderPeersView();
  renderModelView();
  render();
  if (state.selectedSlug) openDetail(state.selectedSlug);
})();
