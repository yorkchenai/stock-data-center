import { resolveSymbol } from "./engine.mjs";
import { initWatchlistTransfer, stockWatchlistKey as storageKey, stockWatchlistId as instrumentKey, stockWatchlistRows } from "./watchlist-transfer.mjs?v=1";

const priceFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const changeFormat = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2, minimumFractionDigits: 2, signDisplay: "exceptZero" });

function readList() {
  try {
    return stockWatchlistRows(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
  } catch {
    return [];
  }
}

export function initStockWatchlist({ open }) {
  const analysisTab = document.getElementById("show-stock-analysis");
  const watchlistTab = document.getElementById("show-stock-watchlist");
  const analysis = document.getElementById("stock-analysis");
  const watchlist = document.getElementById("stock-watchlist");
  const count = document.getElementById("stock-watchlist-count");
  const empty = document.getElementById("stock-watchlist-empty");
  const items = document.getElementById("stock-watchlist-items");
  const form = document.getElementById("stock-watchlist-form");
  const symbol = document.getElementById("stock-watchlist-symbol");
  const status = document.getElementById("stock-watchlist-status");
  const currentButton = document.getElementById("favorite-current-stock");
  const currentStatus = document.getElementById("favorite-current-status");
  let list = readList();
  let current;

  function showWatchlist(visible) {
    analysisTab.setAttribute("aria-pressed", String(!visible));
    watchlistTab.setAttribute("aria-pressed", String(visible));
    analysis.hidden = visible;
    watchlist.hidden = !visible;
  }

  function contains(entry) {
    return list.some((item) => instrumentKey(item) === instrumentKey(entry));
  }

  function save(nextList) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextList));
    } catch {
      return false;
    }
    list = nextList;
    render();
    return true;
  }

  function remove(entry) {
    return save(list.filter((item) => instrumentKey(item) !== instrumentKey(entry)));
  }

  function render() {
    count.textContent = list.length ? String(list.length) : "";
    empty.hidden = list.length > 0;
    const isFavorite = current ? contains(current) : false;
    currentButton.disabled = !current;
    currentButton.setAttribute("aria-pressed", String(isFavorite));
    currentButton.textContent = isFavorite ? "已加入自选股" : "加入自选股";
    items.replaceChildren(...list.map((entry) => {
      const item = document.createElement("li");
      const identity = document.createElement("div");
      const name = document.createElement("button");
      const metadata = document.createElement("span");
      const quote = document.createElement("div");
      const price = document.createElement("strong");
      const date = document.createElement("span");
      const removeButton = document.createElement("button");
      const code = entry.market + entry.code;
      const title = entry.name || code;
      name.type = "button";
      name.className = "stock-watchlist-name";
      name.textContent = title;
      name.addEventListener("click", () => {
        status.textContent = open(entry) || "";
        if (status.textContent) return;
        showWatchlist(false);
        analysisTab.focus();
      });
      metadata.textContent = `${entry.name ? code + " · " : ""}${entry.kind === "index" ? "指数" : "A股"}`;
      identity.append(name, metadata);
      quote.className = "stock-watchlist-quote";
      price.textContent = Number.isFinite(entry.close) ? priceFormat.format(entry.close) : "—";
      if (Number.isFinite(entry.change)) {
        const change = document.createElement("span");
        change.textContent = changeFormat.format(entry.change);
        change.className = entry.change > 0 ? "stock-rise" : entry.change < 0 ? "stock-fall" : "";
        quote.append(price, change);
      } else {
        quote.append(price);
      }
      date.textContent = entry.date || "待载入行情";
      quote.append(date);
      removeButton.type = "button";
      removeButton.className = "stock-watchlist-button";
      removeButton.textContent = "移除";
      removeButton.setAttribute("aria-label", `移除 ${title}`);
      removeButton.addEventListener("click", () => {
        const removed = remove(entry);
        status.textContent = removed ? `已移除 ${title}。` : "浏览器未能保存清单。";
        if (removed) symbol.focus();
      });
      item.append(identity, quote, removeButton);
      return item;
    }));
  }

  analysisTab.addEventListener("click", () => showWatchlist(false));
  watchlistTab.addEventListener("click", () => showWatchlist(true));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const entry = resolveSymbol(symbol.value);
      if (contains(entry)) {
        status.textContent = "该标的已在自选股中。";
        return;
      }
      if (!save([...list, current && instrumentKey(current) === instrumentKey(entry) ? current : entry])) {
        status.textContent = "浏览器未能保存清单。";
        return;
      }
      symbol.value = "";
      status.textContent = "已添加到自选股。";
    } catch (error) {
      status.textContent = error.message;
    }
  });
  currentButton.addEventListener("click", () => {
    if (!current) return;
    const exists = contains(current);
    const saved = exists ? remove(current) : save([...list, current]);
    currentStatus.textContent = saved ? (exists ? "已移除自选。" : "已添加自选。") : "浏览器未能保存清单。";
  });
  function reloadWatchlist() {
    list = readList();
    render();
  }
  initWatchlistTransfer(reloadWatchlist);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) reloadWatchlist();
  });
  window.addEventListener("pageshow",(event)=>{
    if (event.persisted) reloadWatchlist();
  });
  render();

  return {
    updateQuote(dataset, name) {
      currentStatus.textContent = "";
      const last = dataset.rows.at(-1);
      const previous = dataset.rows.at(-2);
      current = { ...dataset.instrument, name: name === "名称暂不可用" ? "" : name,
        close: last.close, date: last.date, change: previous?.close > 0 ? last.close / previous.close - 1 : null };
      const entry = list.find((item) => instrumentKey(item) === instrumentKey(current));
      if (entry && (!entry.date || entry.date <= current.date) && save(list.map((item) => item === entry ? current : item))) return;
      render();
    },
  };
}
