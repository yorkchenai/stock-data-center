import { announcementsURL, companyAnnouncements, companyIndustry, companyURL, newsURL, normalizeArticles, parseVendorPayload, selectAnnouncementRows, selectArticles, selectCompany, validPublishedAnnouncements } from "./stock-news-source.mjs?v=announcements-2";

// Fall back to an opaque frame on endpoints that do not allow browser fetch.
function loadIsolatedJSONP(url, callback, select, signal) {
  if (signal.aborted) throw signal.reason;
  const nonce = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    frame.credentialless = true;
    frame.referrerPolicy = "no-referrer";
    frame.hidden = true;

    function finish(error, data) {
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", cancel);
      frame.remove();
      if (error) reject(error);
      else resolve(data);
    }
    function cancel() { finish(signal.reason); }
    function receive(event) {
      if (event.source !== frame.contentWindow || event.origin !== "null" || event.data?.nonce !== nonce) return;
      const data = event.data.data;
      finish(data == null ? new Error("东方财富暂未返回数据") : null, data);
    }
    signal.addEventListener("abort", cancel, { once: true });
    window.addEventListener("message", receive);
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}' ${url.origin}${url.pathname}">
      <script nonce="${nonce}">
        const send = (data) => parent.postMessage({nonce:${JSON.stringify(nonce)},data},"*");
        let called = false;
        window.${callback} = (payload) => {
          if (called) return;
          called = true;
          try { send((${select.toString()})(payload)); } catch { send(null); }
        };
        const script = document.createElement("script");
        script.src = ${JSON.stringify(url.href)};
        script.onload = () => { if (!called) send(null); };
        script.onerror = () => send(null);
        document.head.append(script);
      <\/script>`;
    document.body.append(frame);
  });
}

async function loadVendorData(url, select, signal) {
  const callback = `jQuery3510${Date.now()}_0`;
  url.searchParams.set("cb", callback);
  try {
    const response = await fetch(url, {
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      signal: deadline(signal, 2_500),
    });
    if (!response.ok) throw new Error(`东方财富 HTTP ${response.status}`);
    const result = select(parseVendorPayload(await response.text(), callback));
    if (result != null) return result;
  } catch {
    if (signal.aborted) throw signal.reason;
  }
  return loadIsolatedJSONP(url, callback, select, signal);
}

async function loadRelay(origin, query, signal) {
  if (!origin) return null;
  const url = new URL("/api/stock-news", origin);
  url.search = new URLSearchParams(query);
  try {
    const response = await fetch(url, { credentials: "omit", cache: "no-store",
      signal: deadline(signal, 5_500) });
    return response.ok ? await response.json() : null;
  } catch {
    if (signal.aborted) throw signal.reason;
    return null;
  }
}

function deadline(signal, ms = 7_000) {
  if (typeof AbortSignal.any === "function" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  }
  const controller = new AbortController();
  if (signal.aborted) controller.abort(signal.reason);
  else {
    const cancel = () => controller.abort(signal.reason);
    const timeout = setTimeout(() => controller.abort(new Error("资讯请求超时")), ms);
    signal.addEventListener("abort", cancel, { once: true });
    controller.signal.addEventListener("abort", () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
    }, { once: true });
  }
  return controller.signal;
}

async function getIndustry(origin, instrument, signal) {
  const symbol = instrument.market + instrument.code;
  const relayed = await loadRelay(origin, { symbol }, signal);
  if (relayed?.symbol === symbol && typeof relayed.industry === "string") return relayed.industry;
  const company = await loadVendorData(companyURL(instrument), selectCompany, deadline(signal));
  return companyIndustry(instrument.code, company);
}

async function getNews(origin, keyword, signal) {
  const relayed = await loadRelay(origin, { keyword }, signal);
  const rows = relayed?.keyword === keyword && Array.isArray(relayed.rows) ? relayed.rows
    : await loadVendorData(newsURL(keyword), selectArticles, deadline(signal));
  return normalizeArticles(rows);
}

async function getAnnouncements(origin, instrument, signal) {
  const symbol = instrument.market + instrument.code;
  const relayed = await loadRelay(origin, { announcements: symbol }, signal);
  if (relayed?.symbol === symbol && validPublishedAnnouncements(relayed.rows)) return { articles: relayed.rows };
  try {
    const url = announcementsURL(instrument.code);
    url.searchParams.set("rt", "jsonp");
    const rows = await loadVendorData(url, selectAnnouncementRows, deadline(signal, 5_000));
    return { articles: companyAnnouncements({ data: { list: rows } }, instrument.code) };
  } catch (error) {
    if (signal.aborted) throw error;
    const response = await fetch(new URL("./stock-announcements-snapshot.json", import.meta.url), {
      cache: "no-cache", signal: deadline(signal, 3_000),
    });
    if (!response.ok) throw error;
    const snapshot = await response.json();
    const entry = snapshot.entries?.[symbol];
    const articles = entry?.rows;
    const syncedAt = Date.parse(entry?.syncedAt), now = Date.now();
    if (snapshot.version !== 1 || !Number.isFinite(syncedAt) || syncedAt > now + 120_000 || syncedAt < now - 5 * 86_400_000 ||
        !validPublishedAnnouncements(articles) || !articles.length) throw error;
    const date = new Date(syncedAt + 8 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
    return { articles, synced: date };
  }
}

function searchURL(keyword) {
  const url = new URL("https://so.eastmoney.com/News/s");
  url.searchParams.set("KeyWord", keyword);
  return url.href;
}

function renderArticles(panel, articles) {
  const list = panel.querySelector("ul");
  list.replaceChildren(...articles.map(({ title, time, url, media }) => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.textContent = title;
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const meta = document.createElement("small");
    meta.textContent = `${media} · ${time}`;
    item.append(link, meta);
    return item;
  }));
}

export function initStockNews(section, shortcut, relayOrigin) {
  const primary = section.querySelector("#instrument-news");
  const announcements = section.querySelector("#company-announcements");
  const industry = section.querySelector("#industry-news");
  const refresh = section.querySelector("button");
  let current, request;

  async function loadPanel(panel, title, keyword, signal, alternate) {
    panel.querySelector("h3").textContent = title;
    const more = panel.querySelector("header a");
    more.hidden = !keyword;
    if (keyword) more.href = searchURL(keyword);
    renderArticles(panel, []);
    const status = panel.querySelector("[role=status]");
    status.textContent = keyword ? "正在获取资讯…" : "暂未识别标的名称。";
    if (!keyword) return;
    try {
      let articles = await getNews(relayOrigin, keyword, signal).catch((error) => {
        if (!alternate || signal.aborted) throw error;
        return [];
      });
      if (!articles.length && alternate && !signal.aborted) articles = await getNews(relayOrigin, alternate, signal);
      if (signal.aborted) return;
      renderArticles(panel, articles);
      status.textContent = articles.length ? "" : "暂无相关资讯。";
    } catch {
      if (!signal.aborted) status.textContent = "资讯暂时无法加载，可用东方财富搜索查看。";
    }
  }

  async function loadAnnouncements(instrument, signal) {
    announcements.querySelector("header a").href = `https://data.eastmoney.com/notices/stock/${instrument.code}.html`;
    renderArticles(announcements, []);
    const status = announcements.querySelector("[role=status]");
    status.textContent = "正在获取公告…";
    try {
      const { articles, synced } = await getAnnouncements(relayOrigin, instrument, signal);
      if (signal.aborted) return;
      renderArticles(announcements, articles);
      status.textContent = synced ? `公告快照 · 北京时间 ${synced}` : articles.length ? "" : "暂无公司公告。";
    } catch {
      if (!signal.aborted) status.textContent = "公告暂时无法加载，可打开全部公告查看。";
    }
  }

  async function load() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const { instrument, name } = current;
    const stock = instrument.kind === "stock";
    const keyword = name === "名称暂不可用" ? (stock ? instrument.code : "") : name;
    refresh.disabled = true;
    announcements.hidden = industry.hidden = !stock;
    const industryStatus = industry.querySelector("[role=status]");
    const individual = loadPanel(primary, `${stock ? "个股资讯" : "指数资讯"} · ${name}`, keyword, signal, stock && keyword !== instrument.code ? instrument.code : null);
    const byIndustry = stock ? (async () => {
      industry.querySelector("h3").textContent = "行业资讯";
      industry.querySelector("header a").hidden = true;
      renderArticles(industry, []);
      industryStatus.textContent = "正在识别所属行业…";
      const sector = await getIndustry(relayOrigin, instrument, signal).catch(() => "");
      if (signal.aborted) return;
      if (sector) await loadPanel(industry, `行业资讯 · ${sector}`, sector, signal);
      else industryStatus.textContent = "暂未查到所属行业。";
    })() : null;
    await Promise.all([individual, stock ? loadAnnouncements(instrument, signal) : null, byIndustry]);
    if (!signal.aborted) refresh.disabled = false;
  }

  refresh.addEventListener("click", () => { if (current) void load(); });
  return (instrument, name) => {
    const key = `${instrument.kind}:${instrument.market}${instrument.code}:${name}`;
    if (current?.key === key) return;
    current = { key, instrument, name };
    section.hidden = shortcut.hidden = false;
    void load();
  };
}
