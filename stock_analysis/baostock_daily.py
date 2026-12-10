"""Run the BaoStock SDK in a bounded subprocess, isolated from the chart server."""
from contextlib import redirect_stdout
from datetime import date, timedelta
from importlib.metadata import version
import json
import subprocess
import sys

import pandas as pd


VERSION = "0.9.4"
FIELDS = "date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,isST".split(",")
TIMEOUT = 30


def _check(result, step):
    if result.error_code != "0":
        raise RuntimeError(f"BaoStock {step} ({result.error_code}): {result.error_msg}")


def collect_rows(code, start, end, client):
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    _check(client.login(), "login")
    rows = []
    try:
        while first <= last:
            # The 0.9.4 cursor can stop at a failed page read without an error code.
            # Limit each request to fewer calendar days than the 2,000-row page.
            stop = min(first + timedelta(days=1825), last)
            result = client.query_history_k_data_plus(
                code, ",".join(FIELDS), start_date=first.isoformat(), end_date=stop.isoformat(),
                frequency="d", adjustflag="3",
            )
            _check(result, "daily query")
            if result.fields != FIELDS:
                raise ValueError("BaoStock returned unexpected daily fields")
            while result.next():
                row = result.get_row_data()
                if len(row) != len(FIELDS) or row[1] != code or row[9] != "3":
                    raise ValueError("BaoStock returned a different instrument or adjustment")
                if not first <= date.fromisoformat(row[0]) <= stop:
                    raise ValueError("BaoStock returned a date outside the requested interval")
                rows.append(row)
            _check(result, "daily cursor")
            first = stop + timedelta(days=1)
    finally:
        client.logout()
    return rows


def baostock(instrument, start, end):
    if instrument.kind != "stock":
        raise ValueError("BaoStock is configured for A-share equities only")
    code = f"{instrument.market}.{instrument.code}"
    try:
        result = subprocess.run([sys.executable, "-m", __name__, code, start, end],
                                timeout=TIMEOUT, capture_output=True, encoding="utf-8")
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError(f"BaoStock daily collection exceeded {TIMEOUT}s") from exc
    if result.returncode:
        lines = result.stderr.strip().splitlines()
        raise RuntimeError(lines[-1] if lines else "BaoStock daily collection failed")

    frame = pd.DataFrame(json.loads(result.stdout), columns=FIELDS)
    if not frame.tradestatus.isin(["0", "1"]).all() or not frame.isST.isin(["0", "1"]).all():
        raise ValueError("BaoStock returned unknown trading or ST flags")
    frame = frame.drop(columns=["code", "adjustflag"]).rename(columns={
        "volume": "volume_lots", "amount": "turnover_cny", "preclose": "previous_close",
        "turn": "turnover_rate_pct", "tradestatus": "trade_status", "isST": "is_st",
    })
    frame["volume_lots"] = pd.to_numeric(frame.volume_lots, errors="raise") / 100
    return frame


if __name__ == "__main__":
    try:
        if version("baostock") != VERSION:
            raise RuntimeError(f"BaoStock {VERSION} is required")
        import baostock as client

        # The SDK prints status messages, so keep stdout exclusively for data.
        with redirect_stdout(sys.stderr):
            rows = collect_rows(*sys.argv[1:], client)
        print(json.dumps(rows, ensure_ascii=True))
    except Exception as exc:
        print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
        raise SystemExit(1)
