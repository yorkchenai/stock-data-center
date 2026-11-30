import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = new URL((process.env.PAGES_URL || "https://yorkchenai.github.io/stock-data-center").replace(/\/$/, "") + "/");
url.searchParams.set("release", process.env.GITHUB_RUN_ID || "stock-watchlist-smoke");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
try {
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
  console.log("Published mobile index board, stock lookup, watchlist and theme controls passed.");
} finally {
  await browser.close();
}
