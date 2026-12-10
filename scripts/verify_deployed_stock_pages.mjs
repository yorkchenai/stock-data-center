import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { checkWatchlistTransfer } from "./pages_watchlist_transfer.mjs";

const url = new URL((process.env.PAGES_URL || "https://yorkchenai.github.io/stock-data-center").replace(/\/$/, "") + "/");
url.searchParams.set("release", process.env.GITHUB_RUN_ID || "stock-watchlist-smoke");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
try {
  await checkWatchlistTransfer(browser,url.href);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const picker = page.getByLabel("主题切换");
  const appearance = () => page.locator("html").getAttribute("data-theme");

  async function checkThemePicker() {
    await picker.waitFor({ state: "visible" });
    assert.equal(await picker.isEnabled(), true);
    assert.equal(await picker.evaluate((control) => {
      const bounds = control.getBoundingClientRect();
      const nav = document.querySelector(".section-nav").getBoundingClientRect();
      return bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= nav.top &&
        document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2) === control;
    }), true, "Theme picker must be visible and tappable above the navigation");
  }

  assert.equal((await page.goto(url.href, { waitUntil: "domcontentloaded" })).status(), 200);
  await checkThemePicker();
  await picker.selectOption("day");
  assert.equal(await appearance(), "day");
  const favorite = page.locator("#favorite-current-stock:enabled");
  await favorite.waitFor();
  await page.locator("#stock-news-link").waitFor({ timeout: 10_000 });
  await page.locator("#stock-news button:enabled").waitFor({ timeout: 12_000 });
  console.log("Published index news:", JSON.stringify({
    articles: await page.locator("#instrument-news li").count(),
    status: await page.locator("#instrument-news [role=status]").textContent(),
    latest: await page.locator("#instrument-news li small").allTextContents().then((dates) => dates[0] ?? null),
  }));
  const stockNewsRelay = await page.evaluate(async () => {
    const origin = document.documentElement.dataset.analysisOrigin;
    async function read(query) {
      try {
        const endpoint = new URL("/api/stock-news", origin);
        endpoint.search = new URLSearchParams(query);
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(9_000) });
        return { status: response.status, ...(response.ok ? await response.json() : {}) };
      } catch (error) {
        return { status: error.name };
      }
    }
    const [company, first, announcements] = await Promise.all([
      read({ symbol: "sz300078" }), read({ keyword: "思创智联" }), read({ announcements: "sz300078" }),
    ]);
    const stock = first.rows?.length ? first : await read({ keyword: "300078" });
    const sector = company.industry ? await read({ keyword: company.industry }) : null;
    return { stockStatus: stock.status, articles: stock.rows?.length ?? 0,
      industryStatus: company.status, industry: company.industry ?? null, sectorStatus: sector?.status ?? null,
      sectorArticles: sector?.rows?.length ?? 0, announcementsStatus: announcements.status,
      announcements: announcements.rows?.length ?? 0, latestAnnouncementDate: announcements.rows?.[0]?.time ?? null };
  });
  console.log("Published news relay for sz300078:", JSON.stringify(stockNewsRelay));
  const announcementSnapshot = await page.evaluate(async () => {
    const response = await fetch("./stock-announcements-snapshot.json", { cache: "no-store" });
    if (!response.ok) return { status: response.status };
    const { entries } = await response.json();
    return Object.fromEntries(Object.entries(entries).map(([symbol, entry]) => [symbol, entry.rows.length]));
  });
  console.log("Published same-origin announcement snapshot:", JSON.stringify(announcementSnapshot));
  await page.locator("#top-time-axis .top-axis-ticks span").first().waitFor();
  assert.equal(await page.locator("#kind").inputValue(), "auto");
  assert.equal(await favorite.textContent(), "加入自选股");
  const name = await page.locator("#instrument-name").textContent();
  await favorite.click();
  const tab = page.getByRole("button", { name: /^自选股/ });
  await tab.click();
  const saved = page.locator("#stock-watchlist-items").getByRole("button", { name, exact: true });
  assert.equal(await saved.isVisible(), true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await favorite.waitFor();
  await tab.click();
  assert.equal(await saved.isVisible(), true);
  await saved.click();
  assert.equal(await page.locator("#stock-analysis").isVisible(), true);
  assert.equal(await page.locator("#kind").inputValue(), "auto");
  assert.equal(await picker.inputValue(), "day");
  const symbol = page.locator("#symbol");
  const suggestions = page.locator("#symbol-suggestions");
  await symbol.fill("gzmt");
  await suggestions.getByRole("button", { name: /贵州茅台.*sh600519/ }).waitFor();
  await symbol.fill("沪指");
  await suggestions.getByRole("button", { name: /上证指数.*sh000001/ }).waitFor();
  await symbol.fill("000001");
  await suggestions.getByRole("button", { name: /上证指数.*sh000001/ }).waitFor();
  await suggestions.getByRole("button", { name: /平安银行.*sz000001/ }).waitFor();
  for (const [path, initialTheme, chosenTheme] of [
    ["funds.html", "day", "night"],
    ["etf.html", "night", "auto"],
  ]) {
    const destination = new URL(path, url);
    destination.search = url.search;
    assert.equal((await page.goto(destination.href, { waitUntil: "domcontentloaded" })).status(), 200);
    await checkThemePicker();
    assert.equal(await picker.inputValue(), initialTheme);
    await picker.selectOption(chosenTheme);
    assert.equal(await picker.inputValue(), chosenTheme);
    if (chosenTheme !== "auto") assert.equal(await appearance(), chosenTheme);
    if (path === "funds.html") {
      const board = page.locator(".market-board");
      await board.getByRole("button", { name: "添加指数", exact: true }).click();
      await board.getByRole("searchbox").fill("半导体");
      await board.getByRole("button", { name: "搜索", exact: true }).click();
      await board.getByRole("button", { name: /添加 半导体 .*BK1036/ }).click();
      assert.equal(await board.locator("article").count(), 4);
      await board.getByRole("button", { name: /展开其余 1 个指数/ }).click();
      await board.getByRole("heading", { name: "半导体", exact: true }).waitFor();
      await board.getByRole("button", { name: "收起其余指数" }).click();
      assert.equal(await board.locator("article").count(), 4);
    }
  }
  assert.deepEqual(pageErrors, []);
  const indexPage=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const indices=[
    ["1.000001","上证指数"],["0.399001","深证成指"],["0.399006","创业板指"],["1.000688","科创50"],
    ["2.H30184","半导体"],["2.931865","中证半导"],["2.H30007","芯片产业"],["0.980017","国证芯片"],
    ["2.931582","数字经济"],["2.930713","CS人工智"],["2.H30590","机器人"],["0.980022","机器人产业"],
  ];
  await indexPage.addInitScript((records)=>localStorage.setItem("stock-data-center.market-indexes.v1",JSON.stringify(records)),
    indices.map(([id,name])=>({id,name})));
  await indexPage.route("https://push2his.eastmoney.com/**",(route)=>route.abort());
  await indexPage.route("https://push2.eastmoney.com/**",(route)=>route.abort());
  await indexPage.route("https://push2delay.eastmoney.com/**",(route)=>route.abort());
  await indexPage.route("https://proxy.finance.qq.com/**",(route)=>route.abort());
  const funds=new URL("funds.html",url);
  funds.search=url.search;
  await indexPage.goto(funds.href,{waitUntil:"domcontentloaded"});
  await indexPage.getByRole("button",{name:"展开其余 8 个指数"}).click();
  const timestamps=await Promise.all(indices.map(async([id])=>{
    const card=indexPage.locator(`[data-index-quote="${id}"]`);
    const timestamp=card.locator("small").filter({hasText:/\d{4}-\d{2}-\d{2} \d{2}:\d{2} · 东方财富(?: · (?:待更新|最近快照|数据过期))?$/});
    await timestamp.waitFor({timeout:30_000});
    assert.match(await card.locator("strong").innerText(),/^\d[\d,]*\.\d{2}$/);
    assert.match(await card.locator("p").innerText(),/%$/);
    return [id,await timestamp.innerText()];
  }));
  console.log("Published mobile index quotes displayed:",JSON.stringify(timestamps));
  const desktop=await browser.newPage({viewport:{width:1440,height:900}});
  await desktop.addInitScript((records)=>localStorage.setItem("stock-data-center.market-indexes.v1",JSON.stringify(records)),
    indices.map(([id,name])=>({id,name})));
  await desktop.route(/\/api\/index-market\?|https:\/\/(?:push2(?:his|delay)?\.eastmoney\.com|proxy\.finance\.qq\.com)\//,
    (route)=>route.abort());
  await desktop.goto(funds.href,{waitUntil:"domcontentloaded"});
  await desktop.getByRole("button",{name:"展开其余 8 个指数"}).click();
  const snapshots=await Promise.all(indices.map(async ([id])=>{
    const card=desktop.locator(`[data-index-quote="${id}"]`);
    const timestamp=card.locator("small").filter({hasText:/\d{4}-\d{2}-\d{2} \d{2}:\d{2} · 东方财富 · (?:最近快照|数据过期)$/});
    await timestamp.waitFor({timeout:15_000});
    assert.match(await card.locator("strong").innerText(),/^\d[\d,]*\.\d{2}$/);
    assert.match(await card.locator("p").innerText(),/%$/);
    return [id,await timestamp.innerText()];
  }));
  console.log("Published desktop index snapshots displayed:",JSON.stringify(snapshots));
  const sectorCurves=await Promise.all(indices.filter(([id])=>id.startsWith("2.")).map(async ([id])=>{
    const select=`[data-index-quote="${id}"] canvas`;
    const curve=desktop.locator(select);
    await Promise.all([curve.waitFor({timeout:15_000}),indexPage.locator(select).waitFor({timeout:15_000})]);
    const title=await curve.getAttribute("title");
    assert.match(title,/^近期日线走势 · (东方财富|中证指数)$/);
    assert.equal(await curve.evaluate((canvas)=>canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height)
      .data.some((component,i)=>i%4===3 && component>0)),true);
    return [id,title];
  }));
  console.log("Published sector curves drawn from the daily snapshot with external sources blocked:",JSON.stringify(sectorCurves));
  console.log("Published mobile index board, stock lookup, watchlist and theme controls passed.");
} finally {
  await browser.close();
}
