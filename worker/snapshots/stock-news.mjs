import { resolveSymbol } from "../../web/engine.mjs";
import { announcementsURL, companyAnnouncements, companyIndustry, companyURL, newsURL, parseVendorPayload, selectArticles, selectCompany } from "../../web/stock-news-source.mjs";

const keywordPattern = /^[\p{Script=Han}a-z0-9 .·＆&＋+（）()、，-]{1,48}$/iu;

async function readPayload(url, read, referer, jsonp = true) {
  const callback = `jQuery3510${Date.now()}_0`;
  if (jsonp) url.searchParams.set("cb", callback);
  const response = await read(url, { redirect: "manual", signal: AbortSignal.timeout(4_500),
    headers: { Accept: "application/json, text/javascript, */*", Referer: referer } });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`News source HTTP ${response.status}`);
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let body = "", bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 256_000) throw new Error("News source response exceeds the limit");
      body += decoder.decode(value, { stream: true });
    }
    const text = body + decoder.decode();
    return jsonp ? parseVendorPayload(text, callback) : JSON.parse(text);
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function industryFor(instrument, read) {
  const symbol = `${instrument.code}.${instrument.market.toUpperCase()}`;
  const profile = new URL("https://datacenter.eastmoney.com/securities/api/data/v1/get");
  profile.search = new URLSearchParams({ reportName: "RPT_F10_BASIC_ORGINFO", columns: "SECUCODE,EM2016,INDUSTRYCSRC1",
    filter: `(SECUCODE="${symbol}")`, pageNumber: "1", pageSize: "1", source: "HSF10", client: "PC" });

  async function classifiedByQuote() {
    const data = await readPayload(companyURL(instrument), read, "https://quote.eastmoney.com/");
    const industry = companyIndustry(instrument.code, selectCompany(data));
    if (!industry) throw new Error("Quote industry unavailable");
    return industry;
  }
  async function classifiedByProfile(url) {
    const data = await readPayload(url, read, "https://emweb.eastmoney.com/", false);
    const rows = data?.result?.data;
    const entry = Array.isArray(rows) ? rows.find((row) => row?.SECUCODE === symbol) : null;
    const industry = [entry?.EM2016, entry?.INDUSTRYCSRC1].find((value) =>
      typeof value === "string" && value.length <= 48 && /\p{Script=Han}/u.test(value));
    if (!industry) throw new Error("F10 industry unavailable");
    return industry.trim();
  }
  return Promise.any([classifiedByProfile(profile), classifiedByQuote()]);
}

export async function fetchPublicStockNews(request, allowedOrigin, ctx, { read = fetch } = {}) {
  const origin = request.headers.get("Origin");
  const headers = { Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  const send = (data, status = 200) => Response.json(data, { status, headers });
  if (!allowedOrigin || (origin !== null && origin !== allowedOrigin)) return send({ status: "access_denied" }, 403);
  if (origin) headers["Access-Control-Allow-Origin"] = allowedOrigin;
  if (request.method !== "GET") return send({ status: "method_not_allowed" }, 405);

  const url = new URL(request.url), query = url.searchParams;
  const announcements = query.has("announcements");
  const keyword = query.get("keyword")?.trim(), symbol = query.get(announcements ? "announcements" : "symbol");
  let instrument;
  if (query.size !== 1 || url.search.length > 550) return send({ status: "invalid_arguments" }, 400);
  if (symbol) {
    try { instrument = resolveSymbol(symbol, "stock"); }
    catch { return send({ status: "invalid_arguments" }, 400); }
    if (symbol !== instrument.market + instrument.code) return send({ status: "invalid_arguments" }, 400);
  } else if (!keyword || !keywordPattern.test(keyword)) return send({ status: "invalid_arguments" }, 400);

  url.search = new URLSearchParams(announcements ? { announcements: symbol } : symbol ? { symbol } : { keyword });
  const cache = globalThis.caches?.default, key = new Request(url);
  const cached = await cache?.match(key).catch(() => null);
  if (cached) return new Response(cached.body, { headers: { ...headers, "Content-Type": "application/json" } });

  let data;
  try {
    if (announcements) {
      const payload = await readPayload(announcementsURL(instrument.code), read, "https://data.eastmoney.com/", false);
      data = { symbol, rows: companyAnnouncements(payload, instrument.code) };
    } else if (instrument) {
      data = { symbol, industry: await industryFor(instrument, read) };
    } else {
      const provider = await readPayload(newsURL(keyword), read, "https://so.eastmoney.com/");
      const rows = selectArticles(provider);
      if (rows) data = { keyword, rows };
    }
  } catch {
    return send({ status: "upstream_unavailable" }, 502);
  }
  if (!data) return send({ status: "upstream_unavailable" }, 502);
  if (ctx?.waitUntil && cache) {
    const entry = Response.json(data, { headers: { "Cache-Control": `public, max-age=${announcements ? 120 : symbol ? 3600 : 60}` } });
    ctx.waitUntil(cache.put(key, entry).catch(() => {}));
  }
  return send(data);
}
