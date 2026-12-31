#!/usr/bin/env python3
"""로또 6/45 전 회차 데이터 수집·검증 스크립트.

1) 동행복권 공식 API (selectPstLt645Info.do?srchLtEpsd=all)에서 1회~최신 회차 전체를 받습니다.
2) 공개 미러 3곳과 전 회차를 대조해 불일치가 0건인지 확인합니다.
3) 번호 규칙(1~45, 서로 다름, 보너스 중복 없음, 토요일 추첨, 회차 누락 없음)을 검증합니다.
4) data/lotto_history.json 으로 저장합니다.

사용법:
    python3 scripts/build_data.py            # 수집·검증·저장
    python3 scripts/build_data.py --pool     # 8,145,060 전체 조합에서 모드별 후보 조합 수도 계산
"""
from __future__ import annotations

import argparse
import datetime as dt
import itertools
import json
import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "lotto_history.json"

OFFICIAL_URL = "https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=all"
OFFICIAL_REFERER = "https://www.dhlottery.co.kr/lt645/result"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)
MIRRORS = {
    "jinhom6225/lotto-results (lotto_v1.json)": "https://jinhom6225.github.io/lotto-results/lotto_v1.json",
    "smok95/lotto (results/all.json)": "https://smok95.github.io/lotto/results/all.json",
    "uriseozz/lotto-data (lotto.json)": "https://raw.githubusercontent.com/uriseozz/lotto-data/main/lotto.json",
}
KST = dt.timezone(dt.timedelta(hours=9))
FIRST_DRAW_DATE = dt.date(2002, 12, 7)
TOTAL_COMBOS = 8_145_060  # C(45, 6)


def http_get(url: str, referer: str | None = None, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    if referer:
        req.add_header("Referer", referer)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def fetch_official() -> dict[int, dict]:
    raw = json.loads(http_get(OFFICIAL_URL, OFFICIAL_REFERER).decode("utf-8"))
    lst = raw["data"]["list"]
    out: dict[int, dict] = {}
    for x in lst:
        rnd = int(x["ltEpsd"])
        ymd = str(x["ltRflYmd"])
        date = f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}"
        nums = sorted(
            int(x[f"tm{i}WnNo"]) for i in range(1, 7)
        )
        out[rnd] = {
            "round": rnd,
            "date": date,
            "numbers": nums,
            "bonus": int(x["bnsWnNo"]),
            "firstWinners": int(x["rnk1WnNope"]),
            "firstPrize": int(x["rnk1WnAmt"]),
        }
    return out


def fetch_mirror(url: str) -> dict[int, tuple]:
    raw = json.loads(http_get(url).decode("utf-8"))
    out: dict[int, tuple] = {}
    if isinstance(raw, dict) and "draws" in raw:  # jinhom schema
        for r in raw["draws"]:
            out[int(r[0])] = (r[1], sorted(r[2]), int(r[3]))
    elif isinstance(raw, dict) and "rounds" in raw:  # uriseozz schema
        for r in raw["rounds"]:
            out[int(r["id"])] = (
                r["draw_date"],
                sorted([r["n1"], r["n2"], r["n3"], r["n4"], r["n5"], r["n6"]]),
                int(r["bonus"]),
            )
    elif isinstance(raw, list):  # smok95 schema
        for r in raw:
            out[int(r["draw_no"])] = (str(r["date"])[:10], sorted(r["numbers"]), int(r["bonus_no"]))
    else:
        raise ValueError(f"unknown mirror schema: {url}")
    return out


def validate(draws: dict[int, dict]) -> list[str]:
    errors: list[str] = []
    rounds = sorted(draws)
    if not rounds:
        return ["empty dataset"]
    if rounds != list(range(1, rounds[-1] + 1)):
        missing = sorted(set(range(1, rounds[-1] + 1)) - set(rounds))
        errors.append(f"missing rounds: {missing[:10]}")
    prev_date = None
    for r in rounds:
        d = draws[r]
        nums, bonus, date = d["numbers"], d["bonus"], dt.date.fromisoformat(d["date"])
        if len(nums) != 6 or len(set(nums)) != 6 or not all(1 <= n <= 45 for n in nums):
            errors.append(f"round {r}: invalid numbers {nums}")
        if not (1 <= bonus <= 45) or bonus in nums:
            errors.append(f"round {r}: invalid bonus {bonus}")
        expected_date = FIRST_DRAW_DATE + dt.timedelta(days=7 * (r - 1))
        if date != expected_date:
            errors.append(f"round {r}: date {date} != expected {expected_date}")
        if date.weekday() != 5:
            errors.append(f"round {r}: not a Saturday ({date})")
        if prev_date is not None and date <= prev_date:
            errors.append(f"round {r}: date not increasing")
        prev_date = date
        if date > dt.datetime.now(KST).date():
            errors.append(f"round {r}: date in the future")
    return errors


