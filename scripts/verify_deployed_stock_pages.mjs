import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = new URL((process.env.PAGES_URL || "https://yorkchenai.github.io/stock-data-center").replace(/\/$/, "") + "/");
url.searchParams.set("release", process.env.GITHUB_RUN_ID || "stock-watchlist-smoke");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  assert.equal((await page.goto(url.href, { waitUntil: "domcontentloaded" })).status(), 200);
  const favorite = page.locator("#favorite-current-stock:enabled");
  await favorite.waitFor();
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
  assert.deepEqual(pageErrors, []);
  console.log("Published mobile stock page defaults to auto and retains favorites after reload.");
} finally {
  await browser.close();
}
