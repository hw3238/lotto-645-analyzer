#!/usr/bin/env python3
"""로또 6/45 추천 모드 워크포워드 백테스트.

각 회차 t 를 맞히기 위해 't 이전 회차들'만으로 통계를 계산하고
js/engine.js 와 동일한 규칙으로 5게임을 뽑아 실제 당첨번호와 대조한다.

사용: python3 scripts/backtest.py [--start 101] [--games 5] [--seed 20270101]
출력: data/backtest.json + 요약 stdout
"""
import argparse
import json
import math
import os
import random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "lotto_history.json")

TOTAL = 8145060  # C(45,6)


# ---- engine.js 와 동일한 지표 --------------------------------------------
def ac_value(nums):
    diffs = set()
    for i in range(len(nums)):
        for j in range(i + 1, len(nums)):
            diffs.add(nums[j] - nums[i])
    return len(diffs) - (len(nums) - 1)


def decade_of(x):
    return min(4, (x - 1) // 10)


def game_stats(nums):
    s = sorted(nums)
    odd = sum(1 for x in s if x % 2)
    low = sum(1 for x in s if x <= 22)
    decades = [0] * 5
    lasts = [0] * 10
    for x in s:
        decades[decade_of(x)] += 1
        lasts[x % 10] += 1
    max_run = 1
    run = 1
    for i in range(1, 6):
        if s[i] == s[i - 1] + 1:
            run += 1
            if run > max_run:
                max_run = run
        else:
            run = 1
    # 등차 3항
    st = set(s)
    ap3 = False
    for a in range(6):
        for c in range(a + 1, 6):
            sm = s[a] + s[c]
            if sm % 2 == 0 and (sm // 2) in st:
                ap3 = True
    return {
        "nums": s,
        "sum": sum(s),
        "odd": odd,
        "low": low,
        "ac": ac_value(s),
        "maxRun": max_run,
        "ap3": ap3,
        "decadeKinds": sum(1 for d in decades if d > 0),
        "maxDecade": max(decades),
        "maxLastDigit": max(lasts),
        "count32": sum(1 for x in s if x >= 32),
        "count1to12": sum(1 for x in s if x <= 12),
    }


def balanced_violations(g):
    v = 0
    if not (2 <= g["odd"] <= 4):
        v += 1
    if not (2 <= g["low"] <= 4):
        v += 1
    if not (100 <= g["sum"] <= 170):
        v += 1
    if not (g["ac"] >= 7):
        v += 1
    if not (g["decadeKinds"] >= 4):
        v += 1
    return v


def anti_violations(g):
    v = 0
    if not (g["count32"] >= 3):
        v += 1
    if not (g["count1to12"] <= 2):
        v += 1
    if g["maxRun"] >= 3:
        v += 1
    if g["ap3"]:
        v += 1
    if g["maxDecade"] >= 4:
        v += 1
    if g["maxLastDigit"] >= 4:
        v += 1
    return v


def loose_ok(g):
    return 90 <= g["sum"] <= 190 and 1 <= g["odd"] <= 5


# ---- 통계: t 이전 회차만 사용 ---------------------------------------------
def analyze(hist):
    n = len(hist)
    freq = [0] * 46
    last_seen = [0] * 46
    recent52 = [0] * 46
    for i, d in enumerate(hist):
        for x in d["numbers"]:
            freq[x] += 1
            last_seen[x] = d["round"]
            if i >= n - 52:
                recent52[x] += 1
    last_round = hist[-1]["round"]
    gap = [0] * 46
    for x in range(1, 46):
        gap[x] = last_round - last_seen[x]
    return {
        "freq": freq,
        "gap": gap,
        "recent52": recent52,
        "freqMean": n * 6 / 45,
        "recent52Mean": sum(recent52[1:46]) / 45,
    }


def mode_weights(mode, st):
    w = [0.0] * 46
    for x in range(1, 46):
        if mode == "cold":
            w[x] = (st["gap"][x] + 2) ** 1.25
        elif mode == "hot":
            score = 0.5 * (st["freq"][x] / st["freqMean"]) + 0.5 * (st["recent52"][x] / st["recent52Mean"])
            w[x] = score ** 2.5
        elif mode == "anti":
            w[x] = 2.6 if x >= 32 else 1.0
        else:
            w[x] = 1.0
    return w


def sample_weighted(pool, k, weights, rng):
    nums = list(pool)
    ws = [weights[n] for n in nums]
    out = []
    for _ in range(k):
        total = sum(ws)
        r = rng.random() * total
        idx = 0
        acc = ws[0]
        while idx < len(ws) - 1 and r >= acc:
            idx += 1
            acc += ws[idx]
        out.append(nums.pop(idx))
        ws.pop(idx)
    return out


def overlap(a, b):
    sb = set(b)
    return sum(1 for x in a if x in sb)


def generate(mode, st, rng, count=5):
    weights = mode_weights(mode, st)
    pool = list(range(1, 46))
    games = []
    seen = set()
    attempt = 0
    while len(games) < count and attempt < 60000:
        attempt += 1
        nums = sorted(sample_weighted(pool, 6, weights, rng))
        g = game_stats(nums)
        ok = False
        if mode == "balanced":
            v = balanced_violations(g)
            ok = v == 0 or (attempt > 1200 and v <= 1) or (attempt > 2500 and v <= 2) or (attempt > 4000 and v <= 3) or attempt > 8000
        elif mode == "anti":
            v = anti_violations(g)
            ok = v == 0 or (attempt > 2000 and v <= 1) or (attempt > 4000 and v <= 2) or (attempt > 6000 and v <= 3) or attempt > 8000
        else:
            v = 0 if loose_ok(g) else 1
            ok = v == 0 or attempt > 1500
        if not ok:
            continue
        key = tuple(nums)
        if key in seen:
            continue
        if games and attempt < 30000:
            if any(overlap(gg, nums) >= 5 for gg in games):
                continue
        seen.add(key)
        games.append(nums)
    return games, attempt


# ---- 당첨 확률(이론값) ---------------------------------------------------
def theory(n_games):
    def comb(n, k):
        return math.comb(n, k)
    p6 = comb(6, 6) * comb(39, 0) / TOTAL
    p5b = comb(6, 5) * comb(39, 0) * 6 / TOTAL  # 5개 + 보너스 (보너스 1개 맞힘)
    p5 = (comb(6, 5) * comb(39, 1) - 6) / TOTAL
    p4 = comb(6, 4) * comb(39, 2) / TOTAL
    p3 = comb(6, 3) * comb(39, 3) / TOTAL
    mean = 6 * 6 / 45
    var = 6 * (6 / 45) * (39 / 45) * (39 / 44)
    return {
        "p6": p6, "p5b": p5b, "p5": p5, "p4": p4, "p3": p3,
        "exp6": p6 * n_games, "exp5b": p5b * n_games, "exp5": p5 * n_games,
        "exp4": p4 * n_games, "exp3": p3 * n_games,
        "mean_match": mean, "sd_match": math.sqrt(var),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", type=int, default=101)
    ap.add_argument("--games", type=int, default=5)
    ap.add_argument("--seed", type=int, default=20270101)
    a = ap.parse_args()

    raw = json.load(open(DATA, encoding="utf-8"))
    rows = raw["draws"] if isinstance(raw, dict) and "draws" in raw else raw
    draws = []
    for r in rows:
        if isinstance(r, list):
            draws.append({"round": r[0], "date": r[1], "numbers": r[2], "bonus": r[3], "firstWinners": r[4], "firstPrize": r[5]})
        else:
            draws.append(r)
    draws.sort(key=lambda d: d["round"])
    by_round = {d["round"]: d for d in draws}

    modes = ["balanced", "cold", "hot", "anti", "uniform"]
    res = {m: {"games": 0, "matches": 0, "dist": [0] * 7, "ranks": {1: 0, 2: 0, 3: 0, 4: 0, 5: 0}, "win_amt": 0, "rounds": 0, "top_hits": []} for m in modes}

    test_rounds = [d["round"] for d in draws if d["round"] >= a.start]

    for t in test_rounds:
        hist = [d for d in draws if d["round"] < t]
        draw = by_round[t]
        win = set(draw["numbers"])
        bonus = draw["bonus"]
        st = analyze(hist)
        for m in modes:
            rng = random.Random(a.seed + t * 100 + modes.index(m))
            if m == "uniform":
                games = [sorted(rng.sample(range(1, 46), 6)) for _ in range(a.games)]
            else:
                games, _ = generate(m, st, rng, a.games)
            r = res[m]
            r["rounds"] += 1
            for g in games:
                match = len(win.intersection(g))
                r["games"] += 1
                r["matches"] += match
                r["dist"][match] += 1
                rank = 0
                if match == 6:
                    rank = 1
                elif match == 5 and bonus in g:
                    rank = 2
                elif match == 5:
                    rank = 3
                elif match == 4:
                    rank = 4
                elif match == 3:
                    rank = 5
                if rank:
                    r["ranks"][rank] += 1
                    if rank <= 3:
                        r["top_hits"].append({"round": t, "rank": rank, "match": match, "nums": g, "bonus_hit": bonus in g})
                    if rank == 5:
                        r["win_amt"] += 5000
                    elif rank == 4:
                        r["win_amt"] += 50000
                    # 3등 이상은 회차별 당첨금이 달라 금액에 넣지 않고 건수만 집계
    out = {"start_round": a.start, "end_round": test_rounds[-1], "rounds": len(test_rounds), "games_per_round": a.games, "seed": a.seed, "modes": {}}

    print(f"백테스트: {test_rounds[0]}회 ~ {test_rounds[-1]}회, {len(test_rounds)}회 × {a.games}게임/모드\n")
    print(f"{'모드':<10} {'게임수':>7} {'평균일치':>8} {'3개':>6} {'4개':>6} {'5개':>5} {'6개':>4} {'z':>7}")
    for m in modes:
        r = res[m]
        n = r["games"]
        th = theory(n)
        mean = r["matches"] / n
        z = (mean - th["mean_match"]) / (th["sd_match"] / math.sqrt(n))
        out["modes"][m] = {
            "games": n, "mean_match": round(mean, 4), "z": round(z, 2),
            "dist": r["dist"], "ranks": r["ranks"], "win_amt_krw": round(r["win_amt"]), "win_amt_note": "5등 5,000원·4등 50,000원만 합산(3등 이상 당첨금 제외)", "top_hits": r["top_hits"],
            "cost_krw": n * 1000, "roi_pct": round((r["win_amt"] - n * 1000) / (n * 1000) * 100, 1),
            "exp_dist": {"3": round(th["exp3"], 1), "4": round(th["exp4"], 1), "5": round(th["exp5"], 1), "6": round(th["exp6"], 2)},
            "exp_mean": th["mean_match"], "exp_sd": round(th["sd_match"], 4),
        }
        print(f"{m:<10} {n:>7} {mean:>8.4f} {r['dist'][3]:>6} {r['dist'][4]:>6} {r['dist'][5]:>5} {r['dist'][6]:>4} {z:>+7.2f}")
    print("\n이론 기대(게임당): 평균 일치 0.8000 | 3개 2.24% · 4개 0.136% · 5개 0.0028% · 6개 0.0000123%")
    json.dump(out, open(os.path.join(ROOT, "data", "backtest.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("\n저장:", os.path.join(ROOT, "data", "backtest.json"))


if __name__ == "__main__":
    main()
