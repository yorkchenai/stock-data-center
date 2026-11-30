export function chartPalette() {
  const styles = typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
  const read = (name, fallback) => styles?.getPropertyValue(name).trim() || fallback;
  return {
    background: read("--surface", "#312638"),
    text: read("--muted", "#cbbdd1"),
    border: read("--line", "#51415b"),
    grid: read("--chart-grid", "#44364e"),
    cursor: read("--chart-crosshair", "#947b9e"),
    cursorHorizontal: read("--chart-crosshair-horizontal", "#a88db3"),
    badge: read("--chart-badge", "#6a4c7a"),
    nav: read("--nav-series", "#e4bcf3"),
    returns: read("--return-series", "#a6caff"),
    drawdown: read("--chart-drawdown", "#f49eaa"),
  };
}

export function chartTheme(palette) {
  const { background, text, border, grid, cursor, cursorHorizontal, badge } = palette;
  return {
    layout: { background: { type: "solid", color: background }, textColor: text, panes: { separatorColor: border } },
    grid: { vertLines: { color: grid }, horzLines: { color: grid } },
    crosshair: {
      vertLine: { color: cursor, labelBackgroundColor: badge },
      horzLine: { color: cursorHorizontal, labelBackgroundColor: badge },
    },
    leftPriceScale: { borderColor: border },
    rightPriceScale: { borderColor: border },
    timeScale: { borderColor: border },
  };
}
