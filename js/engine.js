/*!
 * LOTTO 6/45 ANALYZER — engine.js
 * 순수 계산 엔진 (DOM 의존 없음). 브라우저에서는 window.LottoEngine, Node 에서는 module.exports.
 *
 * 솔직한 통계 원칙:
 *  - 로또 6/45 는 회차마다 독립적인 균등 추첨이다. 어떤 6개 조합이든 당첨 확률은 1/8,145,060 으로 같다.
 *  - 이 엔진의 모드는 "당첨 확률을 높이는" 도구가 아니라
 *      ① 역대 당첨 조합의 분포에 맞춘 조합 필터(균형)
 *      ② 오래 안 나온 번호 / 자주 나온 번호 가중 추출(미출현·고빈도)
 *      ③ 당첨 시 분배금을 지키기 위한 '독식 회피' 설계(저중복)
 *    를 제공한다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LottoEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TOTAL_COMBOS = 8145060; // C(45, 6)
  var U32 = 4294967296;
  var hasCrypto = typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function';

  // ---------------------------------------------------------------------------
  // 난수 (가능하면 crypto, 없으면 Math.random)
  // ---------------------------------------------------------------------------
  function rand() {
    if (hasCrypto) {
      var a = new Uint32Array(1);
      globalThis.crypto.getRandomValues(a);
      return a[0] / U32;
    }
    return Math.random();
  }
  function randInt(n) {
    if (!hasCrypto) return Math.floor(Math.random() * n);
    var a = new Uint32Array(1);
    var limit = Math.floor(U32 / n) * n;
    do { globalThis.crypto.getRandomValues(a); } while (a[0] >= limit);
    return a[0] % n;
  }

  // ---------------------------------------------------------------------------
  // 조합 지표
  // ---------------------------------------------------------------------------
  function sumOf(n) { var s = 0; for (var i = 0; i < n.length; i++) s += n[i]; return s; }
  function oddCount(n) { var c = 0; for (var i = 0; i < n.length; i++) if (n[i] % 2) c++; return c; }
  function lowCount(n) { var c = 0; for (var i = 0; i < n.length; i++) if (n[i] <= 22) c++; return c; } // 저 1~22 / 고 23~45
  function decadeOf(x) { return Math.min(4, Math.floor((x - 1) / 10)); } // 0:1~10 1:11~20 2:21~30 3:31~40 4:41~45

  /** AC 값 = 서로 다른 양의 차이 개수 − (k−1). 6개면 0~10. */
  function acValue(nums) {
    var set = {};
    var distinct = 0;
    for (var i = 0; i < nums.length; i++) {
      for (var j = i + 1; j < nums.length; j++) {
        var d = nums[j] - nums[i];
        if (!set[d]) { set[d] = 1; distinct++; }
      }
    }
    return distinct - (nums.length - 1);
  }

  function maxRunOf(nums) {
    var run = 1, max = 1, pairs = 0;
    for (var i = 1; i < nums.length; i++) {
      if (nums[i] === nums[i - 1] + 1) { run++; pairs++; if (run > max) max = run; }
      else run = 1;
    }
    return { maxRun: max, pairs: pairs };
  }

  /** a<b<c 이고 a+c = 2b 인 세 수가 조합 안에 있는지 (등차 3항) */
  function hasArithmeticTriple(nums) {
    var set = {};
    for (var i = 0; i < nums.length; i++) set[nums[i]] = 1;
    for (var a = 0; a < nums.length; a++) {
      for (var c = a + 1; c < nums.length; c++) {
        var s = nums[a] + nums[c];
        if (s % 2 === 0 && set[s / 2]) return true;
      }
    }
    return false;
  }

  /** 한 조합의 모든 지표 */
  function gameStats(nums) {
    var sorted = nums.slice().sort(function (a, b) { return a - b; });
    var odds = oddCount(sorted);
    var lows = lowCount(sorted);
    var decades = [0, 0, 0, 0, 0];
    var lasts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    var count32 = 0, count1to12 = 0, i;
    for (i = 0; i < sorted.length; i++) {
      decades[decadeOf(sorted[i])]++;
      lasts[sorted[i] % 10]++;
      if (sorted[i] >= 32) count32++;
      if (sorted[i] <= 12) count1to12++;
    }
    var maxDecade = 0, maxLastDigit = 0, decadeKinds = 0;
    for (i = 0; i < 5; i++) { if (decades[i] > maxDecade) maxDecade = decades[i]; if (decades[i] > 0) decadeKinds++; }
    for (i = 0; i < 10; i++) if (lasts[i] > maxLastDigit) maxLastDigit = lasts[i];
    var runs = maxRunOf(sorted);
    return {
      nums: sorted,
      sum: sumOf(sorted),
      odd: odds, even: sorted.length - odds,
      low: lows, high: sorted.length - lows,
      ac: acValue(sorted),
      maxRun: runs.maxRun,
      consecutivePairs: runs.pairs,
      hasThreeConsec: runs.maxRun >= 3,
      ap3: hasArithmeticTriple(sorted),
      decades: decades,
      decadeKinds: decadeKinds,
      maxDecade: maxDecade,
      maxLastDigit: maxLastDigit,
      count32: count32,
      count1to12: count1to12,
      birthdayCount: sorted.length - count32, // 1~31 = 생일 번호대
      highCount: sorted.length - lows
    };
  }

  // ---------------------------------------------------------------------------
  // 모드별 제약
  // ---------------------------------------------------------------------------
  /** 균형 통계형 제약 5가지. 위반 개수를 돌려준다(0 = 통과). */
  function balancedViolations(g) {
    var v = 0;
    if (!(g.odd >= 2 && g.odd <= 4)) v++;
    if (!(g.low >= 2 && g.low <= 4)) v++;
    if (!(g.sum >= 100 && g.sum <= 170)) v++;
    if (!(g.ac >= 7)) v++;
    if (!(g.decadeKinds >= 4)) v++;
    return v;
  }
  /** 독식 최소화(저중복) 제약: 검증된 쏠림 회피(32~45 ≥3개 · 1~12 ≤2개) + 보기 좋은 취향 필터 */
  function antiViolations(g) {
    var v = 0;
    // 데이터 검증 통과 (1~800회·801~1256회 양 구간 일관)
    if (!(g.count32 >= 3)) v++;
    if (!(g.count1to12 <= 2)) v++;
    // 취향 필터 (데이터상 독식 감소 근거 미입증 — 보기 좋은 조합 분산용)
    if (g.maxRun >= 3) v++;
    if (g.ap3) v++;
    if (g.maxDecade >= 4) v++;
    if (g.maxLastDigit >= 4) v++;
    return v;
  }
  function isLooseOk(g) {
    return g.sum >= 90 && g.sum <= 190 && g.odd >= 1 && g.odd <= 5;
  }

  var MODES = {
    balanced: {
      key: 'balanced', name: '균형 통계형', en: 'BALANCED', idx: '01',
      tagline: '역대 당첨 분포에 맞춘 조합',
      desc: '홀짝 2:4~4:2 · 저(1–22)/고(23–45) 2:4~4:2 · 합계 100~170 · AC≥7 · 5개 구간 중 4곳 이상 분산 — 다섯 조건을 모두 만족하는 조합만 뽑습니다.'
    },
    cold: {
      key: 'cold', name: '미출현 보정형', en: 'OVERDUE', idx: '02',
      tagline: '오래 안 나온 번호에 가중치',
      desc: '오래 출현하지 않은 번호일수록 뽑힐 가중치가 커집니다. 가중치 ∝ (미출현 회차 + 2)^1.25.'
    },
    hot: {
      key: 'hot', name: '고빈도 모멘텀형', en: 'HOT', idx: '03',
      tagline: '전체·최근 52회 고빈도 가중치',
      desc: '전체 1,256회 출현 빈도 50% + 최근 52회 출현 빈도 50%를 합친 점수로 가중치를 줍니다. 가중치 ∝ 점수^2.5.'
    },
    anti: {
      key: 'anti', name: '독식 최소화형', en: 'ANTI-CROWD', idx: '04',
      tagline: '32~45 ≥3 · 1~12 ≤2 (1등 분배금 방어)',
      desc: '검증 통과 기준인 32~45 번호 3개 이상 · 1~12 월 번호 2개 이하를 적용합니다(구간2 801~1256회 기준 1등 평균 14.04명·20.14억 → 11.33명·25.15억). 연속 3수·등차 3항·같은 구간 4개·같은 끝수 4개 제외는 취향 필터입니다. 모든 조합의 당첨 확률은 1/8,145,060으로 동일합니다.'
    }
  };

  // ---------------------------------------------------------------------------
  // 데이터 해석 · 통계
  // ---------------------------------------------------------------------------
  /** data/lotto_history.json 의 draws 배열([[round,date,numbers,bonus,firstWinners,firstPrize],...])을 객체로 */
  function parseDraws(rows) {
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (Array.isArray(r)) {
        out.push({ round: r[0], date: r[1], numbers: r[2], bonus: r[3], firstWinners: r[4] || 0, firstPrize: r[5] || 0 });
      } else {
        out.push({ round: r.round, date: r.date, numbers: r.numbers, bonus: r.bonus, firstWinners: r.firstWinners || 0, firstPrize: r.firstPrize || 0 });
      }
    }
    out.sort(function (a, b) { return a.round - b.round; });
    return out;
  }

  function analyze(draws, meta) {
    var n = draws.length;
    var freq = [], lastSeen = [], gap = [], recent52 = [], i, k, x;
    for (i = 0; i <= 45; i++) { freq[i] = 0; lastSeen[i] = 0; gap[i] = 0; recent52[i] = 0; }

    var oddDist = [0, 0, 0, 0, 0, 0, 0];
    var lowDist = [0, 0, 0, 0, 0, 0, 0];
    var acDist = [];
    for (i = 0; i <= 10; i++) acDist[i] = 0;
    var decadeCounts = [0, 0, 0, 0, 0];
    var sums = [];
    var sumMin = Infinity, sumMax = -Infinity, sumMinRound = 0, sumMaxRound = 0;
    var sumIn = 0, acGe7 = 0, consec3 = 0, consecAny = 0, passBalanced = 0, passAnti = 0;
    var sumBins = [];
    for (i = 0; i < 10; i++) sumBins.push({ lo: 40 + i * 20, hi: 60 + i * 20, count: 0 });

    for (i = 0; i < n; i++) {
      var d = draws[i];
      var nums = d.numbers;
      var s = 0, o = 0, lo = 0;
      for (k = 0; k < 6; k++) {
        x = nums[k];
        freq[x]++;
        lastSeen[x] = d.round;
        if (i >= n - 52) recent52[x]++;
        decadeCounts[decadeOf(x)]++;
        s += x;
        if (x % 2) o++;
        if (x <= 22) lo++;
      }
      oddDist[o]++; lowDist[lo]++;
      sums.push(s);
      if (s < sumMin) { sumMin = s; sumMinRound = d.round; }
      if (s > sumMax) { sumMax = s; sumMaxRound = d.round; }
      if (s >= 100 && s <= 170) sumIn++;
      var binIdx = Math.floor((s - 40) / 20);
      if (binIdx < 0) binIdx = 0; if (binIdx > 9) binIdx = 9;
      sumBins[binIdx].count++;

      var g = gameStats(nums);
      acDist[g.ac]++;
      if (g.ac >= 7) acGe7++;
      if (g.maxRun >= 3) consec3++;
      if (g.consecutivePairs > 0) consecAny++;
      if (balancedViolations(g) === 0) passBalanced++;
      if (antiViolations(g) === 0) passAnti++;
    }

    var sumMean = 0;
    for (i = 0; i < n; i++) sumMean += sums[i];
    sumMean /= n;
    var variance = 0;
    for (i = 0; i < n; i++) variance += (sums[i] - sumMean) * (sums[i] - sumMean);
    var sumSd = Math.sqrt(variance / (n - 1));

    var lastRound = draws[n - 1].round;
    for (x = 1; x <= 45; x++) gap[x] = lastRound - lastSeen[x];
    var recent52Mean = 0;
    for (x = 1; x <= 45; x++) recent52Mean += recent52[x];
    recent52Mean /= 45;

    var decadeShare = [], decadeExpected = [10 / 45, 10 / 45, 10 / 45, 10 / 45, 5 / 45];
    for (i = 0; i < 5; i++) decadeShare[i] = decadeCounts[i] / (n * 6);

    // 출현 빈도 순위 (동률이면 번호 오름차순)
    var order = [];
    for (x = 1; x <= 45; x++) order.push(x);
    order.sort(function (a, b) { return freq[b] - freq[a] || a - b; });
    var top5 = order.slice(0, 5);
    var bottom5 = order.slice(-5);

    var recentOrder = [];
    for (x = 1; x <= 45; x++) recentOrder.push(x);
    recentOrder.sort(function (a, b) { return recent52[b] - recent52[a] || a - b; });
    var hot52 = recentOrder.slice(0, 5);
    var cold52 = recentOrder.slice(-5).sort(function (a, b) { return recent52[a] - recent52[b] || a - b; });

    var gapOrder = [];
    for (x = 1; x <= 45; x++) gapOrder.push(x);
    gapOrder.sort(function (a, b) { return gap[b] - gap[a] || a - b; });

    return {
      meta: meta || null,
      n: n,
      firstRound: draws[0].round,
      lastRound: lastRound,
      firstDate: draws[0].date,
      lastDate: draws[n - 1].date,
      latest: draws[n - 1],
      totalBalls: n * 6,
      freq: freq, lastSeen: lastSeen, gap: gap, recent52: recent52,
      freqMean: n * 6 / 45, recent52Mean: recent52Mean,
      oddDist: oddDist, lowDist: lowDist, acDist: acDist,
      decadeCounts: decadeCounts, decadeShare: decadeShare, decadeExpected: decadeExpected,
      sumMean: sumMean, sumSd: sumSd, sumMin: sumMin, sumMax: sumMax,
      sumMinRound: sumMinRound, sumMaxRound: sumMaxRound,
      sumBins: sumBins, sumIn: sumIn,
      acGe7: acGe7, consec3: consec3, consecAny: consecAny,
      passBalanced: passBalanced, passAnti: passAnti,
      top5: top5, bottom5: bottom5, hot52: hot52, cold52: cold52, gapOrder: gapOrder,
      topFreq: freq[top5[0]], bottomFreq: freq[bottom5[4]], minFreq: freq[bottom5[4]], minFreqNum: bottom5[4],
      maxGap: gap[gapOrder[0]], maxGapNum: gapOrder[0]
    };
  }

  // ---------------------------------------------------------------------------
  // 가중치 · 추출
  // ---------------------------------------------------------------------------
  function modeWeights(mode, stats) {
    var w = new Array(46), n;
    for (n = 1; n <= 45; n++) {
      if (mode === 'cold') {
        w[n] = Math.pow(stats.gap[n] + 2, 1.25);
      } else if (mode === 'hot') {
        var score = 0.5 * (stats.freq[n] / stats.freqMean) + 0.5 * (stats.recent52[n] / stats.recent52Mean);
        w[n] = Math.pow(score, 2.5);
      } else if (mode === 'anti') {
        w[n] = n >= 32 ? 2.6 : 1;
      } else {
        w[n] = 1;
      }
    }
    return w;
  }

  /** 가중치 비복원 추출 */
  function sampleWeighted(pool, k, weights) {
    var nums = pool.slice();
    var ws = nums.map(function (n) { return weights[n]; });
    var out = [];
    for (var t = 0; t < k; t++) {
      var total = 0, i;
      for (i = 0; i < ws.length; i++) total += ws[i];
      var r = rand() * total;
      var idx = 0;
      for (i = 0; i < ws.length - 1; i++) {
        r -= ws[i];
        if (r < 0) break;
        idx = i + 1;
      }
      out.push(nums[idx]);
      nums.splice(idx, 1);
      ws.splice(idx, 1);
    }
    return out;
  }

  function overlap(a, b) {
    var c = 0;
    for (var i = 0; i < a.length; i++) if (b.indexOf(a[i]) >= 0) c++;
    return c;
  }

  /**
   * 추천 게임 생성.
   * @param {string} mode balanced | cold | hot | anti
   * @param {object} stats analyze() 결과
   * @param {{count?:number, fixed?:number[], excluded?:number[]}} opts
   * @returns {{games?:Array, error?:string}}
   */
  function generate(mode, stats, opts) {
    opts = opts || {};
    if (!MODES[mode]) mode = 'balanced';
    var count = opts.count || 5;

    var excluded = {};
    (opts.excluded || []).forEach(function (n) { if (n >= 1 && n <= 45) excluded[n] = 1; });
    var fixed = [];
    (opts.fixed || []).forEach(function (n) {
      if (n >= 1 && n <= 45 && fixed.indexOf(n) < 0) { fixed.push(n); delete excluded[n]; }
    });
    fixed.sort(function (a, b) { return a - b; });

    if (fixed.length > 5) return { error: '고정수는 최대 5개까지 선택할 수 있습니다.' };
    var need = 6 - fixed.length;
    var pool = [];
    for (var n = 1; n <= 45; n++) if (!excluded[n] && fixed.indexOf(n) < 0) pool.push(n);
    if (pool.length < need) return { error: '선택할 수 있는 번호가 부족합니다. 제외수를 줄여 주세요.' };

    var weights = modeWeights(mode, stats);
    var games = [];
    var seen = {};
    var attempt = 0;
    var maxAttempts = 60000;
    var relaxCap = 5;

    while (games.length < count && attempt < maxAttempts) {
      attempt++;
      var base = need > 0 ? sampleWeighted(pool, need, weights) : [];
      var nums = fixed.concat(base).sort(function (a, b) { return a - b; });
      var g = gameStats(nums);
      var violations = 0, ok = false;

      if (mode === 'balanced') {
        violations = balancedViolations(g);
        if (violations === 0) ok = true;
        else if (attempt > 1200 && violations <= 1) ok = true;
        else if (attempt > 2500 && violations <= 2) ok = true;
        else if (attempt > 4000 && violations <= 3) ok = true;
        else if (attempt > 8000) ok = true; // 고정수 때문에 조건이 불가능한 경우
      } else if (mode === 'anti') {
        violations = antiViolations(g);
        if (violations === 0) ok = true;
        else if (attempt > 2000 && violations <= 1) ok = true;
        else if (attempt > 4000 && violations <= 2) ok = true;
        else if (attempt > 6000 && violations <= 3) ok = true;
        else if (attempt > 8000) ok = true; // 고정수 때문에 조건이 불가능한 경우
      } else {
        // cold / hot : 극단 조합(합계 90 미만·190 초과, 한쪽 홀짝만)만 거른다.
        violations = isLooseOk(g) ? 0 : 1;
        ok = violations === 0 || attempt > 1500;
      }

      if (!ok) continue;
      if (violations > relaxCap) violations = relaxCap;

      var key = nums.join(',');
      if (seen[key]) continue;
      // 5게임이 서로 5개 이상 겹치지 않도록(고정수가 4개 이하일 때) — 가능하면 다양하게
      if (fixed.length <= 3 && games.length > 0 && attempt < 30000) {
        var tooClose = false;
        for (var gi = 0; gi < games.length; gi++) {
          if (overlap(games[gi].nums, nums) >= 5) { tooClose = true; break; }
        }
        if (tooClose) continue;
      }
      seen[key] = 1;
      g.relaxed = violations;
      games.push(g);
    }

    if (games.length < count) return { error: '조건을 만족하는 조합을 찾지 못했습니다. 고정수·제외수를 조정해 보세요.' };
    return { games: games, mode: mode, attempts: attempt };
  }

  // ---------------------------------------------------------------------------
  // 당첨 대조
  // ---------------------------------------------------------------------------
  /** 한 회차와 대조 → {rank, match, bonusHit} */
  function rankOf(nums, draw) {
    var match = 0;
    for (var i = 0; i < nums.length; i++) if (draw.numbers.indexOf(nums[i]) >= 0) match++;
    var bonusHit = nums.indexOf(draw.bonus) >= 0;
    var rank = 0;
    if (match === 6) rank = 1;
    else if (match === 5 && bonusHit) rank = 2;
    else if (match === 5) rank = 3;
    else if (match === 4) rank = 4;
    else if (match === 3) rank = 5;
    return { rank: rank, match: match, bonusHit: bonusHit };
  }

  var RANK_PRIZE_TEXT = { 1: '1등', 2: '2등', 3: '3등', 4: '4등', 5: '5등' };

  /** 역대 전 회차 대조 */
  function checkAgainstHistory(nums, draws) {
    var counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    var hits = [];
    for (var i = 0; i < draws.length; i++) {
      var r = rankOf(nums, draws[i]);
      if (r.rank > 0) {
        counts[r.rank]++;
        hits.push({ round: draws[i].round, date: draws[i].date, rank: r.rank, match: r.match, bonusHit: r.bonusHit, numbers: draws[i].numbers, bonus: draws[i].bonus });
      }
    }
    hits.sort(function (a, b) { return a.rank - b.rank || b.round - a.round; });
    return { counts: counts, hits: hits, best: hits.length ? hits[0] : null };
  }

  // ---------------------------------------------------------------------------
  function formatGame(nums) {
    return nums.map(function (n) { return (n < 10 ? '0' : '') + n; }).join(' ');
  }

  return {
    TOTAL_COMBOS: TOTAL_COMBOS,
    MODES: MODES,
    RANK_PRIZE_TEXT: RANK_PRIZE_TEXT,
    rand: rand,
    randInt: randInt,
    acValue: acValue,
    gameStats: gameStats,
    balancedViolations: balancedViolations,
    antiViolations: antiViolations,
    parseDraws: parseDraws,
    analyze: analyze,
    modeWeights: modeWeights,
    generate: generate,
    rankOf: rankOf,
    checkAgainstHistory: checkAgainstHistory,
    overlap: overlap,
    formatGame: formatGame
  };
});
