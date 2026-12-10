"""Read-only, real-data acceptance for the A-share daily collection chain."""
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path
import json

import numpy as np

from stock_analysis.data import fetch_daily
from stock_analysis.indicators import calculate_indicators
from stock_analysis.symbols import resolve_symbol
from stock_analysis.validation import COLUMNS, OPTIONAL_COLUMNS, audit_calendar


def verify():
    start, end = "2024-06-03", "2024-07-31"
    report = {"provider_version": version("baostock"), "tested_at_utc": datetime.now(timezone.utc).isoformat(),
              "start": start, "end": end, "cases": [], "status": "failed"}
    try:
        assert report["provider_version"] == "0.9.4"
        for symbol in ("sh600519", "sz000001", "sh688981"):
            instrument = resolve_symbol(symbol, "stock")
            frame, provenance = fetch_daily(instrument, start, end)
            assert provenance["source"] == "baostock", provenance
            assert provenance["adjustment"] == "none"
            assert list(frame.columns) == COLUMNS + OPTIONAL_COLUMNS
            assert not frame[OPTIONAL_COLUMNS].isna().any().any()
            assert audit_calendar(frame, instrument, start, end)["active_session_dates_match"]
            active = frame[frame.volume_lots > 0]
            vwap = active.turnover_cny / (active.volume_lots * 100)
            assert vwap.between(active.low - .02, active.high + .02).all()
            indicators = calculate_indicators(frame)
            assert indicators["RSI14"].notna().any() and indicators["ADX14"].notna().any()
            assert indicators[OPTIONAL_COLUMNS].equals(frame[OPTIONAL_COLUMNS])
            report["cases"].append({"symbol": symbol, "rows": len(frame), "source": provenance["source"],
                                    "first": frame.date.iloc[0].strftime("%Y-%m-%d"),
                                    "last": frame.date.iloc[-1].strftime("%Y-%m-%d")})
            if symbol == "sh600519":
                attempts = []
                for source in ("eastmoney", "tencent"):
                    try:
                        reference, _ = fetch_daily(instrument, start, end, source)
                    except Exception as exc:
                        attempts.append(str(exc))
                        continue
                    overlap = frame.merge(reference, on="date", suffixes=("_bao", "_ref"))
                    assert len(overlap) >= 20
                    for column in ("open", "high", "low", "close"):
                        np.testing.assert_allclose(overlap[f"{column}_bao"], overlap[f"{column}_ref"], rtol=0, atol=.001)
                    report["unadjusted_cross_check"] = {"source": source, "rows": len(overlap)}
                    break
                else:
                    raise RuntimeError("Neither independent price provider was accessible: " + str(attempts))
        report["status"] = "success"
    except Exception as exc:
        report["error"] = f"{type(exc).__name__}: {exc}"
        raise
    finally:
        output = Path("work/baostock_candidate_test.json")
        output.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps(report, ensure_ascii=False, indent=2)
        output.write_text(text + "\n", encoding="utf-8")
        print(text)


if __name__ == "__main__":
    verify()
