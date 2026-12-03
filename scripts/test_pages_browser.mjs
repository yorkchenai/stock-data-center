// Headless development checks. No TLS/CORS/security bypass flags are used.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { checkChartControls } from "./pages_chart_checks.mjs";
import { checkWatchlistTransfer } from "./pages_watchlist_transfer.mjs";

const site = path.resolve(process.env.PAGES_SITE || "work/pages-site");
const output = process.env.BROWSER_OUTPUT || "work/pages-browser";
await mkdir(output, { recursive: true });
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".json": "application/json",
};
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (!pathname.startsWith("/stock-data-center/")) {
      response.writeHead(404).end();
      return;
    }
    const file = path.resolve(
      site,
      pathname.slice("/stock-data-center/".length) || "index.html",
    );
    if (!file.startsWith(site + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/json",
    });
    response.end(await readFile(file));
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const localURL = `http://127.0.0.1:${server.address().port}/stock-data-center/`;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
const report = {
  at: new Date().toISOString(),
  mode: "offline real-history fixture; NOT live provider verification",
  viewports: [],
};
async function checkCloseMarkers(page, rows) {
  const range = await page.locator("#visible-range").textContent();
  const [start, end] = range.match(/\d{4}-\d{2}-\d{2}/g);
  const visible = rows.filter((row) => row.date >= start && row.date <= end);
  const high = visible.reduce((best, row) => row.close > best.close ? row : best);
  const low = visible.reduce((best, row) => row.close < best.close ? row : best);
  const expected = (high===low ? [high] : [high, low]).map(({date, close})=>({
    date, close, value:close.toLocaleString("zh-CN", {maximumFractionDigits:8}),
  }));
  await page.waitForFunction((points)=>{
    const chart = document.querySelector("#chart").getBoundingClientRect();
    const scale = window.stockChart.timeScale();
    const pane = window.stockChart.panes()[0];
    const candles = pane.getSeries()[0];
    const paneHeight = pane.getHeight();
    const paneTop = pane.getHTMLElement().getBoundingClientRect().top;
    const labels = [...document.querySelectorAll(".close-extreme:not([hidden])")];
    return labels.length===points.length && labels.every((label,index)=>{
      const {date,close,value} = points[index];
      const bounds = label.firstElementChild.getBoundingClientRect();
      return label.dataset.date===date && label.textContent===value &&
        Math.abs(parseFloat(label.style.left)-scale.timeToCoordinate(date))<1 &&
        Math.abs(label.getBoundingClientRect().top-paneTop-candles.priceToCoordinate(close))<1 &&
        bounds.left>=chart.left && bounds.right<=chart.left+scale.width() &&
        bounds.top>=chart.top && bounds.bottom<=chart.top+paneHeight;
    });
  },expected,{timeout:4_000});
  return expected;
}
try {
  await checkWatchlistTransfer(browser,localURL);
  const snapshot = JSON.parse(
    await readFile(path.join(site, "api/demo"), "utf8"),
  );
  for (const [width, height, mobile] of [
    [1366, 768, false],
    [1440, 900, false],
    [1920, 1080, false],
    [390, 844, true],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const page = await context.newPage(),
      errors = [];
    await page.addInitScript(()=>{
      let library;
      Object.defineProperty(window,"LightweightCharts",{
        get:()=>library,
        set(value) {
          library = {...value,createChart(...args) {
            window.stockChart = value.createChart(...args);
            return window.stockChart;
          }};
        },
      });
    });
    page.on("pageerror", (error) => errors.push(error.stack??error.message));
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    let industryUnavailable = false;
    let announcementsUnavailable = false;
    const newsFixture = (title, date, id) => ({
      title, date, mediaName: "测试来源", url: `https://finance.eastmoney.com/a/${id}.html`,
    });
    await context.route("https://search-api-web.eastmoney.com/search/jsonp?*", async (route) => {
      const { searchParams } = new URL(route.request().url());
      const { keyword, param } = JSON.parse(searchParams.get("param"));
      assert.equal(param.cmsArticleWebOld.sort, "time");
      const articles = [
        newsFixture(`${keyword}较早报道`, "2026-11-25 13:00:00", 1),
        newsFixture(`<em>${keyword}</em>最新报道`, "2026-11-27 14:30:00", 2),
        newsFixture("日期格式无效", "2026-02-30 13:00:00", 3),
        { ...newsFixture("无效链接", "2026-11-28 15:00:00", 4), url: "javascript:alert(1)" },
      ];
      const result = keyword === "酿酒行业" ? { cmsArticleWebOld: { list: articles } } : { cmsArticleWebOld: articles };
      await route.fulfill({ contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" },
        body: `${searchParams.get("cb")}(${JSON.stringify({ result })});` });
    });
    await context.route("https://push2.eastmoney.com/api/qt/stock/get?*", async (route) => {
      const { searchParams } = new URL(route.request().url());
      assert.equal(searchParams.get("secid"), "1.600519");
      const data = { f57: "600519", f127: industryUnavailable ? "-" : "酿酒行业" };
      await route.fulfill({ contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" },
        body: `${searchParams.get("cb")}(${JSON.stringify({ data })});` });
    });
    await context.route("https://np-anotice-stock.eastmoney.com/api/security/ann?*", async (route) => {
      assert.equal(new URL(route.request().url()).searchParams.get("stock_list"), "600519");
      if (announcementsUnavailable) return route.abort("failed");
      await route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: { data: { list: [
        { art_code: "AN202611251234567890", title: "贵州茅台较早公告", notice_date: "2026-11-25" },
        { art_code: "AN202611271234567890", title: "贵州茅台最新公告", notice_date: "2026-11-27" },
      ] } } });
    });
    await context.route("**/stock-announcements-snapshot.json", (route) => route.fulfill({ json: {
      version: 1, entries: { sh600519: { syncedAt: new Date().toISOString(), rows: [{
        title: "贵州茅台同站公告快照", time: "2026-11-27", media: "巨潮资讯",
        url: "https://static.cninfo.com.cn/finalpage/2026-11-27/1225484654.PDF",
      }] } },
    } }));
    await page.route("https://push2his.eastmoney.com/**", async (route) => {
      const u = new URL(route.request().url()),
        start = u.searchParams.get("beg"),
        end = u.searchParams.get("end"),
        code = u.searchParams.get("secid") === "1.600519" ? "600519" : "000688";
      const rows = snapshot.rows.filter(
        (r) =>
          r.date.replaceAll("-", "") >= start &&
          r.date.replaceAll("-", "") <= end,
      );
      await route.fulfill({
        json: {
          data: {
            code,
            name: code === "600519" ? "贵州茅台" : "科创50",
            market: 1,
            klines: rows.map((r) =>
              [
                r.date,
                r.open,
                r.close,
                r.high,
                r.low,
                r.volume_lots,
                r.turnover_cny,
              ].join(","),
            ),
          },
        },
      });
    });
    await page.goto(localURL);
    await page.waitForFunction(() =>
      document.querySelector("#history-label").textContent.includes("1,551"),
    );
    const news = page.locator("#instrument-news");
    await news.getByRole("link", { name: "科创50最新报道" }).waitFor();
    assert.equal(await news.locator("li a").first().textContent(), "科创50最新报道");
    assert.equal(await news.locator("li").count(), 2);
    assert.equal(await page.locator("#industry-news").isVisible(), false);
    assert.equal(await page.locator("#company-announcements").isVisible(), false);
    assert.match(
      await page.locator("#data-timestamp").textContent(),
      /非最新行情/,
    );
    assert.equal(await page.locator("#kind").inputValue(), "auto");
    assert.equal(await page.locator(".pane-legend").count(), 5);
    const axis=page.locator("#top-time-axis");
    await axis.locator(".top-axis-ticks span").first().waitFor();
    if (!mobile) {
      await axis.scrollIntoViewIfNeeded();
      const box=await axis.boundingBox();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
      const badge=axis.locator(".top-axis-date");
      await badge.waitFor();
      assert.equal(await badge.textContent(),await page.locator("#selected-date").textContent());
      const range=await page.evaluate(()=>window.stockChart.timeScale().getVisibleLogicalRange());
      await page.mouse.down();
      await page.mouse.move(box.x+box.width/2+140,box.y+box.height/2,{steps:5});
      await page.mouse.up();
      await page.waitForFunction((from)=>window.stockChart.timeScale().getVisibleLogicalRange().from<from-1,range.from);
    }
    const paneHeights = await page.evaluate(()=>window.stockChart.panes().map((pane)=>pane.getHeight()));
    const oldHeight = Math.min(1100,Math.max(mobile ? 790 : 770,height-300));
    const originalPlotHeight = oldHeight - 22;
    assert.ok(Math.abs(paneHeights[0] - originalPlotHeight*340/940)<4, "main pane retains its height");
    assert.ok(paneHeights.slice(1).every((value)=>Math.abs(value - originalPlotHeight*225/940)<4),
      "each indicator pane is 50% taller");
    await page.locator('[data-range="all"]').click();
    await page.waitForFunction(() =>
      document
        .querySelector("#visible-range")
        .textContent.includes("2020-07-01"),
    );
    await checkCloseMarkers(page,snapshot.rows);
    await page.locator("#display-start").fill("2021-01-01");
    await page.locator("#display-end").fill("2021-12-31");
    const before = requests.length;
    await page.locator("#range-form button").click();
    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("显示区间已调整") &&
      /2021-01-04.*2021-12-31/.test(document.querySelector("#visible-range").textContent),
    );
    await checkCloseMarkers(page,snapshot.rows);
    assert.equal(
      requests.length,
      before,
      "display date adjustment must never issue requests",
    );
    await page.locator("#load").click();
    await page.waitForFunction(() =>
      document
        .querySelector("#data-timestamp")
        .textContent.includes("取数完成"),
    );
    assert.ok(
      requests.some((url) => url.startsWith("https://push2his.eastmoney.com/")),
    );
    assert.equal(
      await page.locator("#instrument-name").textContent(),
      "科创50",
    );
    assert.equal(await page.locator("#kind").inputValue(), "auto");
    assert.equal(await page.locator('[data-timeframe="day"]').getAttribute("aria-pressed"), "true");
    const candles = () => page.evaluate(() => window.stockChart.panes()[0].getSeries()[0].data());
    const daily = await candles();
    const historyRequests = () => requests.filter((url) =>
      url.includes("eastmoney.com") || url.includes("finance.qq.com")).length;
    const beforeSwitching = historyRequests();
    for (const [period, label] of [["week", "根周K"], ["month", "根月K"]]) {
      await page.locator(`[data-timeframe="${period}"]`).click();
      await page.waitForFunction((text) => document.querySelector("#history-label").textContent.includes(text), label);
      const bars = await candles();
      assert.ok(bars.length > 0 && bars.length < daily.length);
      assert.equal(bars.at(-1).time, daily.at(-1).time);
      assert.equal(bars.at(-1).close, daily.at(-1).close);
      assert.equal(await page.evaluate(() => window.stockChart.panes().length), 5);
    }
    await page.locator('[data-timeframe="day"]').click();
    assert.deepEqual(await candles(), daily);
    assert.equal(historyRequests(), beforeSwitching, "derived candles never request a second history");
    const controls = await checkChartControls(page, {
      firstDate: snapshot.rows[0].date,
      lastDate: snapshot.rows.at(-1).date,
      rows: snapshot.rows.length,
      mobile,
    });
    const closeMarkers = await checkCloseMarkers(page,snapshot.rows);
    const layout = await page.evaluate(() => {
      const legends = [...document.querySelectorAll(".pane-legend")].map(
        (element) => {
          const r = element.getBoundingClientRect();
          return {
            height: r.height,
            width: r.width,
            clipped: element.scrollWidth > element.clientWidth + 1,
            text: element.textContent,
          };
        },
      );
      return {
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
        legends,
      };
    });
    assert.ok(layout.documentWidth <= width + 1, "no horizontal page overflow");
    assert.ok(
      layout.legends.every((legend) => !legend.clipped),
      "legend values must wrap without clipping",
    );
    assert.deepEqual(errors, [], "browser runtime errors");
    await page.screenshot({
      path: path.join(output, `${width}x${height}.png`),
      fullPage: true,
    });
    report.viewports.push({
      width,
      height,
      mobile,
      status: "passed",
      controls,
      paneHeights,
      closeMarkers,
      ...layout,
    });
    if (mobile) {
      await page.getByRole("button", { name: "加入自选股", exact: true }).click();
      assert.equal(await page.getByRole("button", { name: "已加入自选股", exact: true }).count(), 1);
      await page.locator("#show-stock-watchlist").click();
      assert.equal(await page.locator("#stock-analysis").isVisible(), false);
      const saved = page.locator("#stock-watchlist-items li");
      assert.match(await saved.first().textContent(), /科创50.*sh000688/);
      await page.locator("#stock-watchlist-symbol").fill("600519");
      await page.locator("#stock-watchlist-form button").click();
      assert.equal(await saved.count(), 2);
      await page.locator("#stock-watchlist-symbol").fill("sh600519");
      await page.locator("#stock-watchlist-form button").click();
      assert.match(await page.locator("#stock-watchlist-status").textContent(), /已在自选股中/);
      await page.reload();
      await page.waitForFunction(() => !document.querySelector("#favorite-current-stock").disabled);
      await page.locator("#show-stock-watchlist").click();
      assert.equal(await saved.count(), 2);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await saved.nth(1).getByRole("button", { name: "sh600519", exact: true }).click();
      await page.waitForFunction(() => document.querySelector("#instrument-name").textContent === "贵州茅台");
      await news.getByRole("link", { name: "贵州茅台最新报道" }).waitFor();
      const companyAnnouncements = page.locator("#company-announcements");
      await companyAnnouncements.getByRole("link", { name: "贵州茅台最新公告" }).waitFor();
      assert.equal(await companyAnnouncements.locator("li a").first().getAttribute("href"),
        "https://data.eastmoney.com/notices/detail/600519/AN202611271234567890.html");
      const industryNews = page.locator("#industry-news");
      await industryNews.getByRole("link", { name: "酿酒行业最新报道" }).waitFor();
      assert.equal(await industryNews.locator("li small").first().textContent(), "测试来源 · 2026-11-27 14:30");
      industryUnavailable = true;
      announcementsUnavailable = true;
      await page.evaluate(() => { AbortSignal.any = undefined; });
      await page.getByRole("button", { name: "刷新资讯" }).click();
      await industryNews.getByText("暂未查到所属行业").waitFor();
      await news.getByRole("link", { name: "贵州茅台最新报道" }).waitFor();
      await companyAnnouncements.getByRole("link", { name: "贵州茅台同站公告快照" }).waitFor();
      await companyAnnouncements.getByText(/公告快照 · 北京时间/).waitFor();
      assert.equal(await page.locator("#stock-analysis").isVisible(), true);
      assert.equal(await page.locator("#kind").inputValue(), "auto");
      await page.locator("#show-stock-watchlist").click();
      assert.match(await saved.nth(1).textContent(), /贵州茅台.*sh600519/);
      await saved.nth(1).getByRole("button", { name: "移除 贵州茅台" }).click();
      assert.equal(await saved.count(), 1);
      await page.locator("#show-stock-analysis").click();

      const symbolInput = page.locator("#symbol");
      const suggestions = page.locator("#symbol-suggestions");
      await symbolInput.fill("GZMT");
      await suggestions.getByRole("button", { name: /贵州茅台.*sh600519/ }).waitFor();
      await symbolInput.fill("科创板50");
      await suggestions.getByRole("button", { name: /科创50.*sh000688/ }).waitFor();
      await symbolInput.press("Enter");
      await page.waitForFunction(() => document.querySelector("#instrument-name").textContent === "科创50");
      await news.getByRole("link", { name: "科创50最新报道" }).waitFor();
      assert.equal(await industryNews.isVisible(), false);
      assert.equal(await companyAnnouncements.isVisible(), false);
      assert.equal(await symbolInput.inputValue(), "sh000688");
      await symbolInput.fill("000001");
      await suggestions.getByRole("button", { name: /上证指数.*sh000001/ }).waitFor();
      await suggestions.getByRole("button", { name: /平安银行.*sz000001/ }).waitFor();
      await page.locator("#load").click();
      assert.match(await page.locator("#status").textContent(), /多个标的/);
      await symbolInput.fill("sh000688");
      assert.deepEqual(errors, [], "stock watchlist runtime errors");
    }
    // Explicit failure must leave old data clearly identified and show an error.
    await page.unroute("https://push2his.eastmoney.com/**");
    await page.route(
      /https:\/\/(push2his\.eastmoney\.com|proxy\.finance\.qq\.com)\//,
      (route) => route.abort("failed"),
    );
    await page.locator("#load").click();
    await page.waitForFunction(() =>
      document.querySelector("#status").classList.contains("error"),
    );
    assert.match(await page.locator("#status").textContent(), /未使用存档替代/);
    await context.close();
  }
  const themeContext = await browser.newContext({ timezoneId: "America/Los_Angeles" });
  const themed = await themeContext.newPage();
  const themeErrors = [];
  themed.on("pageerror", (error) => themeErrors.push(error.message));
  const beforeMorning = new Date("2026-11-29T23:59:59.000Z");
  await themed.clock.install({ time: beforeMorning });
  await themed.clock.pauseAt(new Date(beforeMorning.getTime() + 100));
  await themed.goto(localURL);
  const theme = () => themed.locator("html").getAttribute("data-theme");
  const selector = themed.getByLabel("主题切换");
  await themed.waitForFunction(() => document.querySelector("#quote-close").textContent.trim() !== "—");
  const dateRange = await themed.locator("#visible-range").textContent();
  assert.equal(await theme(), "night");
  await themed.clock.fastForward(900);
  assert.equal(await theme(), "day");
  assert.equal(await themed.locator("#visible-range").textContent(), dateRange);
  await themed.clock.setSystemTime(new Date("2026-11-30T09:59:59.000Z"));
  await themed.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(await theme(), "day");
  await themed.clock.fastForward(1000);
  assert.equal(await theme(), "night");
  await selector.selectOption("day");
  assert.equal(await theme(), "day");
  const privateLink = new URL(await themed.getByRole("link", { name: "我的基金持仓" }).getAttribute("href"));
  assert.equal(privateLink.searchParams.get("sdc-theme"), "day");
  await themed.goto(localURL + "funds.html");
  assert.equal(await theme(), "day");
  assert.equal(await selector.inputValue(), "day");
  await themed.goto(localURL + "etf.html?sdc-theme=auto&test=1");
  assert.equal(await theme(), "night");
  assert.equal(await selector.inputValue(), "auto");
  assert.equal(new URL(themed.url()).search, "?test=1");
  assert.deepEqual(themeErrors, []);
  await themeContext.close();
  report.theme = { automaticBeijingTime:true, persistManualChoice:true, navTransfer:true };
  await writeFile(
    path.join(output, "report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  server.close();
}
