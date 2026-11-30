"""Refresh the fund board's index name/code directory from Eastmoney."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://push2his.eastmoney.com/api/qt/clist/get"
PAGE_SIZE = 100


def fetch(page):
    query = urlencode({
        "pn": page, "pz": PAGE_SIZE, "po": 0, "np": 1, "fltt": 2, "invt": 2,
        "fid": "f12", "fs": "m:90 t:2,m:90 t:3,m:1 t:1,m:0 t:5,m:2",
        "fields": "f12,f13,f14",
    })
    with urlopen(f"{SOURCE}?{query}", timeout=15) as response:
        return json.load(response)["data"]


def main():
    first = fetch(1)
    total = first["total"]
    if not 0 < total < 10_000:
        raise ValueError("Unexpected index directory size")
    with ThreadPoolExecutor(max_workers=4) as pool:
        pages = [first, *pool.map(fetch, range(2, (total + PAGE_SIZE - 1) // PAGE_SIZE + 1))]
    records = {f"{row['f13']}.{row['f12']}": row["f14"] for page in pages for row in page["diff"]}
    if len(records) != total or any(page["total"] != total for page in pages):
        raise ValueError("Index directory changed during download. Retry the refresh.")
    if any(not re.fullmatch(r"(?:[012]|90)\.[A-Z0-9]{4,12}", key) or not name for key, name in records.items()):
        raise ValueError("Unexpected index directory entry")

    for code, name, *aliases in json.loads((ROOT / "web/symbol-catalog.json").read_text())["indices"]:
        key = ("1." if code.startswith("sh") else "0.") + code[2:]
        records[key] = [name, *aliases, records[key]] if key in records else [name, *aliases]
    for item in json.loads((ROOT / "research/sector_indices.json").read_text())["indices"]:
        for market in (0, 1, 2):
            key = f"{market}.{item['code']}"
            if key in records:
                names = records[key] if isinstance(records[key], list) else [records[key]]
                records[key] = list(dict.fromkeys([*names, item["name"], item["short"]]))

    output = ROOT / "web/funds/market-index-catalog.json"
    output.write_text(json.dumps({"source": SOURCE, "indexes": sorted(records.items())},
                                ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
