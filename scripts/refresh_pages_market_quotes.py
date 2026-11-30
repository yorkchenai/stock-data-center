"""Publish a small, timestamped fallback for the main market and sector cards."""
import json
import sys
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen


IDS = (
    "1.000001", "0.399001", "0.399006", "1.000688",
    "1.000016", "1.000300", "1.000905", "1.000852",
    "90.BK1036", "2.H30184", "2.931865", "2.H30007", "0.980017",
    "2.931582", "0.399262", "90.BK1061", "2.930713", "90.BK1408", "2.H30590", "0.980022",
)


def fetch_quotes(url, now):
    try:
        with urlopen(url, timeout=15) as response:
            data = json.load(response)
    except (OSError, ValueError) as error:
        print(f"Index snapshot source unavailable ({type(error).__name__})")
        return {}
    rows = data.get("quotes", []) if isinstance(data, dict) else []
    if not isinstance(rows, list):
        return {}
    return {
        row["id"]: {key: row[key] for key in ("id", "close", "previousClose", "asOf")}
        for row in rows
        if isinstance(row, dict) and row.get("id") in IDS
        and all(type(row.get(key)) in (float, int) and 0 < row[key] < 1e8 for key in ("close", "previousClose"))
        and type(row.get("asOf")) is int and now - 14 * 86_400_000 <= row["asOf"] <= now + 120_000
    }


def main(relay, pages, output):
    now = int(time.time() * 1000)
    url = relay + "/api/index-market?"
    quotes = fetch_quotes(url + urlencode({"ids": ",".join(IDS)}), now)
    if len(quotes) < len(IDS):
        missing = [key for key in IDS if key not in quotes]
        quotes.update(fetch_quotes(url + urlencode({"ids": ",".join(missing)}), now))
    if len(quotes) < len(IDS):
        previous = fetch_quotes(pages + "/funds/market-index-snapshot.json", now)
        quotes = previous | quotes
    Path(output).write_text(json.dumps({"version": 1, "quotes": list(quotes.values())}, separators=(",", ":")) + "\n")
    print(f"Published index snapshot has {len(quotes)}/{len(IDS)} entries")


if __name__ == "__main__":
    main(*sys.argv[1:])
