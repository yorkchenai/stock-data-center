// Presentation adapters only. Consume canonical values from either engine.
const rise = "#ff9ca3";
const fall = "#93dfb5";
export const COLORS = {
  rise,
  fall,
  candleRise: rise + "99",
  candleFall: fall + "99",
  unfinishedRise: "#754759",
  unfinishedFall: "#3b6359",
  minutePrice: "#b2daff",
  minuteAverage: "#f1c78f",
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
export const DAY_COLORS = {
  rise: "#ad3650",
  fall: "#166d54",
  candleRise: "#ad365099",
  candleFall: "#166d5499",
  unfinishedRise: "#f6c4d1",
  unfinishedFall: "#b6dfcd",
  histogramRise: "#ad3650",
  histogramFall: "#168065",
  minutePrice: "#275c8b",
  minuteAverage: "#884b20",
  MA5: "#9e5427",
  MA10: "#366399",
  MA20: "#855096",
  MA60: "#27766b",
  VOL5: "#a5592d",
  VOL10: "#366399",
  DIF: "#a5592d",
  DEA: "#366399",
  RSI6: "#936521",
  RSI12: "#366399",
  RSI14: "#8a559c",
  RSI24: "#166d54",
  ADX14: "#5a4a68",
  "+DI": "#ad3650",
  "-DI": "#166d54",
};
export const PANELS = [
  { title: "价格与均线", fields: ["MA5", "MA10", "MA20", "MA60"], height: 340, lineWidth: 1.5 },
  { title: "成交量 · 手", fields: ["VOL5", "VOL10"], height: 225, lineWidth: 1.5 },
  { title: "MACD · 两倍柱值", fields: ["DIF", "DEA"], height: 225, lineWidth: 1.5 },
  {
    title: "RSI · 相对强弱",
    fields: ["RSI6", "RSI12", "RSI14", "RSI24"],
    height: 225,
    thresholdNote: "30 以下超卖 · 50 强弱中轴 · 70 以上超买",
  },
  {
    title: "ADX · 独立补充",
    fields: ["ADX14", "+DI", "-DI"],
    height: 225,
    thresholdNote: "低于 20 趋势偏弱 · 25 起趋势较明确 · +DI 较高则上行占优，−DI 较高则下行占优",
  },
];

export const chartTime = (row) => row.time ?? row.date;

export function linePoints(rows, field) {
  return rows.map((row) =>
    Number.isFinite(row[field])
      ? { time: chartTime(row), value: row[field] }
      : { time: chartTime(row) },
  );
}

export function seriesData(rows, colors = COLORS) {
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
        color: row.close >= row.open ? colors.unfinishedRise : colors.unfinishedFall,
        borderColor: row.close >= row.open ? colors.rise : colors.fall,
        wickColor: row.close >= row.open ? colors.rise : colors.fall,
      } : {}),
    })),
    // volume_lots and VOL lines are already in lots. No conversion is applied here.
    volume: rows.map((row) => ({
      time: chartTime(row),
      value: row.volume_lots,
      color: row.close >= row.open ? colors.histogramRise : colors.histogramFall,
    })),
    macd: rows.map((row) =>
      Number.isFinite(row.MACD_hist)
        ? {
            time: chartTime(row),
            value: row.MACD_hist,
            color: row.MACD_hist >= 0 ? colors.histogramRise : colors.histogramFall,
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
