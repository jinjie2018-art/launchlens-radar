// LaunchLens dashboard: renders window.RADAR (written by main.ts beside this
// folder) as a filterable, sortable board with a detail view per protocol.
// No network, no framework: every byte shown ships in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var rows = DATA.rows;

  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    category: params.get('category') || 'all',
    chain: params.get('chain') || 'all',
    scope: params.get('scope') || 'all',
    sort: params.get('sort') || 'implied',
    detail: params.get('detail') || null,
  };

  var moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function money(n) {
    if (n === null || n === undefined) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return moneyFmt.format(n);
  }
  function pct(n) {
    if (n === null || n === undefined) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30.4) + ' mo';
    return days + ' d';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // --- header + model strip -------------------------------------------------
  document.getElementById('meta').innerHTML =
    'Snapshot as of <b>' + esc(DATA.as_of) + '</b><br>' +
    '<b>' + DATA.protocol_count + '</b> protocols scanned<br>' +
    '<b>' + DATA.candidate_count + '</b> pre-token candidates<br>' +
    '<b>' + DATA.watchlist_count + '</b> on the house watchlist';

  var topCal = DATA.calibration_table.slice(0, 3).map(function (t) {
    return esc(t.category) + ' ' + t.median.toFixed(2) + 'x (' + t.peers + ' peers)';
  }).join(' · ');
  document.getElementById('modelStrip').innerHTML =
    '<div class="model-card"><h3>1 · Calibrate</h3><p>What the market pays per $1 of TVL, by category, from this snapshot\u2019s own token-bearing protocols. Global median <b>' +
      DATA.global_multiple.toFixed(3) + 'x</b>. ' + topCal + '.</p></div>' +
    '<div class="model-card"><h3>2 · Adjust</h3><p>Each candidate\u2019s TVL is multiplied by its category multiple, then by a <b>momentum factor</b> from its 7-day TVL change (0.60x-2.00x) and a <b>maturity factor</b> from how long it has run with no token (0.72x-1.28x).</p></div>' +
    '<div class="model-card"><h3>3 · Screen</h3><p>Wrapped, staked and bridged products of tokens that already trade are set aside with the ' +
      DATA.live_set_aside + ' protocols whose token already trades. What remains is ranked, with a farm plan for every row.</p></div>';

  // --- controls ---------------------------------------------------------------
  var categorySel = document.getElementById('category');
  var chainSel = document.getElementById('chain');
  var categories = [];
  var chains = [];
  rows.forEach(function (r) {
    var c = r.category || 'Uncategorised';
    if (categories.indexOf(c) === -1) categories.push(c);
    r.chains.forEach(function (ch) { if (chains.indexOf(ch) === -1) chains.push(ch); });
  });
  categories.sort();
  chains.sort();
  categorySel.innerHTML = '<option value="all">All categories</option>' + categories.map(function (c) {
    return '<option' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
  }).join('');
  chainSel.innerHTML = '<option value="all">All chains</option>' + chains.map(function (c) {
    return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
  }).join('');
  document.getElementById('q').value = state.q;
  document.getElementById('scope').value = state.scope;
  document.getElementById('sort').value = state.sort;

  function visible() {
    var q = state.q.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.scope === 'watchlist' && !r.on_watchlist) return false;
      if (state.scope === 'early' && r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      return true;
    });
    var key = {
      implied: function (r) { return r.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; },
      age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    }[state.sort];
    out.sort(function (a, b) { return key(b) - key(a) || a.rank - b.rank; });
    return out;
  }

  var tbody = document.getElementById('rows');
  var count = document.getElementById('count');
  function renderBoard() {
    var list = visible();
    count.textContent = 'Showing ' + list.length + ' of ' + rows.length + ' ranked protocols' +
      (state.scope === 'watchlist' ? ' — house watchlist only' : '') +
      (state.category !== 'all' ? ' — category: ' + state.category : '') +
      (state.chain !== 'all' ? ' — chain: ' + state.chain : '');
    tbody.innerHTML = list.map(function (r) {
      var badge = r.on_watchlist ? '<span class="badge">Watchlist</span>' : '<span class="badge early">Early</span>';
      var chg = r.change_7d === null ? '<td class="num">n/a</td>'
        : '<td class="num ' + (r.change_7d >= 0 ? 'up' : 'down') + '">' + pct(r.change_7d) + '</td>';
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + badge + '<span class="pslug">' + esc(r.slug) + '</span></td>' +
        '<td class="cat">' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' + chg +
        '<td class="num">' + ageText(r.age_days) + '</td>' +
        '<td class="num implied">' + money(r.implied_value_usd) + '</td>' +
        '<td class="open-hint">plan &rsaquo;</td></tr>';
    }).join('');
  }

  // --- detail view --------------------------------------------------------------
  var detail = document.getElementById('detail');
  var boardWrap = document.getElementById('boardWrap');
  function showDetail(slug) {
    var r = null;
    rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    state.detail = slug;
    boardWrap.hidden = true;
    detail.hidden = false;
    var worked = Math.round(r.tvl_usd * r.category_multiple * r.growth_factor * r.maturity_factor);
    detail.innerHTML =
      '<div class="detail-card">' +
      '<button class="back" id="backBtn">&larr; Back to the board</button>' +
      '<h2>' + esc(r.name) + (r.on_watchlist ? '<span class="badge">Watchlist</span>' : '<span class="badge early">Early — below the floor</span>') + '</h2>' +
      '<p class="detail-sub">Rank #' + r.rank + ' of ' + rows.length + ' · ' + esc(r.category || 'Uncategorised') +
        ' · tracked since ' + (r.listed_at || 'an unreported date') + '</p>' +
      '<div class="facts">' +
        '<div class="fact"><div class="k">Implied value</div><div class="v">' + money(r.implied_value_usd) + '</div>' +
          '<div class="note">TVL ' + money(r.tvl_usd) + ' x ' + r.category_multiple.toFixed(2) + ' x ' + r.growth_factor.toFixed(2) +
          ' x ' + r.maturity_factor.toFixed(2) + ' &asymp; ' + money(worked) + ' before rounding</div></div>' +
        '<div class="fact"><div class="k">Category multiple</div><div class="v">' + r.category_multiple.toFixed(3) + 'x</div>' +
          '<div class="note">median market cap / TVL of ' + (r.category_peers > 0 ? 'the ' + r.category_peers + ' token-bearing ' + esc(r.category || '') + ' peer' + (r.category_peers === 1 ? '' : 's') : 'no token-bearing peers — global median used') + ', shrunk toward the global ' + DATA.global_multiple.toFixed(3) + 'x</div></div>' +
        '<div class="fact"><div class="k">Momentum</div><div class="v">' + pct(r.change_7d) + ' / 7d</div>' +
          '<div class="note">growth factor ' + r.growth_factor.toFixed(2) + 'x applied to TVL</div></div>' +
        '<div class="fact"><div class="k">No-token record</div><div class="v">' + ageText(r.age_days) + '</div>' +
          '<div class="note">maturity factor ' + r.maturity_factor.toFixed(2) + 'x; records no token in the snapshot</div></div>' +
      '</div>' +
      '<h3>Chains</h3><div class="chips">' + r.chains.map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<h3>Farm plan</h3><ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '</div>';
    document.getElementById('backBtn').addEventListener('click', function () {
      state.detail = null;
      detail.hidden = true;
      boardWrap.hidden = false;
    });
    window.scrollTo(0, 0);
  }

  tbody.addEventListener('click', function (ev) {
    var tr = ev.target.closest ? ev.target.closest('tr[data-slug]') : null;
    if (tr) showDetail(tr.getAttribute('data-slug'));
  });
  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  categorySel.addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  document.getElementById('scope').addEventListener('change', function (e) { state.scope = e.target.value; renderBoard(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });

  renderBoard();
  if (state.detail) showDetail(state.detail);
})();
