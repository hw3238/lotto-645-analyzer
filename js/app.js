/*!
 * LOTTO 6/45 ANALYZER — app.js
 * UI 렌더링 · 차트(SVG) · localStorage 보관함 · 당첨 대조
 */
(function () {
  'use strict';

  var E = window.LottoEngine;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var STORE_KEY = 'lotto645.saved.v1';
  var GAME_LABELS = ['A', 'B', 'C', 'D', 'E'];
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var state = {
    meta: null,
    draws: [],
    statsByRound: {},
    stats: null,
    tab: 'recommend',
    mode: 'balanced',
    fixed: [],
    excluded: [],
    results: [],
    resultsMode: 'balanced',
    saved: [],
    freqSelected: null,
    checkPicked: [],
    drawsShown: 10,
    countdownTimer: null
  };

  // ---------------------------------------------------------------------------
  // 공통 유틸
  // ---------------------------------------------------------------------------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(n) { return Number(n).toLocaleString('en-US'); }
  function pct(x, digits) { return (x * 100).toFixed(digits === undefined ? 1 : digits) + '%'; }
  function ballColor(n) { return n <= 10 ? 'c1' : n <= 20 ? 'c2' : n <= 30 ? 'c3' : n <= 40 ? 'c4' : 'c5'; }
  function ballHTML(n, size) {
    return '<span class="ball ' + ballColor(n) + (size ? ' ' + size : '') + '">' + n + '</span>';
  }
  function ballsHTML(nums, size) {
    return nums.map(function (n) { return ballHTML(n, size); }).join('');
  }
  function weekdayKR(dateStr) {
    var p = dateStr.split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return ['일', '월', '화', '수', '목', '금', '토'][d.getUTCDay()];
  }
  function kstParts(ms) {
    var k = new Date(ms + 9 * 3600000);
    return {
      y: k.getUTCFullYear(), mo: k.getUTCMonth() + 1, d: k.getUTCDate(),
      wd: ['일', '월', '화', '수', '목', '금', '토'][k.getUTCDay()],
      h: k.getUTCHours(), mi: k.getUTCMinutes()
    };
  }
  function pad2(x) { return (x < 10 ? '0' : '') + x; }
  function fmtSavedAt(iso) {
    var p = kstParts(new Date(iso).getTime());
    return p.y + '.' + pad2(p.mo) + '.' + pad2(p.d) + ' ' + pad2(p.h) + ':' + pad2(p.mi);
  }
  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  function copyText(text, okMsg) {
    function done() { toast(okMsg || '복사했습니다'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }
  function fallbackCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('복사에 실패했습니다'); }
    document.body.removeChild(ta);
  }

  // ---------------------------------------------------------------------------
  // 탭
  // ---------------------------------------------------------------------------
  var TABS = ['recommend', 'stats', 'lookup', 'saved'];
  function showTab(name, keepScroll) {
    if (TABS.indexOf(name) < 0) name = 'recommend';
    state.tab = name;
    $$('.tab-btn').forEach(function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.tab-panel').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== name; });
    try { history.replaceState(null, '', '#' + name); } catch (e) { /* noop */ }
    if (!keepScroll) window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------------------
  // HERO — 최신 회차 · 다음 추첨 카운트다운
  // ---------------------------------------------------------------------------
  function nextDrawTarget() {
    var last = state.stats.latest;
    var base = new Date(last.date + 'T20:35:00+09:00').getTime();
    return { round: last.round + 1, time: base + 7 * 86400000 };
  }
  function countdownHTML() {
    var t = nextDrawTarget();
    var now = Date.now();
    var p = kstParts(t.time);
    var dateLabel = pad2(p.mo) + '월 ' + pad2(p.d) + '일 (' + p.wd + ') ' + pad2(p.h) + ':' + pad2(p.mi);
    if (now < t.time) {
      var diff = t.time - now;
      var d = Math.floor(diff / 86400000);
      var h = Math.floor((diff % 86400000) / 3600000);
      var m = Math.floor((diff % 3600000) / 60000);
      return '<span class="cd-label">다음 추첨 제' + t.round + '회</span>' +
        '<span class="cd-time">D-' + d + ' · ' + dateLabel + '</span>';
    }
    return '<span class="cd-label">제' + t.round + '회 추첨 시각 경과</span>' +
      '<span class="cd-time">최신 결과는 동행복권에서 확인</span>';
  }
  function updateCountdown() {
    var el = $('#countdown');
    if (el) el.innerHTML = countdownHTML();
  }

  function renderHero() {
    var st = state.stats, latest = st.latest;
    var prize = latest.firstPrize;
    var prizeText = prize ? '₩ ' + fmt(prize) : '—';
    var prizeSub = prize ? '<small>약 ' + (prize / 1e8).toFixed(1) + '억원</small>' : '';
    $('#hero').innerHTML =
      '<div class="hero-top">' +
        '<div>' +
          '<div class="hero-round"><span class="round-no">제 ' + fmt(latest.round) + '회</span>' +
            '<span class="round-date">' + latest.date + ' (' + weekdayKR(latest.date) + ') 추첨</span></div>' +
          '<div class="hero-sub">LATEST · 동행복권 6/45</div>' +
        '</div>' +
        '<div class="countdown" id="countdown">' + countdownHTML() + '</div>' +
      '</div>' +
      '<div class="hero-balls">' + ballsHTML(latest.numbers, 'ball-lg') +
        '<span class="ball-sep">+</span>' + ballHTML(latest.bonus, 'ball-lg') + '</div>' +
      '<div class="hero-meta">' +
        '<div class="hero-meta-item"><span>1등 당첨자</span><b>' + (latest.firstWinners ? fmt(latest.firstWinners) + '명' : '없음') + '</b></div>' +
        '<div class="hero-meta-item"><span>분석 회차</span><b>' + fmt(st.firstRound) + ' – ' + fmt(st.lastRound) + '회</b></div>' +
        '<div class="hero-meta-item prize"><span>1등 1인당 당첨금</span><b title="' + (prize ? fmt(prize) + '원' : '') + '">' + prizeText + ' ' + prizeSub + '</b></div>' +
      '</div>';
  }

  // ---------------------------------------------------------------------------
  // 추천 모드
  // ---------------------------------------------------------------------------
  function poolInfo() { return (state.meta && state.meta.pool) || null; }

  function modeSub(mode) {
    var st = state.stats, pool = poolInfo();
    if (mode === 'balanced') {
      return pool ? '후보 조합 ' + pct(pool.balanced.ratio) + ' · 역대 적합 ' + pct(st.passBalanced / st.n) : '역대 분포에 맞춘 조합';
    }
    if (mode === 'cold') return '최장 미출현 ' + st.maxGapNum + '번 · ' + st.maxGap + '회';
    if (mode === 'hot') return '최근 52회 1위 ' + st.hot52[0] + '번 · ' + st.recent52[st.hot52[0]] + '회';
    return pool ? '후보 조합 ' + pct(pool.antiCrowd.ratio) + ' · 독식 회피' : '32~45 집중 · 패턴 회피';
  }

  function renderModeGrid() {
    var keys = ['balanced', 'cold', 'hot', 'anti'];
    $('#modeGrid').innerHTML = keys.map(function (k) {
      var m = E.MODES[k];
      return '<button type="button" class="mode-card' + (k === state.mode ? ' active' : '') + '" data-mode="' + k + '" role="tab" aria-selected="' + (k === state.mode) + '">' +
        '<span class="mode-top"><span class="mode-idx">' + m.idx + '</span><span class="mode-en">' + m.en + '</span></span>' +
        '<strong class="mode-name">' + m.name + '</strong>' +
        '<span class="mode-sub">' + modeSub(k) + '</span>' +
      '</button>';
    }).join('');
    renderModeDesc();
  }

  function modeDescHTML(mode) {
    var st = state.stats, pool = poolInfo(), m = E.MODES[mode], extra = '';
    if (mode === 'balanced') {
      extra = ' 다섯 조건을 모두 만족하는 조합은 전체 8,145,060개 중 ' +
        (pool ? '<b>' + fmt(pool.balanced.count) + '개(' + pct(pool.balanced.ratio) + ')</b>' : '일부') +
        '이며, 역대 당첨 조합 1,256회 중 <b>' + st.passBalanced + '회(' + pct(st.passBalanced / st.n) + ')</b>가 이 조건을 통과했습니다.';
    } else if (mode === 'cold') {
      extra = ' 현재 최장 미출현: ' + st.gapOrder.slice(0, 3).map(function (n) {
        return '<b>' + n + '번(' + st.gap[n] + '회)</b>';
      }).join(', ') + '.';
    } else if (mode === 'hot') {
      extra = ' 최근 52회 최다 출현: ' + st.hot52.slice(0, 3).map(function (n) {
        return '<b>' + n + '번(' + st.recent52[n] + '회)</b>';
      }).join(', ') + '.';
    } else {
      extra = ' 이 조건을 만족하는 조합은 전체 8,145,060개 중 ' +
        (pool ? '<b>' + fmt(pool.antiCrowd.count) + '개(' + pct(pool.antiCrowd.ratio) + ')</b>' : '일부') +
        '입니다. 당첨 확률은 그대로 1/8,145,060이며, 흔히 몰리는 번호를 피해 1등 분배금을 지키는 쪽으로 편향합니다.';
    }
    return '<b>' + m.name + '</b> · ' + m.desc + extra;
  }
  function renderModeDesc() {
    $('#modeDesc').innerHTML = modeDescHTML(state.mode);
  }

  function setMode(mode) {
    if (!E.MODES[mode]) return;
    state.mode = mode;
    $$('#modeGrid .mode-card').forEach(function (b) {
      var on = b.getAttribute('data-mode') === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    renderModeDesc();
    generateAndRender();
  }

  // ---------------------------------------------------------------------------
  // 고정수 · 제외수
  // ---------------------------------------------------------------------------
  function buildFilterGrid() {
    var html = '';
    for (var n = 1; n <= 45; n++) {
      html += '<button type="button" class="num-tile ' + ballColor(n) + '" data-n="' + n + '" aria-label="' + n + '번">' + n + '</button>';
    }
    $('#filterGrid').innerHTML = html;
  }
  function filterStateOf(n) {
    if (state.fixed.indexOf(n) >= 0) return 'fixed';
    if (state.excluded.indexOf(n) >= 0) return 'excluded';
    return 'none';
  }
  function cycleFilter(n) {
    var cur = filterStateOf(n);
    if (cur === 'none') {
      if (state.fixed.length >= 5) { toast('고정수는 최대 5개까지 선택할 수 있습니다'); return; }
      state.fixed.push(n);
    } else if (cur === 'fixed') {
      state.fixed = state.fixed.filter(function (x) { return x !== n; });
      state.excluded.push(n);
    } else {
      state.excluded = state.excluded.filter(function (x) { return x !== n; });
    }
    state.fixed.sort(function (a, b) { return a - b; });
    state.excluded.sort(function (a, b) { return a - b; });
    renderFilter();
    generateAndRender();
  }
  function renderFilter() {
    $$('#filterGrid .num-tile').forEach(function (b) {
      var n = +b.getAttribute('data-n');
      var s = filterStateOf(n);
      b.classList.toggle('fixed', s === 'fixed');
      b.classList.toggle('excluded', s === 'excluded');
    });
    var html = '';
    if (!state.fixed.length && !state.excluded.length) {
      html = '<span class="filter-chip">선택 없음 · 전체 45개 번호에서 추첨</span>';
    } else {
      if (state.fixed.length) html += '<span class="filter-chip fixed">고정 ' + state.fixed.length + '개 · ' + state.fixed.join(' ') + '</span>';
      if (state.excluded.length) html += '<span class="filter-chip excluded">제외 ' + state.excluded.length + '개 · ' + state.excluded.join(' ') + '</span>';
    }
    $('#filterSummary').innerHTML = html;
  }
  function resetFilter() {
    state.fixed = [];
    state.excluded = [];
    renderFilter();
    generateAndRender();
  }

  // ---------------------------------------------------------------------------
  // 추천 결과
  // ---------------------------------------------------------------------------
  function isSaved(mode, nums) {
    var key = nums.join(',');
    return state.saved.some(function (s) { return s.mode === mode && s.nums.join(',') === key; });
  }

  function gameRowHTML(g, i) {
    var relaxed = g.relaxed > 0 ? '<span class="warn">제약 일부 완화</span>' : '';
    var extra = state.resultsMode === 'anti' ? '<span>32+ <b>' + g.count32 + '</b></span>' : '';
    var saved = isSaved(state.resultsMode, g.nums);
    return '<div class="game-row" style="animation-delay:' + (i * 45) + 'ms">' +
      '<div class="game-label">' + GAME_LABELS[i] + '</div>' +
      '<div class="game-main">' +
        '<div class="game-balls">' + ballsHTML(g.nums) + '</div>' +
        '<div class="game-stats">' +
          '<span>합계 <b>' + g.sum + '</b></span>' +
          '<span>홀짝 <b>' + g.odd + ':' + g.even + '</b></span>' +
          '<span>저고 <b>' + g.low + ':' + g.high + '</b></span>' +
          '<span>AC <b>' + g.ac + '</b></span>' +
          '<span>연속쌍 <b>' + g.consecutivePairs + '</b></span>' +
          '<span>구간 <b>' + g.decadeKinds + '/5</b></span>' +
          extra + relaxed +
        '</div>' +
      '</div>' +
      '<div class="game-actions">' +
        '<button type="button" class="icon-btn" data-action="copy" data-idx="' + i + '" aria-label="' + GAME_LABELS[i] + ' 게임 복사" title="번호만 복사">' +
          '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>' +
        '</button>' +
        '<button type="button" class="icon-btn' + (saved ? ' saved' : '') + '" data-action="save" data-idx="' + i + '" aria-label="' + GAME_LABELS[i] + ' 게임 보관함에 저장" title="보관함에 저장">' +
          '<svg viewBox="0 0 24 24" width="16" height="16" fill="' + (saved ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 17l-5.2 2.7 1-5.9L3.5 9.7l5.9-.8z"/></svg>' +
        '</button>' +
      '</div>' +
    '</div>';
  }

  function renderGames(errorMsg) {
    var box = $('#games');
    if (errorMsg) {
      box.innerHTML = '<div class="games-error">' + esc(errorMsg) + '</div>';
      return;
    }
    box.innerHTML = state.results.map(function (g, i) { return gameRowHTML(g, i); }).join('');
  }

  function renderResultMeta() {
    var m = E.MODES[state.resultsMode];
    $('#resultMode').textContent = m.name + ' · ' + state.stats.lastRound + '회 데이터 기준';
  }

  function renderModeNote() {
    var st = state.stats, mode = state.resultsMode, games = state.results, el = $('#modeNote');
    if (!games.length) { el.innerHTML = ''; return; }
    var html = '';
    if (mode === 'balanced') {
      var okAll = games.every(function (g) { return g.relaxed === 0; });
      html = '5게임 모두 <b>홀짝 2:4~4:2 · 저고 2:4~4:2 · 합계 100~170 · AC≥7 · 구간 4개 이상</b> 조건' +
        (okAll ? '을 통과했습니다.' : '을 기본으로 하되, 고정수·제외수 조건을 우선해 일부 게임은 통계 조건을 완화했습니다.') +
        ' 역대 당첨 조합의 ' + pct(st.passBalanced / st.n) + '가 같은 조건을 통과합니다.';
    } else if (mode === 'cold') {
      var gaps = [];
      games.forEach(function (g) { g.nums.forEach(function (n) { gaps.push(st.gap[n]); }); });
      var meanSel = gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length;
      var allGap = 0; for (var n = 1; n <= 45; n++) allGap += st.gap[n];
      html = '선택된 30개 번호의 평균 미출현 <b>' + meanSel.toFixed(1) + '회</b> (전체 45개 평균 ' + (allGap / 45).toFixed(1) + '회) · 최장 미출현 <b>' + st.maxGapNum + '번 ' + st.maxGap + '회</b>.' +
        '<br>※ 독립 추첨이라 오래 안 나온 번호가 다음 회차에 더 잘 나오지는 않습니다. 가중치를 둔 추출 방식입니다.';
    } else if (mode === 'hot') {
      var f = 0, r = 0, c = 0;
      games.forEach(function (g) { g.nums.forEach(function (n) { f += st.freq[n]; r += st.recent52[n]; c++; }); });
      html = '선택된 30개 번호의 평균 출현 <b>' + (f / c).toFixed(1) + '회</b> (전체 평균 ' + st.freqMean.toFixed(1) + '회) · 최근 52회 평균 <b>' + (r / c).toFixed(1) + '회</b> (전체 평균 ' + st.recent52Mean.toFixed(1) + '회).' +
        '<br>※ 독립 추첨이라 자주 나온 번호가 다음 회차에 더 잘 나오지는 않습니다. 가중치를 둔 추출 방식입니다.';
    } else {
      var k32 = 0, births = 0, run3 = 0, ap3 = 0;
      games.forEach(function (g) { k32 += g.count32; births += g.birthdayCount; if (g.maxRun >= 3) run3++; if (g.ap3) ap3++; });
      html = '5게임 평균 <b>32~45 번호 ' + (k32 / games.length).toFixed(1) + '개</b> · 생일군(1~31) ' + (births / games.length).toFixed(1) + '개 · 연속 3수 ' + run3 + '게임 · 등차 3항 ' + ap3 + '게임.' +
        '<br>같은 확률 1/8,145,060이지만, 흔히 몰리는 조합을 피해 1등 당첨 시 분배금을 지키는 설계입니다.';
    }
    el.innerHTML = html;
  }

  function generateAndRender() {
    var res = E.generate(state.mode, state.stats, { count: 5, fixed: state.fixed, excluded: state.excluded });
    if (res.error) {
      state.results = [];
      state.resultsMode = state.mode;
      renderGames(res.error);
      $('#modeNote').innerHTML = '';
      renderResultMeta();
      return;
    }
    state.results = res.games;
    state.resultsMode = state.mode;
    renderGames();
    renderResultMeta();
    renderModeNote();
  }

  function buildAllCopyText() {
    var m = E.MODES[state.resultsMode];
    var lines = ['로또 6/45 추천 — ' + m.name + ' (' + state.stats.firstRound + '~' + state.stats.lastRound + '회 분석)'];
    state.results.forEach(function (g, i) { lines.push(GAME_LABELS[i] + '. ' + E.formatGame(g.nums)); });
    lines.push('※ 모든 조합의 당첨 확률은 1/8,145,060으로 동일');
    return lines.join('\n');
  }

  // ---------------------------------------------------------------------------
  // 보관함 (localStorage)
  // ---------------------------------------------------------------------------
  function loadSaved() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (s) { return s && Array.isArray(s.nums) && s.nums.length === 6 && E.MODES[s.mode]; });
    } catch (e) { return []; }
  }
  function persistSaved() {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(state.saved)); } catch (e) { /* noop */ }
  }
  function addSaved(mode, nums) {
    if (isSaved(mode, nums)) return false;
    state.saved.push({
      id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      mode: mode,
      nums: nums.slice(),
      savedAt: new Date().toISOString()
    });
    persistSaved();
    return true;
  }

  function savedItemHTML(s) {
    var g = E.gameStats(s.nums);
    var m = E.MODES[s.mode];
    return '<div class="saved-item" data-id="' + s.id + '">' +
      '<div class="saved-head">' +
        '<span class="saved-badge ' + s.mode + '">' + m.name + '</span>' +
        '<span>' + fmtSavedAt(s.savedAt) + ' 저장</span>' +
      '</div>' +
      '<div class="saved-balls">' + ballsHTML(s.nums) + '</div>' +
      '<div class="saved-stats">합계 ' + g.sum + ' · 홀짝 ' + g.odd + ':' + g.even + ' · 저고 ' + g.low + ':' + g.high + ' · AC ' + g.ac + ' · 연속쌍 ' + g.consecutivePairs + '</div>' +
      '<div class="saved-actions">' +
        '<button type="button" class="ghost-btn" data-act="copy" data-id="' + s.id + '">복사</button>' +
        '<button type="button" class="ghost-btn danger" data-act="delete" data-id="' + s.id + '">삭제</button>' +
      '</div>' +
    '</div>';
  }

  function renderSaved() {
    var countEl = $('#savedCount');
    if (!countEl) return;
    var list = $('#savedList');
    countEl.textContent = state.saved.length ? state.saved.length + '게임' : '';
    if (!state.saved.length) {
      list.innerHTML = '<div class="empty"><b>아직 보관한 번호가 없습니다</b>추천 탭에서 마음에 드는 게임의 ★ 버튼을 누르면 여기에 보관됩니다.<br>보관한 번호는 이 브라우저에만 저장됩니다.</div>';
      return;
    }
    var sorted = state.saved.slice().sort(function (a, b) { return String(b.savedAt).localeCompare(String(a.savedAt)); });
    list.innerHTML = sorted.map(savedItemHTML).join('');
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — KPI
  // ---------------------------------------------------------------------------
  function renderKpis() {
    var st = state.stats;
    var p = 6 / 45;
    var lo = st.freqMean - 1.96 * Math.sqrt(st.n * p * (1 - p));
    var hi = st.freqMean + 1.96 * Math.sqrt(st.n * p * (1 - p));
    var items = [
      { label: '분석 회차', value: fmt(st.n) + '<small>회</small>', sub: st.firstRound + '회 ' + st.firstDate + ' ~ ' + st.lastRound + '회 ' + st.lastDate, accent: true },
      { label: '총 추첨 번호', value: fmt(st.totalBalls) + '<small>개</small>', sub: fmt(st.n) + '회 × 6개' },
      { label: '평균 합계', value: st.sumMean.toFixed(1), sub: '표준편차 ' + st.sumSd.toFixed(1) + ' · 최소 ' + st.sumMin + ' / 최대 ' + st.sumMax },
      { label: '최다 출현 번호', value: st.top5[0] + '<small>번</small>', sub: fmt(st.topFreq) + '회 · 이론 평균 ' + st.freqMean.toFixed(1) + '회' },
      { label: '최저 출현 번호', value: st.minFreqNum + '<small>번</small>', sub: fmt(st.minFreq) + '회 · 기대범위 ' + Math.round(lo) + '~' + Math.round(hi) + '회' },
      { label: '최장 미출현', value: st.maxGapNum + '<small>번</small>', sub: st.maxGap + '회째 미출현 (마지막 제' + st.lastSeen[st.maxGapNum] + '회)' }
    ];
    $('#kpiGrid').innerHTML = items.map(function (k) {
      return '<div class="kpi"><span class="kpi-label">' + k.label + '</span>' +
        '<b class="kpi-value' + (k.accent ? ' accent' : '') + '">' + k.value + '</b>' +
        '<span class="kpi-sub">' + k.sub + '</span></div>';
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — 번호별 출현 빈도 (SVG)
  // ---------------------------------------------------------------------------
  function renderFreqChart() {
    var st = state.stats;
    var svg = $('#chartFreq');
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var W = 760, H = 250, padL = 34, padR = 8, padT = 16, padB = 24;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var yMin = 130, yMax = 195;
    var y = function (v) { return padT + plotH * (1 - (v - yMin) / (yMax - yMin)); };
    var baseY = padT + plotH;

    var defs = svgEl('defs');
    function grad(id, c1, c2) {
      var g = svgEl('linearGradient', { id: id, x1: 0, y1: 0, x2: 0, y2: 1 });
      g.appendChild(svgEl('stop', { offset: '0%', 'stop-color': c1 }));
      g.appendChild(svgEl('stop', { offset: '100%', 'stop-color': c2 }));
      defs.appendChild(g);
    }
    grad('freqN', '#44557a', '#222d45');
    grad('freqH', '#c8ff4d', '#5f8f0c');
    grad('freqC', '#3ad6ef', '#0e6a80');
    svg.appendChild(defs);

    // 가로 눈금
    [140, 150, 160, 170, 180, 190].forEach(function (v) {
      svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: y(v), y2: y(v), stroke: 'rgba(148,163,184,.09)', 'stroke-width': 1 }));
      var t = svgEl('text', { x: padL - 5, y: y(v) + 3, 'text-anchor': 'end', 'font-size': 9, fill: '#647086' });
      t.textContent = v;
      svg.appendChild(t);
    });
    svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: baseY, y2: baseY, stroke: 'rgba(148,163,184,.35)', 'stroke-width': 1 }));

    // 평균선
    var my = y(st.freqMean);
    svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: my, y2: my, stroke: 'rgba(34,211,238,.7)', 'stroke-width': 1, 'stroke-dasharray': '4 4' }));
    var mt = svgEl('text', { x: W - padR, y: my - 4, 'text-anchor': 'end', 'font-size': 9.5, fill: '#22d3ee' });
    mt.textContent = '평균 ' + st.freqMean.toFixed(1) + '회';
    svg.appendChild(mt);

    var top5 = {}, bottom5 = {};
    st.top5.forEach(function (n) { top5[n] = 1; });
    st.bottom5.forEach(function (n) { bottom5[n] = 1; });

    var slot = plotW / 45, bw = 11;
    for (var n = 1; n <= 45; n++) {
      var cx = padL + (n - 0.5) * slot;
      var val = st.freq[n];
      var top = y(val);
      var fill = top5[n] ? 'url(#freqH)' : bottom5[n] ? 'url(#freqC)' : 'url(#freqN)';
      var g = svgEl('g', { 'data-n': n });
      var hit = svgEl('rect', { x: padL + (n - 1) * slot, y: padT, width: slot, height: plotH, fill: 'transparent', class: 'freq-hit' });
      var rect = svgEl('rect', { x: cx - bw / 2, y: top, width: bw, height: Math.max(1, baseY - top), rx: 2.5, fill: fill, class: 'freq-bar' });
      var lbl = svgEl('text', {
        x: cx, y: baseY + 14, 'text-anchor': 'middle', 'font-size': 8.6,
        fill: top5[n] ? '#b4f82d' : bottom5[n] ? '#22d3ee' : '#7d8aa0',
        'font-weight': (top5[n] || bottom5[n]) ? 700 : 400
      });
      lbl.textContent = n;
      var title = svgEl('title');
      title.textContent = n + '번: ' + val + '회';
      g.appendChild(hit);
      g.appendChild(rect);
      g.appendChild(lbl);
      g.appendChild(title);
      (function (num) {
        g.addEventListener('click', function () { selectFreq(num); });
      })(n);
      svg.appendChild(g);
    }

    // insight
    var st2 = st;
    var hiAll = Math.max.apply(null, st2.freq.slice(1));
    var loAll = Math.min.apply(null, st2.freq.slice(1));
    var p = 6 / 45;
    var sd = Math.sqrt(st2.n * p * (1 - p));
    var sig = 1.96 * sd;
    var lo = st2.freqMean - sig, hi = st2.freqMean + sig;
    var outside = 0;
    for (var q = 1; q <= 45; q++) if (st2.freq[q] < lo || st2.freq[q] > hi) outside++;
    $('#freqInsight').innerHTML = '<b>' + st2.top5[0] + '번</b>이 ' + fmt(st2.topFreq) + '회(' + pct(st2.topFreq / st2.n) + ')로 가장 많고, <b>' + st2.minFreqNum + '번</b>이 ' + fmt(st2.minFreq) + '회(' + pct(st2.minFreq / st2.n) + ')로 가장 적습니다. ' +
      '45개 번호 이론 평균은 ' + st2.freqMean.toFixed(1) + '회, 표본 변동(1σ)은 약 ' + sd.toFixed(1) + '회입니다. 95% 기대범위(약 ' + Math.round(lo) + '~' + Math.round(hi) + '회) 밖의 번호는 ' + outside + '개이며, ' +
      '관측 편차(' + (hiAll - loAll) + '회)는 45개 번호를 동시에 비교할 때 우연으로 충분히 생길 수 있는 크기입니다. 번호마다 편차가 있어도 이는 다음 회차 확률을 바꾸지 않습니다.';
    $('#freqInfo').innerHTML = '막대를 누르면 해당 번호의 상세가 표시됩니다.';
    state.freqSelected = null;
  }

  function selectFreq(n) {
    var st = state.stats;
    state.freqSelected = n;
    $$('#chartFreq g').forEach(function (g) {
      var rect = g.querySelector('.freq-bar');
      if (!rect) return;
      if (+g.getAttribute('data-n') === n) {
        rect.setAttribute('stroke', '#ffffff');
        rect.setAttribute('stroke-width', '1.6');
      } else {
        rect.removeAttribute('stroke');
        rect.removeAttribute('stroke-width');
      }
    });
    var diff = st.freq[n] - st.freqMean;
    $('#freqInfo').innerHTML =
      ballHTML(n, 'ball-xs') +
      '<span class="ci-main">' + n + '번 · ' + fmt(st.freq[n]) + '회 (' + pct(st.freq[n] / st.n) + ')</span>' +
      '<span class="ci-sub">평균 대비 ' + (diff >= 0 ? '+' : '−') + Math.abs(diff).toFixed(1) +
      ' · 미출현 ' + st.gap[n] + '회 · 마지막 출현 제' + fmt(st.lastSeen[n]) + '회 · 최근 52회 ' + st.recent52[n] + '회</span>';
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — 미출현 회차
  // ---------------------------------------------------------------------------
  function renderGapList() {
    var st = state.stats;
    var top = st.gapOrder.slice(0, 15);
    var max = st.gap[top[0]] || 1;
    $('#gapList').innerHTML = top.map(function (n, i) {
      var g = st.gap[n];
      return '<div class="gap-row' + (i < 3 ? ' top' : '') + '">' +
        '<span class="gap-rank">' + pad2(i + 1) + '</span>' +
        ballHTML(n, 'ball-xs') +
        '<div class="gap-track"><div class="gap-fill" style="width:' + Math.max(5, g / max * 100).toFixed(1) + '%"></div></div>' +
        '<span class="gap-val">' + g + '회</span>' +
        '<span class="gap-last">제' + fmt(st.lastSeen[n]) + '회</span>' +
      '</div>';
    }).join('');
    var sum15 = 0;
    top.forEach(function (n) { sum15 += st.gap[n]; });
    var sumAll = 0;
    for (var n = 1; n <= 45; n++) sumAll += st.gap[n];
    $('#gapInsight').innerHTML = '<b>' + st.maxGapNum + '번</b>이 ' + st.maxGap + '회(제' + fmt(st.lastSeen[st.maxGapNum]) + '회 이후)로 가장 오래 나오지 않았고, ' +
      st.gapOrder.slice(1, 3).map(function (n) { return n + '번 ' + st.gap[n] + '회'; }).join(', ') + '가 뒤를 잇습니다. ' +
      '상위 15개 번호 평균 미출현 ' + (sum15 / 15).toFixed(1) + '회 · 45개 전체 평균 ' + (sumAll / 45).toFixed(1) + '회. ' +
      '※ 독립 추첨이므로 오래 안 나온 번호의 다음 회차 확률도 그대로 6/45입니다.';
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — 합계 분포
  // ---------------------------------------------------------------------------
  function renderSumChart() {
    var st = state.stats;
    var chips = [
      ['평균', st.sumMean.toFixed(1)],
      ['표준편차', st.sumSd.toFixed(1)],
      ['최소', st.sumMin + ' (제' + st.sumMinRound + '회)'],
      ['최대', st.sumMax + ' (제' + st.sumMaxRound + '회)'],
      ['100~170 비중', pct(st.sumIn / st.n)]
    ];
    $('#sumChips').innerHTML = chips.map(function (c) {
      return '<span class="stat-chip">' + c[0] + '<b>' + c[1] + '</b></span>';
    }).join('');

    var svg = $('#chartSum');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var W = 380, H = 200, padL = 26, padR = 8, padT = 28, padB = 24;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var baseY = padT + plotH;
    var maxC = 0;
    st.sumBins.forEach(function (b) { if (b.count > maxC) maxC = b.count; });
    var y = function (v) { return baseY - (v / maxC) * plotH; };
    var xOfSum = function (s) { return padL + ((s - 40) / 200) * plotW; };

    var defs = svgEl('defs');
    var g1 = svgEl('linearGradient', { id: 'sumG', x1: 0, y1: 0, x2: 0, y2: 1 });
    g1.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#3ad6ef' }));
    g1.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#136079' }));
    defs.appendChild(g1);
    svg.appendChild(defs);

    // 균형 합계 구간 음영 (100~170)
    var bx1 = xOfSum(100), bx2 = xOfSum(170);
    svg.appendChild(svgEl('rect', { x: bx1, y: padT - 4, width: bx2 - bx1, height: plotH + 4, fill: 'rgba(180,248,45,.09)' }));
    svg.appendChild(svgEl('line', { x1: bx1, x2: bx1, y1: padT - 4, y2: baseY, stroke: 'rgba(180,248,45,.45)', 'stroke-width': 1, 'stroke-dasharray': '3 3' }));
    svg.appendChild(svgEl('line', { x1: bx2, x2: bx2, y1: padT - 4, y2: baseY, stroke: 'rgba(180,248,45,.45)', 'stroke-width': 1, 'stroke-dasharray': '3 3' }));
    var bt = svgEl('text', { x: (bx1 + bx2) / 2, y: 11, 'text-anchor': 'middle', 'font-size': 8.5, fill: '#b4f82d' });
    bt.textContent = '균형 구간 100–170';
    svg.appendChild(bt);

    // y 눈금
    [maxC, Math.round(maxC / 2)].forEach(function (v) {
      svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: y(v), y2: y(v), stroke: 'rgba(148,163,184,.1)', 'stroke-width': 1 }));
      var t = svgEl('text', { x: padL - 4, y: y(v) + 3, 'text-anchor': 'end', 'font-size': 8.5, fill: '#647086' });
      t.textContent = v;
      svg.appendChild(t);
    });

    var binW = plotW / 10;
    st.sumBins.forEach(function (b, i) {
      var bw = binW - 4;
      var x = padL + i * binW + 2;
      var top = y(b.count);
      var rect = svgEl('rect', { x: x, y: top, width: bw, height: Math.max(1, baseY - top), rx: 2.5, fill: 'url(#sumG)' });
      var title = svgEl('title');
      title.textContent = b.lo + '~' + (b.hi - 1) + ': ' + b.count + '회 (' + pct(b.count / st.n) + ')';
      rect.appendChild(title);
      svg.appendChild(rect);
      var lbl = svgEl('text', { x: padL + (i + 0.5) * binW, y: baseY + 13, 'text-anchor': 'middle', 'font-size': 8.5, fill: '#7d8aa0' });
      lbl.textContent = b.lo;
      svg.appendChild(lbl);
    });
    svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: baseY, y2: baseY, stroke: 'rgba(148,163,184,.35)', 'stroke-width': 1 }));

    // 평균선
    var mx = xOfSum(st.sumMean);
    svg.appendChild(svgEl('line', { x1: mx, x2: mx, y1: padT - 4, y2: baseY, stroke: 'rgba(34,211,238,.75)', 'stroke-width': 1, 'stroke-dasharray': '4 3' }));

    var maxBin = st.sumBins[0];
    st.sumBins.forEach(function (b) { if (b.count > maxBin.count) maxBin = b; });
    $('#sumInsight').innerHTML = '가장 많은 구간은 <b>' + maxBin.lo + '~' + (maxBin.hi - 1) + '</b> (' + maxBin.count + '회, ' + pct(maxBin.count / st.n) + '). ' +
      '평균 합계 ' + st.sumMean.toFixed(1) + '은 이론값 138(6개 평균 23)과 거의 같습니다. ' +
      '균형 통계형이 뽑는 구간(100~170)에 역대 ' + fmt(st.sumIn) + '회(' + pct(st.sumIn / st.n) + ')가 들어옵니다.';
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — 홀:짝 / 저:고
  // ---------------------------------------------------------------------------
  function ratioRows(dist) {
    var n = state.stats.n;
    var max = Math.max.apply(null, dist);
    var html = '';
    for (var k = 0; k <= 6; k++) {
      var zone = k >= 2 && k <= 4;
      html += '<div class="ratio-row' + (zone ? ' zone' : '') + '">' +
        '<span class="ratio-label">' + k + ' : ' + (6 - k) + '</span>' +
        '<div class="ratio-track"><div class="ratio-fill" style="width:' + (dist[k] / max * 100).toFixed(1) + '%"></div></div>' +
        '<span class="ratio-val">' + fmt(dist[k]) + '회 · ' + pct(dist[k] / n) + '</span>' +
      '</div>';
    }
    return html;
  }
  function renderRatioCharts() {
    var st = state.stats;
    $('#oddEvenList').innerHTML = ratioRows(st.oddDist);
    $('#lowHighList').innerHTML = ratioRows(st.lowDist);

    var oddTop = 0, oddZone = 0, lowTop = 0, lowZone = 0;
    for (var k = 0; k <= 6; k++) {
      if (st.oddDist[k] > st.oddDist[oddTop]) oddTop = k;
      if (st.lowDist[k] > st.lowDist[lowTop]) lowTop = k;
      if (k >= 2 && k <= 4) { oddZone += st.oddDist[k]; lowZone += st.lowDist[k]; }
    }
    $('#oddInsight').innerHTML = '가장 흔한 비율은 <b>홀 ' + oddTop + ' : 짝 ' + (6 - oddTop) + '</b> — ' + fmt(st.oddDist[oddTop]) + '회(' + pct(st.oddDist[oddTop] / st.n) + '). ' +
      '2:4~4:2 구간이 전체의 ' + pct(oddZone / st.n) + '를 차지합니다.';
    $('#lowInsight').innerHTML = '가장 흔한 비율은 <b>저 ' + lowTop + ' : 고 ' + (6 - lowTop) + '</b> — ' + fmt(st.lowDist[lowTop]) + '회(' + pct(st.lowDist[lowTop] / st.n) + '). ' +
      '2:4~4:2 구간이 전체의 ' + pct(lowZone / st.n) + '입니다.';
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — 구간(십 단위) 분포
  // ---------------------------------------------------------------------------
  function renderDecadeChart() {
    var st = state.stats;
    var labels = ['1–10', '11–20', '21–30', '31–40', '41–45'];
    var maxV = 0;
    for (var i = 0; i < 5; i++) {
      maxV = Math.max(maxV, st.decadeShare[i], st.decadeExpected[i]);
    }
    maxV *= 1.15;
    var html = '';
    for (var j = 0; j < 5; j++) {
      var sh = st.decadeShare[j], ex = st.decadeExpected[j];
      html += '<div class="dec-col">' +
        '<div class="dec-bar-wrap">' +
          '<div class="dec-bar" style="height:' + (sh / maxV * 100).toFixed(1) + '%"></div>' +
          '<div class="dec-exp" style="bottom:' + (ex / maxV * 100).toFixed(1) + '%"></div>' +
        '</div>' +
        '<span class="dec-pct">' + (sh * 100).toFixed(1) + '%</span>' +
        '<span class="dec-label">' + labels[j] + '</span>' +
        '<span class="dec-sub">기대 ' + (ex * 100).toFixed(1) + '%</span>' +
      '</div>';
    }
    $('#decChart').innerHTML = html;

    var maxIdx = 0, maxDev = 0;
    for (var k = 0; k < 5; k++) {
      if (st.decadeShare[k] > st.decadeShare[maxIdx]) maxIdx = k;
      var dev = Math.abs(st.decadeShare[k] - st.decadeExpected[k]) * 100;
      if (dev > maxDev) maxDev = dev;
    }
    $('#decInsight').innerHTML = '가장 비중이 큰 구간은 <b>' + labels[maxIdx] + '</b> (' + (st.decadeShare[maxIdx] * 100).toFixed(1) + '%). ' +
      '점선은 번호 개수 비율대로 기대되는 값(1–40 각 22.2%, 41–45 11.1%)이며, 관측값은 기대와 최대 ' + maxDev.toFixed(1) + '%p 차이로 거의 일치합니다. ' +
      '구간별 편중은 우연 변동 범위입니다.';
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — AC 값 분포
  // ---------------------------------------------------------------------------
  function renderAcChart() {
    var st = state.stats;
    var max = 0, i;
    for (i = 2; i <= 10; i++) if (st.acDist[i] > max) max = st.acDist[i];
    var html = '';
    for (i = 2; i <= 10; i++) {
      var hi = i >= 7;
      html += '<div class="bar-row' + (hi ? ' hi' : '') + '">' +
        '<span class="bar-label">AC ' + i + '</span>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + (st.acDist[i] / max * 100).toFixed(1) + '%"></div></div>' +
        '<span class="bar-val">' + fmt(st.acDist[i]) + '회 · ' + pct(st.acDist[i] / st.n) + '</span>' +
      '</div>';
    }
    $('#acChart').innerHTML = html;
    var top = 2;
    for (i = 2; i <= 10; i++) if (st.acDist[i] > st.acDist[top]) top = i;
    $('#acInsight').innerHTML = 'AC는 6개 번호 사이 15개 차이값이 얼마나 다양한지 나타내는 지표(0~10)입니다. ' +
      'AC≥7인 조합이 <b>' + fmt(st.acGe7) + '회(' + pct(st.acGe7 / st.n) + ')</b>로 대부분이고, 최빈값은 AC ' + top + '(' + fmt(st.acDist[top]) + '회, ' + pct(st.acDist[top] / st.n) + ')입니다. ' +
      '균형 통계형은 AC≥7을 조건으로 씁니다.';
  }

  // ---------------------------------------------------------------------------
  // 분석 탭 — 최근 52회 핫·콜드
  // ---------------------------------------------------------------------------
  function renderRecentHotCold() {
    var st = state.stats;
    function items(nums, map) {
      return nums.map(function (n) {
        return '<div class="hc-item">' + ballHTML(n, 'ball-xs') + '<span>' + n + '번</span><span class="hc-count">' + map[n] + '회</span></div>';
      }).join('');
    }
    $('#recentHotCold').innerHTML =
      '<div class="hc-group"><div class="hc-title hot">최근 52회 핫 TOP 5</div><div class="hc-list">' + items(st.hot52, st.recent52) + '</div></div>' +
      '<div class="hc-group"><div class="hc-title cold">최근 52회 콜드 BOTTOM 5</div><div class="hc-list">' + items(st.cold52, st.recent52) + '</div></div>';
    $('#hcInsight').innerHTML = '최근 52회에서 <b>' + st.hot52.slice(0, 3).join('·') + '번</b>이 ' + st.recent52[st.hot52[0]] + '회로 가장 많이, ' +
      '<b>' + st.cold52.join('·') + '번</b>이 ' + st.recent52[st.cold52[0]] + '회로 가장 적게 나왔습니다. ' +
      '52회 × 6개 = 312개 표본이라 변동이 크며, 전체 빈도 순위(' + st.top5.join(', ') + ')와는 다를 수 있습니다.';
  }

  function renderStats() {
    renderKpis();
    renderFreqChart();
    renderGapList();
    renderSumChart();
    renderRatioCharts();
    renderDecadeChart();
    renderAcChart();
    renderRecentHotCold();
  }

  // ---------------------------------------------------------------------------
  // 조회 탭 — 회차별 당첨번호
  // ---------------------------------------------------------------------------
  function drawCardHTML(d) {
    var g = E.gameStats(d.numbers);
    var meta = '<span>1등 <b>' + (d.firstWinners ? fmt(d.firstWinners) + '명' : '당첨자 없음') + '</b></span>';
    if (d.firstPrize) {
      meta += '<span>1등 1인당 <b>₩ ' + fmt(d.firstPrize) + '</b>' + (d.firstWinners ? ' <span class="hint">(약 ' + (d.firstPrize / 1e8).toFixed(1) + '억원)</span>' : '') + '</span>';
    }
    return '<div class="draw-card">' +
      '<div class="draw-head"><span class="draw-round">제 ' + fmt(d.round) + '회</span>' +
        '<span class="draw-date">' + d.date + ' (' + weekdayKR(d.date) + ')</span></div>' +
      '<div class="draw-balls">' + ballsHTML(d.numbers) + '<span class="ball-sep">+</span>' + ballHTML(d.bonus) + '</div>' +
      '<div class="draw-meta">' + meta + '</div>' +
      '<div class="draw-stats">' +
        '<span>합계 ' + g.sum + '</span><span>홀짝 ' + g.odd + ':' + g.even + '</span><span>저고 ' + g.low + ':' + g.high + '</span>' +
        '<span>AC ' + g.ac + '</span><span>연속쌍 ' + g.consecutivePairs + '</span><span>구간 ' + g.decadeKinds + '/5</span>' +
      '</div>' +
    '</div>';
  }

  function showDraw(round, opts) {
    var st = state.stats;
    var box = $('#roundResult');
    if (!(round >= st.firstRound && round <= st.lastRound) || Math.floor(round) !== round) {
      box.innerHTML = '<div class="draw-card"><div class="draw-meta">' + fmt(st.firstRound) + '회 ~ ' + fmt(st.lastRound) + '회 사이의 회차를 입력해 주세요.</div></div>';
      return false;
    }
    var d = state.statsByRound[round];
    box.innerHTML = drawCardHTML(d);
    var input = $('#roundInput');
    input.value = round;
    $$('#quickRounds .quick-chip').forEach(function (c) { c.classList.toggle('active', +c.getAttribute('data-round') === round); });
    if (opts && opts.scroll) {
      var y = box.getBoundingClientRect().top + window.pageYOffset - 70;
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
    return true;
  }

  function renderQuickRounds() {
    var st = state.stats;
    var html = '';
    for (var r = st.lastRound; r > st.lastRound - 5 && r >= st.firstRound; r--) {
      html += '<button type="button" class="quick-chip" data-round="' + r + '">제' + fmt(r) + '회' + (r === st.lastRound ? ' · 최신' : '') + '</button>';
    }
    $('#quickRounds').innerHTML = html;
  }

  // ---------------------------------------------------------------------------
  // 조회 탭 — 내 번호 전 회차 대조
  // ---------------------------------------------------------------------------
  function buildCheckGrid() {
    var html = '';
    for (var n = 1; n <= 45; n++) {
      html += '<button type="button" class="num-tile ' + ballColor(n) + '" data-n="' + n + '" aria-label="' + n + '번">' + n + '</button>';
    }
    $('#checkGrid').innerHTML = html;
  }
  function toggleCheck(n) {
    var i = state.checkPicked.indexOf(n);
    if (i >= 0) state.checkPicked.splice(i, 1);
    else if (state.checkPicked.length >= 6) { toast('번호는 6개까지만 선택할 수 있습니다'); return; }
    else state.checkPicked.push(n);
    state.checkPicked.sort(function (a, b) { return a - b; });
    renderCheckPicked();
  }
  function renderCheckPicked() {
    $$('#checkGrid .num-tile').forEach(function (b) {
      var n = +b.getAttribute('data-n');
      b.classList.toggle('picked', state.checkPicked.indexOf(n) >= 0);
    });
    $('#checkPicked').innerHTML = '선택 <b>' + state.checkPicked.length + '</b> / 6' +
      (state.checkPicked.length ? ' · ' + E.formatGame(state.checkPicked) : '');
  }
  function rankName(r) { return { 1: '1등', 2: '2등', 3: '3등', 4: '4등', 5: '5등' }[r] || ''; }

  function runCheck() {
    if (state.checkPicked.length !== 6) { toast('번호 6개를 모두 선택해 주세요'); return; }
    var nums = state.checkPicked.slice();
    var res = E.checkAgainstHistory(nums, state.draws);
    var st = state.stats;
    var html = '';
    if (res.best) {
      html += '<div class="check-best"><span class="big">' + rankName(res.best.rank) + '</span> 최고 등수 — 제' + fmt(res.best.round) + '회(' + res.best.date + ')에서 ' +
        res.best.match + '개' + (res.best.bonusHit ? ' + 보너스' : '') + ' 일치</div>';
    } else {
      html += '<div class="check-best none"><span class="big">3개 이상 일치 없음</span><br>선택한 번호 ' + E.formatGame(nums) + '는 역대 ' + fmt(st.n) + '회 중 3개 이상 일치한 회차가 없습니다.</div>';
    }
    var counts = '<div class="check-counts">';
    [1, 2, 3, 4, 5].forEach(function (r) {
      counts += '<span class="check-count">' + rankName(r) + '<b>' + fmt(res.counts[r]) + '회</b></span>';
    });
    counts += '</div>';
    html += counts;

    if (res.hits.length) {
      var shown = res.hits.slice(0, 30);
      html += '<div class="check-hits">' + shown.map(function (h) {
        return '<div class="check-hit">' +
          '<span class="hit-rank r' + h.rank + '">' + rankName(h.rank) + '</span>' +
          '<span class="hit-round">제' + fmt(h.round) + '회</span>' +
          '<span class="hit-date">' + h.date + '</span>' +
          '<span class="hit-match">' + h.match + '개' + (h.bonusHit ? ' + 보너스' : '') + ' 일치</span>' +
          '<div class="hit-balls">' + ballsHTML(h.numbers, 'ball-xs') + '<span class="ball-sep">+</span>' + ballHTML(h.bonus, 'ball-xs') + '</div>' +
        '</div>';
      }).join('') + '</div>';
      if (res.hits.length > 30) {
        html += '<p class="hint" style="margin-top:8px">… 3개 이상 일치한 회차가 모두 ' + res.hits.length + '회라 최근·상위 30회만 표시했습니다.</p>';
      }
    }
    html += '<p class="fineprint">※ 같은 번호로 1회부터 ' + fmt(st.lastRound) + '회까지 매 회차 구매했다고 가정한 대조입니다. 회차마다 독립 추첨이므로 이 기록이 다음 회차 확률을 높이지 않습니다. 모든 조합의 1게임당 당첨 확률은 1/8,145,060입니다.</p>';
    $('#checkResult').innerHTML = html;
  }
  function clearCheck() {
    state.checkPicked = [];
    renderCheckPicked();
    $('#checkResult').innerHTML = '';
  }

  // ---------------------------------------------------------------------------
  // 조회 탭 — 최근 회차 목록
  // ---------------------------------------------------------------------------
  function renderDrawList() {
    var st = state.stats;
    var rev = state.draws.slice().reverse();
    var shown = Math.min(state.drawsShown, rev.length);
    var html = rev.slice(0, shown).map(function (d) {
      return '<div class="draw-item" data-round="' + d.round + '">' +
        '<div class="draw-item-round"><b>제' + fmt(d.round) + '회</b><span>' + d.date + '</span></div>' +
        '<div class="draw-item-balls">' + ballsHTML(d.numbers, 'ball-xs') + '<span class="ball-sep">+</span>' + ballHTML(d.bonus, 'ball-xs') + '</div>' +
        '<span class="draw-item-extra">' + (d.firstWinners ? '1등 ' + fmt(d.firstWinners) + '명' : '1등 없음') + '</span>' +
      '</div>';
    }).join('');
    $('#drawList').innerHTML = html;
    $('#recentShown').textContent = '최근 ' + shown + '회 / 전체 ' + fmt(st.n) + '회';
    $('#btnMoreDraws').hidden = shown >= rev.length;
  }

  function initLookup() {
    var st = state.stats;
    $('#lookupRange').textContent = fmt(st.firstRound) + '–' + fmt(st.lastRound) + '회';
    renderQuickRounds();
    showDraw(st.lastRound);
    renderCheckPicked();
    renderDrawList();
  }

  // ---------------------------------------------------------------------------
  // 이벤트 바인딩
  // ---------------------------------------------------------------------------
  function bindEvents() {
    // 탭
    $('#tabbar').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.tab-btn');
      if (btn) showTab(btn.getAttribute('data-tab'));
    });

    // 모드
    $('#modeGrid').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.mode-card');
      if (btn) setMode(btn.getAttribute('data-mode'));
    });

    // 고정수·제외수
    $('#filterToggle').addEventListener('click', function () {
      var body = $('#filterBody');
      var open = body.hidden;
      body.hidden = !open;
      this.textContent = open ? '접기' : '펼치기';
      this.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    $('#filterGrid').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.num-tile');
      if (btn) cycleFilter(+btn.getAttribute('data-n'));
    });
    $('#filterReset').addEventListener('click', resetFilter);

    // 추천 결과 액션
    $('#games').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.icon-btn');
      if (!btn) return;
      var idx = +btn.getAttribute('data-idx');
      var g = state.results[idx];
      if (!g) return;
      var act = btn.getAttribute('data-action');
      if (act === 'copy') {
        copyText(E.formatGame(g.nums), GAME_LABELS[idx] + ' 게임 번호를 복사했습니다');
      } else if (act === 'save') {
        if (addSaved(state.resultsMode, g.nums)) {
          renderGames();
          renderSaved();
          toast(GAME_LABELS[idx] + ' 게임을 보관함에 저장했습니다');
        } else {
          toast('이미 보관함에 있습니다');
        }
      }
    });
    $('#btnRegen').addEventListener('click', function () {
      generateAndRender();
    });
    $('#btnCopyAll').addEventListener('click', function () {
      if (!state.results.length) return;
      copyText(buildAllCopyText(), '5게임 전체를 복사했습니다');
    });
    $('#btnSaveAll').addEventListener('click', function () {
      if (!state.results.length) return;
      var added = 0;
      state.results.forEach(function (g) { if (addSaved(state.resultsMode, g.nums)) added++; });
      renderGames();
      renderSaved();
      if (added === state.results.length) toast('5게임을 보관함에 저장했습니다');
      else if (added > 0) toast(added + '게임 추가 저장 · ' + (state.results.length - added) + '게임은 이미 보관 중');
      else toast('이미 모두 보관함에 있습니다');
    });

    // 보관함
    $('#savedList').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-act]');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      var item = state.saved.filter(function (s) { return s.id === id; })[0];
      if (!item) return;
      var act = btn.getAttribute('data-act');
      if (act === 'copy') {
        copyText(E.formatGame(item.nums), '번호를 복사했습니다');
      } else if (act === 'delete') {
        state.saved = state.saved.filter(function (s) { return s.id !== id; });
        persistSaved();
        renderSaved();
        if (state.tab === 'recommend') renderGames();
        toast('보관함에서 삭제했습니다');
      }
    });
    $('#btnClearSaved').addEventListener('click', function () {
      if (!state.saved.length) { toast('보관함이 이미 비어 있습니다'); return; }
      if (!window.confirm('보관함의 ' + state.saved.length + '게임을 모두 삭제할까요?')) return;
      state.saved = [];
      persistSaved();
      renderSaved();
      renderGames();
      toast('보관함을 비웠습니다');
    });

    // 회차 조회
    $('#roundForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = parseInt($('#roundInput').value, 10);
      if (!v) { toast('회차를 입력해 주세요'); return; }
      var ok = showDraw(v, { scroll: false });
      if (!ok) toast('조회할 수 없는 회차입니다');
    });
    $('#quickRounds').addEventListener('click', function (ev) {
      var chip = ev.target.closest('.quick-chip');
      if (chip) showDraw(+chip.getAttribute('data-round'));
    });
    $('#drawList').addEventListener('click', function (ev) {
      var item = ev.target.closest('.draw-item');
      if (item) showDraw(+item.getAttribute('data-round'), { scroll: true });
    });
    $('#btnMoreDraws').addEventListener('click', function () {
      state.drawsShown += 20;
      renderDrawList();
    });

    // 대조
    $('#checkGrid').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.num-tile');
      if (btn) toggleCheck(+btn.getAttribute('data-n'));
    });
    $('#btnCheck').addEventListener('click', runCheck);
    $('#btnCheckClear').addEventListener('click', clearCheck);
  }

  // ---------------------------------------------------------------------------
  // 시작
  // ---------------------------------------------------------------------------
  function init() {
    state.saved = loadSaved();
    bindEvents();

    fetch('data/lotto_history.json', { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (raw) {
        state.meta = raw.meta || null;
        state.draws = E.parseDraws(raw.draws);
        state.draws.forEach(function (d) { state.statsByRound[d.round] = d; });
        state.stats = E.analyze(state.draws, state.meta);

        var st = state.stats;
        $('#dataPill').innerHTML = '<i></i><span>' + fmt(st.firstRound) + '–' + fmt(st.lastRound) + '회 · ' + st.lastDate + '</span>';

        renderHero();
        renderModeGrid();
        buildFilterGrid();
        renderFilter();
        buildCheckGrid();
        generateAndRender();
        renderStats();
        initLookup();
        renderSaved();
        state.countdownTimer = setInterval(updateCountdown, 30000);

        var initial = (location.hash || '').replace('#', '');
        showTab(TABS.indexOf(initial) >= 0 ? initial : 'recommend', true);
      })
      .catch(function (err) {
        $('#dataPill').innerHTML = '<i style="background:#ff5c6c"></i><span>데이터 로드 실패</span>';
        $('#hero').innerHTML = '<div class="games-error">데이터를 불러오지 못했습니다 (' + esc(String((err && err.message) || err)) + ').<br>잠시 후 새로고침해 주세요.</div>';
        $('#games').innerHTML = '<div class="games-error">데이터를 불러오지 못해 추천을 만들 수 없습니다.</div>';
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
