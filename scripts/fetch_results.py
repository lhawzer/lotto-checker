#!/usr/bin/env python3
"""Collect PCSO lotto results and save them to results.json for the app.

Source: GMA News Online's daily lotto results page (allowed by its robots.txt), e.g.
https://www.gmanetwork.com/news/lotto/results-december-04-2026/
Each page has a schema.org NewsArticle block whose description lists every game drawn
that day, e.g. "... December 04, 2026: Ultra Lotto 6/58 26 17 07 47 32 51 4D Lotto 5 9 3 8 ...".

Standard library only. Usage:
    python3 scripts/fetch_results.py --days 3 --out results.json
"""

import argparse
import datetime as dt
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

SOURCE_NAME = "GMA News Online"
PAGE_URL = "https://www.gmanetwork.com/news/lotto/results-{month}-{day:02d}-{year}/"
GAME_URL = "https://www.gmanetwork.com/news/lotto/results/{slug}-{month}-{day:02d}-{year}/"
# Games that have a jackpot, and their page name on GMA.
JACKPOT_SLUGS = {
    "6/58": "ultralotto658",
    "6/55": "grandlotto655",
    "6/49": "superlotto649",
    "6/45": "megalotto645",
    "6/42": "lotto642",
    "6D": "6dlotto",
    "4D": "4dlotto",
}
USER_AGENT = "LottoCheckerPH/1.0 (personal lotto ticket checker; a few requests per day)"
KEEP_DAYS = 120
MANILA = dt.timezone(dt.timedelta(hours=8))

# label in the source text -> (game id, draw time)
LABELS = {
    "Ultra Lotto 6/58": ("6/58", ""),
    "Grand Lotto 6/55": ("6/55", ""),
    "Super Lotto 6/49": ("6/49", ""),
    "Superlotto 6/49": ("6/49", ""),
    "Mega Lotto 6/45": ("6/45", ""),
    "Megalotto 6/45": ("6/45", ""),
    "Lotto 6/42": ("6/42", ""),
    "6D Lotto": ("6D", ""),
    "4D Lotto": ("4D", ""),
    "Swertres 2PM": ("3D", "2PM"),
    "Swertres 5PM": ("3D", "5PM"),
    "Swertres 9PM": ("3D", "9PM"),
    "3D 2PM": ("3D", "2PM"),
    "3D 5PM": ("3D", "5PM"),
    "3D 9PM": ("3D", "9PM"),
    "2D 2PM": ("2D", "2PM"),
    "2D 5PM": ("2D", "5PM"),
    "2D 9PM": ("2D", "9PM"),
}

# game id -> (how many numbers, min, max, numbers must be different)
RULES = {
    "6/58": (6, 1, 58, True),
    "6/55": (6, 1, 55, True),
    "6/49": (6, 1, 49, True),
    "6/45": (6, 1, 45, True),
    "6/42": (6, 1, 42, True),
    "6D": (6, 0, 9, False),
    "4D": (4, 0, 9, False),
    "3D": (3, 0, 9, False),
    "2D": (2, 1, 31, False),
}

LABEL_RE = re.compile(
    "(" + "|".join(re.escape(k) for k in sorted(LABELS, key=len, reverse=True)) + r")(?![\w/])",
    re.IGNORECASE,
)
LABEL_LOOKUP = {k.lower(): v for k, v in LABELS.items()}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return res.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None  # page for that date not published yet
        raise


def description_from_page(page):
    for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', page, re.S):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        items = data if isinstance(data, list) else [data]
        for item in items:
            if isinstance(item, dict) and item.get("@type") == "NewsArticle" and "description" in item:
                return html.unescape(item["description"])
    return None


def parse_numbers(game, text):
    count, lo, hi, unique = RULES[game]
    tokens = re.findall(r"\d+", text)
    if game in ("6D", "4D", "3D") and len(tokens) == 1 and len(tokens[0]) == count:
        tokens = list(tokens[0])  # "5938" -> 5 9 3 8
    nums = [int(t) for t in tokens[:count]]
    if len(nums) != count or any(n < lo or n > hi for n in nums):
        return None
    if unique and len(set(nums)) != count:
        return None
    return nums


