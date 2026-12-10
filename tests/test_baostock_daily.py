import json
import subprocess
from unittest import TestCase, mock

import pandas as pd

from stock_analysis import data
from stock_analysis.baostock_daily import FIELDS, TIMEOUT, baostock, collect_rows
from stock_analysis.indicators import calculate_indicators
from stock_analysis.symbols import resolve_symbol
from stock_analysis.validation import COLUMNS, OPTIONAL_COLUMNS


CODE = "sh.600519"
ROWS = [
    ["2025-01-03", CODE, "10", "12", "9", "11", "10", "12345", "135795", "3", "1.25", "1", "1"],
    ["2025-01-06", CODE, "11", "11", "11", "11", "11", "0", "0", "3", "", "0", "0"],
]


class BaoStockTests(TestCase):
    def test_uses_full_unadjusted_daily_fields_and_closes_session(self):
        result = mock.Mock(error_code="0", fields=FIELDS)
        result.next.side_effect = [True, True, False]
        result.get_row_data.side_effect = ROWS
        client = mock.Mock()
        client.login.return_value.error_code = "0"
        client.query_history_k_data_plus.return_value = result
        self.assertEqual(collect_rows(CODE, "2025-01-03", "2025-01-06", client), ROWS)
        client.query_history_k_data_plus.assert_called_once_with(
            CODE, ",".join(FIELDS), start_date="2025-01-03", end_date="2025-01-06", frequency="d", adjustflag="3")
        client.logout.assert_called_once()

    def test_primary_preserves_units_optional_values_and_existing_indicators(self):
        instrument = resolve_symbol("600519")
        child = mock.Mock(returncode=0, stdout=json.dumps(ROWS))
        with mock.patch("stock_analysis.baostock_daily.subprocess.run", return_value=child) as run, \
                mock.patch.object(data, "eastmoney") as eastmoney:
            frame, provenance = data.fetch_daily(instrument, "2025-01-03", "2025-01-06")
        eastmoney.assert_not_called()
        self.assertEqual(run.call_args.kwargs["timeout"], TIMEOUT)
        self.assertEqual(list(frame.columns), COLUMNS + OPTIONAL_COLUMNS)
        self.assertEqual(provenance["provider_version"], "0.9.4")
        self.assertEqual(frame.volume_lots.tolist(), [123.45, 0])
        self.assertEqual(frame.turnover_cny.tolist(), [135795, 0])
        self.assertEqual(frame.previous_close.tolist(), [10, 11])
        self.assertEqual(frame.turnover_rate_pct.iloc[0], 1.25)
        self.assertTrue(pd.isna(frame.turnover_rate_pct.iloc[1]))
        self.assertEqual(frame.trade_status.tolist(), [1, 0])
        self.assertEqual(frame.is_st.tolist(), [1, 0])
        annotated = calculate_indicators(frame)
        pd.testing.assert_frame_equal(annotated.drop(columns=OPTIONAL_COLUMNS), calculate_indicators(frame[COLUMNS]))
        pd.testing.assert_frame_equal(annotated[OPTIONAL_COLUMNS], frame[OPTIONAL_COLUMNS])

    def test_timeout_is_a_provider_error(self):
        with mock.patch("stock_analysis.baostock_daily.subprocess.run",
                        side_effect=subprocess.TimeoutExpired("baostock", TIMEOUT)):
            with self.assertRaisesRegex(TimeoutError, "daily collection exceeded"):
                baostock(resolve_symbol("600519"), "2025-01-03", "2025-01-06")
