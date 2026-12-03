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

export function announcementsURL(code) {
  const url = new URL("https://np-anotice-stock.eastmoney.com/api/security/ann");
  url.search = new URLSearchParams({ stock_list: code, ann_type: "A", page_index: "1", page_size: "12", client_source: "web", sr: "-1" });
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

export function plainText(value) {
  return value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

export function companyAnnouncements(payload, code) {
  const rows = payload?.data?.list;
  if (!Array.isArray(rows)) throw new Error("公司公告数据不可用");
  const byCode = new Map();
  for (const row of rows.slice(0, 24)) {
    const id = row?.art_code;
    if (typeof id !== "string" || !/^AN\d{12,24}$/.test(id) || typeof row.title !== "string" ||
        (Array.isArray(row.codes) && row.codes.length && !row.codes.some((item) => item?.stock_code === code))) continue;
    const title = plainText(row.title.slice(0, 1000));
    const time = typeof row.notice_date === "string" ? row.notice_date.slice(0, 10) : "";
    try { validDate(time); } catch { continue; }
    if (title && !byCode.has(id)) {
      byCode.set(id, { title, time, url: `https://data.eastmoney.com/notices/detail/${code}/${id}.html`, media: "东方财富" });
    }
  }
  return [...byCode.values()].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 6);
}

export function selectAnnouncementRows(payload) {
  const list = payload?.data?.list;
  if (!Array.isArray(list)) return null;
  return list.slice(0, 24).map((row) => ({
    art_code: typeof row?.art_code === "string" ? row.art_code.slice(0, 32) : "",
    title: typeof row?.title === "string" ? row.title.slice(0, 1000) : "",
    notice_date: typeof row?.notice_date === "string" ? row.notice_date.slice(0, 24) : "",
    codes: Array.isArray(row?.codes) ? row.codes.slice(0, 20).map((item) => ({
      stock_code: typeof item?.stock_code === "string" ? item.stock_code.slice(0, 6) : "",
    })) : [],
  }));
}

export function validPublishedAnnouncements(rows) {
  return Array.isArray(rows) && rows.length <= 6 && rows.every((item) => {
    if (!item || typeof item.title !== "string" || !item.title || item.title.length > 1000 ||
        typeof item.media !== "string" || typeof item.url !== "string") return false;
    try {
      validDate(item.time);
      const link = new URL(item.url);
      return !link.username && !link.password && ["https://data.eastmoney.com", "https://static.cninfo.com.cn"].includes(link.origin);
    } catch { return false; }
  });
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

