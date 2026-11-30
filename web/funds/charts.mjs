import { fitChartWithMarkers, renderChartExtremes } from "./chart-extremes.mjs";
import { chartPalette, chartTheme } from "../chart-theme.mjs";

const percent = (value) => (value * 100).toFixed(2) + "%";

export function createDrawdownChart() {
  const target = document.getElementById("drawdown-chart");
  const report = document.getElementById("drawdown-values");
  const extremes = document.getElementById("drawdown-extremes");
  let chart, line, markers;

  window.addEventListener("sdc-theme-change", () => {
    if (!chart) return;
    const palette = chartPalette();
    chart.applyOptions(chartTheme(palette));
    line.applyOptions({color:palette.drawdown});
  });

  function display(points) {
    const LC = globalThis.LightweightCharts;
    if (!points.length || !LC) {
      markers?.detach();
      chart?.remove();
      chart = markers = null;
      target.classList.add("empty");
      target.textContent = points.length ? "图表库暂不可用。" : "当前统计区间暂无可计算的曲线。";
      renderChartExtremes([],extremes,percent);
      report.textContent = "";
      return;
    }
    if (!chart) {
      const palette = chartPalette(), theme = chartTheme(palette);
      target.classList.remove("empty");
      target.replaceChildren();
      chart = LC.createChart(target,{
        ...theme,
        autoSize:true,
        layout:{...theme.layout,attributionLogo:true},
        timeScale:{...theme.timeScale,rightOffset:1,minBarSpacing:0.01},
        localization:{locale:"zh-CN",priceFormatter:percent},
      });
      line = chart.addSeries(LC.LineSeries,{
        color:palette.drawdown,lineWidth:2,priceLineVisible:false,lastValueVisible:false,
      });
      chart.subscribeCrosshairMove(({time,seriesData})=>{
        const value = seriesData.get(line)?.value;
        report.textContent = typeof time === "string" && Number.isFinite(value) ? `${time} · 回撤 ${percent(value)}` : "";
      });
      markers = LC.createSeriesMarkers(line);
    }
    line.setData(points);
    const labels = renderChartExtremes(points,extremes,percent);
    markers.setMarkers(labels);
    report.textContent = "";
    fitChartWithMarkers(chart,points.length,labels);
  }
  return {display};
}
