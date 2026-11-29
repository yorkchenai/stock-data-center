// Presentation adapters only. Consume canonical values from either engine.
const rise = "#ff9ca3";
const fall = "#93dfb5";
export const COLORS = {
  rise,
  fall,
  candleRise: rise + "99",
  candleFall: fall + "99",
  histogramRise: "#d46673",
  histogramFall: "#3e9e90",
  MA5: "#f4b678",
  MA10: "#a6caff",
  MA20: "#e1aff6",
  MA60: "#90dbc9",
  VOL5: "#ffc28c",
  VOL10: "#a6caff",
  DIF: "#ffc28c",
  DEA: "#a6caff",
  RSI6: "#f0c371",
  RSI12: "#a6caff",
  RSI14: "#dfb2f5",
  RSI24: "#93dfb5",
  ADX14: "#ebe0f7",
  "+DI": "#ff9ca3",
  "-DI": "#93dfb5",
};
export const PANELS = [
  { title: "价格与均线", fields: ["MA5", "MA10", "MA20", "MA60"], height: 340, lineWidth: 1.5 },
  { title: "成交量 · 手", fields: ["VOL5", "VOL10"], height: 225, lineWidth: 1.5 },
  { title: "MACD · 两倍柱值", fields: ["DIF", "DEA"], height: 225, lineWidth: 1.5 },
  {
    title: "RSI · 相对强弱",
    fields: ["RSI6", "RSI12", "RSI14", "RSI24"],
    height: 225,
  },
  { title: "ADX · 独立补充", fields: ["ADX14", "+DI", "-DI"], height: 225 },
];

export const chartTime = (row) => row.time ?? row.date;

export function linePoints(rows, field) {
  return rows.map((row) =>
    Number.isFinite(row[field])
      ? { time: chartTime(row), value: row[field] }
      : { time: chartTime(row) },
  );
}

export function seriesData(rows) {
  const lines = {};
  for (const panel of PANELS) {
    for (const field of panel.fields) lines[field] = linePoints(rows, field);
  }
  return {
    candles: rows.map((row) => ({
      time: chartTime(row),
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      ...(row.period_state === "forming" || row.period_state === "incomplete" ? {
        color: row.close >= row.open ? "#754759" : "#3b6359",
        borderColor: row.close >= row.open ? rise : fall,
        wickColor: row.close >= row.open ? rise : fall,
      } : {}),
    })),
    // volume_lots and VOL lines are already in lots. No conversion is applied here.
    volume: rows.map((row) => ({
      time: chartTime(row),
      value: row.volume_lots,
      color: row.close >= row.open ? COLORS.histogramRise : COLORS.histogramFall,
    })),
    macd: rows.map((row) =>
      Number.isFinite(row.MACD_hist)
        ? {
            time: chartTime(row),
            value: row.MACD_hist,
            color: row.MACD_hist >= 0 ? COLORS.histogramRise : COLORS.histogramFall,
          }
        : { time: chartTime(row) },
    ),
    lines,
  };
}

export function dateKey(time) {
  if (typeof time === "string" || Number.isFinite(time)) return time;
  if (time && typeof time === "object") {
    return `${time.year}-${String(time.month).padStart(2, "0")}-${String(time.day).padStart(2, "0")}`;
  }
  return null;
}

export function formatValue(value, digits = 8) {
  return Number.isFinite(value)
    ? value.toLocaleString("zh-CN", { maximumFractionDigits: digits })
    : "—";
}
