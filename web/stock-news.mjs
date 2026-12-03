import { validDate } from "./engine.mjs";

const newsSource = "https://search-api-web.eastmoney.com/search/jsonp";
const companySource = "https://push2.eastmoney.com/api/qt/stock/get";
const pageSize = 12;

// Fall back to an opaque frame on endpoints that do not allow browser fetch.
function loadIsolatedJSONP(url, callback, select, signal) {
  signal.throwIfAborted();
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
      signal: AbortSignal.any([signal, AbortSignal.timeout(2_500)]),
    });
    if (!response.ok) throw new Error(`东方财富 HTTP ${response.status}`);
    const text = (await response.text()).trim();
    const prefix = `${callback}(`;
    const json = text.startsWith(prefix) ? text.slice(prefix.length, text.lastIndexOf(")")) : text;
    const result = select(JSON.parse(json));
    if (result != null) return result;
  } catch {
    signal.throwIfAborted();
  }
  return loadIsolatedJSONP(url, callback, select, signal);
}

function selectArticles(payload) {
  const group = payload?.result?.cmsArticleWebOld;
  const articles = Array.isArray(group) ? group : group?.list;
  if (!Array.isArray(articles)) return null;
  return articles.slice(0, 24).map((row) => Object.fromEntries(
    ["title", "date", "url", "mediaName"].map((key) => [key,
      typeof row?.[key] === "string" ? row[key].slice(0, 1000) : "",
    ]),
  ));
}

function selectCompany(payload) {
  const { f57, f127 } = payload?.data ?? {};
  return [f57, f127].map((value) => typeof value === "string" ? value.slice(0, 64) : "");
}

function deadline(signal) {
  return AbortSignal.any([signal, AbortSignal.timeout(7_000)]);
}

async function getIndustry(instrument, signal) {
  const url = new URL(companySource);
  const market = instrument.market === "sh" ? "1" : "0";
  url.search = new URLSearchParams({ secid: `${market}.${instrument.code}`, fields: "f57,f127" });
  const [code, industry] = await loadVendorData(url, selectCompany, deadline(signal));
  return code === instrument.code && /\p{Script=Han}/u.test(industry) ? industry.trim() : "";
}

function plainText(value) {
  return value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

async function getNews(keyword, signal) {
  const url = new URL(newsSource);
  const param = {
    uid: "", keyword, type: ["cmsArticleWebOld"], client: "web", clientType: "web", clientVersion: "curr",
    param: { cmsArticleWebOld: { searchScope: "default", sort: "time", pageIndex: 1, pageSize, preTag: "", postTag: "" } },
  };
  url.searchParams.set("param", JSON.stringify(param));
  const rows = await loadVendorData(url, selectArticles, deadline(signal));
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

export function initStockNews(section, shortcut) {
  const primary = section.querySelector("#instrument-news");
  const industry = section.querySelector("#industry-news");
  const refresh = section.querySelector("button");
  let current, request;

  async function loadPanel(panel, title, keyword, signal) {
    panel.querySelector("h3").textContent = title;
    const more = panel.querySelector("header a");
    more.hidden = !keyword;
    if (keyword) more.href = searchURL(keyword);
    renderArticles(panel, []);
    const status = panel.querySelector("[role=status]");
    status.textContent = keyword ? "正在获取资讯…" : "暂未识别标的名称。";
    if (!keyword) return;
    try {
      const articles = await getNews(keyword, signal);
      if (signal.aborted) return;
      renderArticles(panel, articles);
      status.textContent = articles.length ? "" : "暂无相关资讯。";
    } catch {
      if (!signal.aborted) status.textContent = "资讯暂时无法加载，可用东方财富搜索查看。";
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
    industry.hidden = !stock;
    const industryStatus = industry.querySelector("[role=status]");
    const individual = loadPanel(primary, `${stock ? "个股资讯" : "指数资讯"} · ${name}`, keyword, signal);
    const byIndustry = stock ? (async () => {
      industry.querySelector("h3").textContent = "行业资讯";
      industry.querySelector("header a").hidden = true;
      renderArticles(industry, []);
      industryStatus.textContent = "正在识别所属行业…";
      const sector = await getIndustry(instrument, signal).catch(() => "");
      if (signal.aborted) return;
      if (sector) await loadPanel(industry, `行业资讯 · ${sector}`, sector, signal);
      else industryStatus.textContent = "暂未查到所属行业。";
    })() : null;
    await Promise.all([individual, byIndustry]);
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
