import { writeFile } from "node:fs/promises";
import { validPublishedAnnouncements } from "../web/stock-news-source.mjs";

const [relay, pages, output] = process.argv.slice(2);
const symbols = ["sz300078", "sh600519", "sz000001"];
const origin = new URL(pages).origin;

async function json(url) {
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8_000), headers: { Origin: origin } });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}

const previous = await json(`${pages.replace(/\/$/, "")}/stock-announcements-snapshot.json`);
const entries = {};
await Promise.all(symbols.map(async (symbol) => {
  const url = new URL("/api/stock-news", relay);
  url.searchParams.set("announcements", symbol);
  const data = await json(url);
  if (data?.symbol === symbol && validPublishedAnnouncements(data.rows) && data.rows.length) {
    entries[symbol] = { syncedAt: new Date().toISOString(), rows: data.rows };
  } else {
    const prior = previous?.version === 1 ? previous.entries?.[symbol] : null;
    const time = Date.parse(prior?.syncedAt);
    if (Number.isFinite(time) && time >= Date.now() - 5 * 86_400_000 && validPublishedAnnouncements(prior.rows)) {
      entries[symbol] = prior;
    }
  }
}));
await writeFile(output, JSON.stringify({ version: 1, entries }) + "\n");
console.log("Published announcement snapshot:", JSON.stringify(Object.fromEntries(
  Object.entries(entries).map(([symbol, entry]) => [symbol, { count: entry.rows.length, syncedAt: entry.syncedAt }]),
)));