def combo_balanced(c: tuple[int, ...]) -> bool:
    odd = sum(1 for x in c if x & 1)
    low = sum(1 for x in c if x <= 22)
    if not (2 <= odd <= 4 and 2 <= low <= 4):
        return False
    s = sum(c)
    if not (100 <= s <= 170):
        return False
    decades = {min((x - 1) // 10, 4) for x in c}
    if len(decades) < 4:
        return False
    diffs = {c[j] - c[i] for i in range(6) for j in range(i + 1, 6)}
    return len(diffs) - 5 >= 7  # AC value


def combo_anti(c: tuple[int, ...]) -> bool:
    if sum(1 for x in c if x >= 32) < 3:
        return False
    for i in range(4):
        if c[i + 1] == c[i] + 1 and c[i + 2] == c[i] + 2:
            return False  # 연속 3수
    s = set(c)
    for i in range(6):
        for j in range(i + 1, 6):
            if (c[i] + c[j]) % 2 == 0 and (c[i] + c[j]) // 2 in s:
                return False  # 등차수열 3항
    decades = [0] * 5
    lasts = [0] * 10
    for x in c:
        decades[min((x - 1) // 10, 4)] += 1
        lasts[x % 10] += 1
    if max(decades) >= 4 or max(lasts) >= 4:
        return False
    return True


def compute_pool() -> dict:
    balanced = anti = 0
    for c in itertools.combinations(range(1, 46), 6):
        if combo_balanced(c):
            balanced += 1
        if combo_anti(c):
            anti += 1
    return {
        "total": TOTAL_COMBOS,
        "balanced": balanced,
        "antiCrowd": anti,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pool", action="store_true", help="8,145,060개 전체 조합 모드별 후보 수 계산")
    args = ap.parse_args()

    official = fetch_official()
    print(f"[official] rounds 1..{max(official)} ({len(official)} draws)")

    errors = validate(official)
    if errors:
        print("[validate] FAILED")
        for e in errors[:20]:
            print("  -", e)
        return 1
    print("[validate] ok — numbering, bonus, Saturday schedule, continuity")

    # 교차 검증
    verified = []
    for name, url in MIRRORS.items():
        try:
            m = fetch_mirror(url)
            mism = []
            for r, d in official.items():
                if m.get(r) != (d["date"], d["numbers"], d["bonus"]):
                    mism.append(r)
            extra = sorted(set(m) - set(official))
            status = "match" if not mism and not extra else f"MISMATCH {mism[:10]} extra {extra[:10]}"
            print(f"[mirror] {name}: {len(m)} draws → {status}")
            verified.append({"name": name, "draws": len(m), "mismatches": len(mism), "extra_rounds": len(extra)})
            if mism or extra:
                return 1
        except Exception as exc:  # noqa: BLE001
            print(f"[mirror] {name}: skipped ({exc})")
            verified.append({"name": name, "error": str(exc)})

    rounds = sorted(official)
    now = dt.datetime.now(KST)
    meta = {
        "title": "동행복권 로또 6/45 전 회차 당첨번호",
        "source": "동행복권(dhlottery.co.kr) 회차별 당첨결과",
        "source_url": "https://www.dhlottery.co.kr/lt645/result",
        "source_api": OFFICIAL_URL,
        "fetched_at": now.isoformat(timespec="seconds"),
        "range": {
            "first_round": rounds[0],
            "last_round": rounds[-1],
            "first_date": official[rounds[0]]["date"],
            "last_date": official[rounds[-1]]["date"],
            "count": len(rounds),
        },
        "fields": ["round", "date", "numbers", "bonus", "firstWinners", "firstPrize"],
        "verification": {
            "checked_rounds": len(rounds),
            "mismatches": 0,
            "mirrors": verified,
            "rules": [
                "6 numbers in 1..45, all distinct, ascending",
                "bonus in 1..45 and not among the 6 numbers",
                "draw dates = 2002-12-07 + 7*(round-1) days (Saturday)",
                "rounds continuous 1..last, no gaps",
            ],
        },
    }

    if args.pool:
        pool = compute_pool()
        meta["pool"] = {
            "total": pool["total"],
            "balanced": {"count": pool["balanced"], "ratio": round(pool["balanced"] / pool["total"], 6)},
            "antiCrowd": {"count": pool["antiCrowd"], "ratio": round(pool["antiCrowd"] / pool["total"], 6)},
        }
        print("[pool]", meta["pool"])

    draws = []
    for r in rounds:
        d = official[r]
        draws.append([d["round"], d["date"], d["numbers"], d["bonus"], d["firstWinners"], d["firstPrize"]])

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8") as f:
        json.dump({"meta": meta, "draws": draws}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"[saved] {OUT} ({OUT.stat().st_size:,} bytes, {len(draws)} draws)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
