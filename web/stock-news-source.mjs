import { validDate } from "./engine.mjs";

export function newsURL(keyword) {
  const url = new URL("https://search-api-web.eastmoney.com/search/jsonp");
  const param = {
    uid: "", keyword, type: ["cmsArticleWebOld"], client: "web", clientType: "web", clientVersion: "curr",
    param: { cmsArticleWebOld: { searchScope: "default", sort: "time", pageIndex: 1, pageSize: 12, preTag: "", postTag: "" } },
  };
  url.searchParams.set("param", JSON.stringify(param));
  return url;
}

export function companyURL({ market, code }) {
  const url = new URL("https://push2.eastmoney.com/api/qt/stock/get");
  url.search = new URLSearchParams({ secid: `${market === "sh" ? "1" : "0"}.${code}`, fields: "f57,f127" });
  return url;
}

export function parseVendorPayload(body, callback) {
  const text = body.trim(), prefix = `${callback}(`;
  return JSON.parse(text.startsWith(prefix) ? text.slice(prefix.length, text.lastIndexOf(")")) : text);
}

export function selectArticles(payload) {
  const group = payload?.result?.cmsArticleWebOld;
  const articles = Array.isArray(group) ? group : group?.list;
  if (!Array.isArray(articles)) return null;
  return articles.slice(0, 24).map((row) => Object.fromEntries(
    ["title", "date", "url", "mediaName"].map((key) => [key,
      typeof row?.[key] === "string" ? row[key].slice(0, 1000) : "",
    ]),
  ));
}

export function selectCompany(payload) {
  const { f57, f127 } = payload?.data ?? {};
  return [f57, f127].map((value) => typeof value === "string" ? value.slice(0, 64) : "");
}

export function companyIndustry(code, data) {
  return data?.[0] === code && typeof data[1] === "string" && /\p{Script=Han}/u.test(data[1]) ? data[1].trim() : "";
}

function plainText(value) {
  return value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

export function normalizeArticles(rows) {
  const byURL = new Map();
  for (const row of rows) {
    const title = plainText(row.title);
    const date = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)/.exec(row.date);
    if (!title || !date) continue;
    let link;
    try {
      validDate(date[1]);
      link = new URL(row.url);
    } catch { continue; }
    if (link.username || link.password ||
        !["http:", "https:"].includes(link.protocol) || !link.hostname.endsWith(".eastmoney.com")) continue;
    link.protocol = "https:";
    link.hash = "";
    const time = `${date[1]} ${date[2]}:${date[3]}`;
    if (time > (byURL.get(link.href)?.time ?? "")) {
      byURL.set(link.href, { title, time, url: link.href, media: plainText(row.mediaName) || "东方财富" });
    }
  }
  return [...byURL.values()].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 6);
}

