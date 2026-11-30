"""Build the browser lookup from a pinned public stock name/code snapshot.

Run with pypinyin 0.55.0 and the input companies.json from the desired revision:
python -m scripts.generate_symbol_catalog companies.json <source commit SHA>
"""
import argparse
import json
from pathlib import Path
import re
import unicodedata

from pypinyin import Style, lazy_pinyin

from stock_analysis.symbols import resolve_symbol

ROOT = Path(__file__).resolve().parents[1]
COMMON_INDICES = {
    "sh000001": ("上证指数", "沪指", "上证综指", "上证综合指数", "上证"),
    "sz399001": ("深证成指", "深成指", "深指", "深证成份指数", "深证成份"),
    "sz399006": ("创业板指", "创业板指数", "创业板"),
    "sh000688": ("科创50", "科创板50", "科创50指数"),
    "sh000016": ("上证50", "上证50指数"),
    "sh000010": ("上证180", "上证180指数"),
    "sh000300": ("沪深300", "沪深300指数"),
    "sh000905": ("中证500", "中证500指数"),
    "sh000852": ("中证1000", "中证1000指数"),
    "sh000906": ("中证800", "中证800指数"),
    "sh000985": ("中证全指", "中证全指指数"),
    "sh000510": ("中证A500", "中证A500指数", "A500"),
    "sz399005": ("中小100", "中小板指", "中小板指数"),
    "sz399101": ("中小综指", "中小板综指"),
    "sz399102": ("创业板综", "创业板综指", "创业板综合指数"),
    "sz399673": ("创业板50", "创业板50指数"),
}
STOCK_ALIASES = {"sh600519": ("茅台",), "sz000858": ("五粮液",)}


def initials(name):
    name = unicodedata.normalize("NFKC", name)
    return re.sub(r"[^a-z0-9]", "", "".join(lazy_pinyin(name, style=Style.FIRST_LETTER)).lower())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("companies", type=Path)
    parser.add_argument("revision")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.revision):
        parser.error("revision must be a full Git commit SHA")

    companies = {}
    for entry in json.loads(args.companies.read_text(encoding="utf-8")):
        try:
            symbol = resolve_symbol(entry["symbol"], "stock").symbol
        except ValueError:
            continue
        name = unicodedata.normalize("NFKC", entry["name"]).strip()
        if name:
            companies[symbol] = (name, *STOCK_ALIASES.get(symbol, ()))

    indexes = COMMON_INDICES.copy()
    for entry in json.loads((ROOT / "stock_analysis/fund_benchmark_indices.json").read_text(encoding="utf-8")):
        try:
            symbol = resolve_symbol(entry["id"], "index").symbol
        except ValueError:
            continue
        indexes.setdefault(symbol, tuple(entry["aliases"]))

    def rows(records):
        for symbol, (name, *aliases) in sorted(records.items()):
            keywords = [name, initials(name), *aliases, *map(initials, aliases)]
            yield [symbol, *dict.fromkeys(keyword for keyword in keywords if keyword)]

    catalog = {
        "stock_source": f"https://github.com/guidebee/china-stock-data/blob/{args.revision}/data/company/companies.json",
        "stocks": list(rows(companies)),
        "indices": list(rows(indexes)),
    }
    (ROOT / "web/symbol-catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8",
    )


if __name__ == "__main__":
    main()
