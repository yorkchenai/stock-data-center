"""Publish a small, timestamped fallback for the main market and sector cards."""
import json
import sys
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen


IDS = (
    "1.000001", "0.399001", "0.399006", "1.000688",
    "1.000016", "1.000300", "1.000905", "1.000852",
    "90.BK1036", "2.H30184", "2.931865", "2.H30007", "0.980017",
    "2.931582", "0.399262", "90.BK1061", "2.930713", "90.BK1408", "2.H30590", "0.980022",
)


def fetch_quotes(url, origin, now):
    try:
        request = Request(url, headers={"Origin": origin, "Accept": "application/json"})
        with urlopen(request, timeout=15) as response:
            data = json.load(response)
    except HTTPError as error:
        print(f"Index snapshot source unavailable at {urlsplit(url).hostname} (HTTP {error.code})")
        return {}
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
    page_url = urlsplit(pages)
    origin = f"{page_url.scheme}://{page_url.netloc}"
    url = relay + "/api/index-market?"
    quotes = {}
    for start in range(0, len(IDS), 10):
        batch = IDS[start:start + 10]
        quotes.update(fetch_quotes(url + urlencode({"ids": ",".join(batch)}), origin, now))
    if len(quotes) < len(IDS):
        missing = [key for key in IDS if key not in quotes]
        quotes.update(fetch_quotes(url + urlencode({"ids": ",".join(missing)}), origin, now))
    if len(quotes) < len(IDS):
        previous = fetch_quotes(pages + "/funds/market-index-snapshot.json", origin, now)
        quotes = previous | quotes
    Path(output).write_text(json.dumps({"version": 1, "quotes": list(quotes.values())}, separators=(",", ":")) + "\n")
    print(f"Published index snapshot has {len(quotes)}/{len(IDS)} entries")


if __name__ == "__main__":
    main(*sys.argv[1:])