def parse_description(desc, date_iso):
    # Only read the part after "results for <date>:" so the intro text can't be mistaken for results.
    m = re.search(r"results\s+for\s+[A-Za-z]+\s+\d{1,2},\s+\d{4}\s*:", desc, re.I)
    body = desc[m.end():] if m else desc
    matches = list(LABEL_RE.finditer(body))
    out = []
    for i, m in enumerate(matches):
        game, time_ = LABEL_LOOKUP[m.group(1).lower()]
        seg = body[m.end(): matches[i + 1].start() if i + 1 < len(matches) else len(body)]
        nums = parse_numbers(game, seg)
        if nums:
            out.append({"game": game, "date": date_iso, "time": time_, "numbers": nums})
        else:
            print(f"  ! could not read {m.group(1)}: {seg.strip()!r}", file=sys.stderr)
    return out


def results_for(day):
    url = PAGE_URL.format(month=day.strftime("%B").lower(), day=day.day, year=day.year)
    page = fetch(url)
    if page is None:
        print(f"{day}: not published yet")
        return []
    desc = description_from_page(page)
    if not desc:
        print(f"{day}: page found but no results block", file=sys.stderr)
        return []
    # Make sure the page is really for the date we asked for.
    stated = re.search(r"([A-Za-z]+ \d{1,2}, \d{4})", desc)
    if stated:
        try:
            if dt.datetime.strptime(stated.group(1), "%B %d, %Y").date() != day:
                print(f"{day}: page is for {stated.group(1)}, skipping", file=sys.stderr)
                return []
        except ValueError:
            pass
    found = parse_description(desc, day.isoformat())
    print(f"{day}: {len(found)} results")
    return found


def fetch_jackpot(game, date_iso):
    """Jackpot amount for one draw, from that game's result page. None if not found."""
    day = dt.date.fromisoformat(date_iso)
    url = GAME_URL.format(slug=JACKPOT_SLUGS[game], month=day.strftime("%B").lower(), day=day.day, year=day.year)
    page = fetch(url)
    if page is None:
        return None
    desc = description_from_page(page) or ""
    m = re.search(r"Jackpot\s+Prize\s*P\s*([\d,]+(?:\.\d{1,2})?)", desc, re.I)
    if not m:
        return None
    amount = float(m.group(1).replace(",", ""))
    return amount if amount > 0 else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=3, help="how many days back to check (including today)")
    ap.add_argument("--out", default="results.json")
    ap.add_argument("--jackpot-days", type=int, default=None,
                    help="look up missing jackpots for this many days back (default: same as --days)")
    args = ap.parse_args()

    existing = {}
    if os.path.exists(args.out):
        with open(args.out, encoding="utf-8") as f:
            for r in json.load(f).get("results", []):
                existing[(r["game"], r["date"], r["time"])] = r

    today = dt.datetime.now(MANILA).date()
    fresh = 0
    for i in range(args.days):
        day = today - dt.timedelta(days=i)
        try:
            for r in results_for(day):
                key = (r["game"], r["date"], r["time"])
                old = existing.get(key)
                if old and "jackpot" in old and old["numbers"] == r["numbers"]:
                    r["jackpot"] = old["jackpot"]
                if old != r:
                    fresh += 1
                existing[key] = r
        except Exception as e:  # keep going; one bad day shouldn't lose the rest
            print(f"{day}: error {e}", file=sys.stderr)
        if i + 1 < args.days:
            time.sleep(2)  # be polite to the source

    # Jackpot amounts are only on each game's own page; look them up once per draw.
    jp_days = args.days if args.jackpot_days is None else args.jackpot_days
    jp_from = (today - dt.timedelta(days=jp_days - 1)).isoformat()
    for r in sorted(existing.values(), key=lambda r: r["date"], reverse=True):
        if r["game"] not in JACKPOT_SLUGS or "jackpot" in r or r["date"] < jp_from:
            continue
        time.sleep(2)
        try:
            amount = fetch_jackpot(r["game"], r["date"])
        except Exception as e:
            print(f"{r['date']} {r['game']}: jackpot error {e}", file=sys.stderr)
            continue
        if amount:
            r["jackpot"] = amount
            fresh += 1
            print(f"{r['date']} {r['game']}: jackpot {amount:,.2f}")

    cutoff = (today - dt.timedelta(days=KEEP_DAYS)).isoformat()
    results = sorted(
        (r for r in existing.values() if r["date"] >= cutoff),
        key=lambda r: (r["date"], r["time"] or "9PM", r["game"]),
        reverse=True,
    )
    if fresh == 0 and (os.path.exists(args.out) or not results):
        print("No new results.")
        return
    payload = {
        "updated": dt.datetime.now(MANILA).isoformat(timespec="seconds"),
        "source": SOURCE_NAME,
        "results": results,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=1)
        f.write("\n")
    print(f"Saved {len(results)} results ({fresh} new or changed) to {args.out}")


if __name__ == "__main__":
    main()
