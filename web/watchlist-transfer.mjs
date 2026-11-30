import { FUND_CATEGORIES, FUND_CODE } from "./funds/data.mjs";
import { defaultMarketIndexes, marketIndexStorageKey, marketIndexesChanged,
  readStoredMarketIndexes, validMarketIndex } from "./funds/market-index-selection.mjs";

export const stockWatchlistKey = "stock-data-center.stock-watchlist.v1";
export const fundWatchlistKey = "stock-data-center.off-market-funds.v1";
export const stockWatchlistId = ({market,code,kind}) => `${market}${code}:${kind}`;
const kind = "stock_data_center_watchlists";

const validStock = (row) => row && ["sh","sz"].includes(row.market) &&
  typeof row.code==="string" && /^\d{6}$/.test(row.code) && ["stock","index"].includes(row.kind);
const validFund = (row) => typeof row?.code==="string" && FUND_CODE.test(row.code);
const text = (value) => typeof value==="string" ? value.trim().slice(0,160) : "";

export function stockWatchlistRows(raw) {
  return Array.isArray(raw) ? raw.filter(validStock) : [];
}

export function fundWatchlistRows(raw) {
  const saved = Array.isArray(raw?.list) ? raw.list : [];
  const byCode = new Map(saved.filter(validFund).map((row)=>[row.code,row]));
  if (Array.isArray(raw?.cachedCloudList)) {
    for (const row of raw.cachedCloudList) {
      if (validFund(row) && typeof row.favorite==="boolean" && !byCode.has(row.code)) {
        byCode.set(row.code,{code:row.code,favorite:row.favorite,category:"unknown"});
      }
    }
  }
  return [...byCode.values()];
}

function stockRecord(row) {
  const {market,code,kind,name,date,close,change} = row;
  const base = {market,code,kind,name:text(name)};
  return typeof date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(close) && close>0
    ? {...base,date,close,change:Number.isFinite(change) ? change : null} : base;
}

function fundRecord({code,name,category,favorite}) {
  return {code,name:text(name) || null,category:Object.hasOwn(FUND_CATEGORIES,category) ? category : "unknown",favorite:favorite===true};
}

function localWatchlists(storage) {
  const stockRaw = storage.getItem(stockWatchlistKey);
  const fundRaw = storage.getItem(fundWatchlistKey);
  return {stockRaw,fundRaw,stocks:stockWatchlistRows(JSON.parse(stockRaw ?? "[]")),funds:JSON.parse(fundRaw ?? "{}")};
}

export function exportWatchlists(storage) {
  const {stocks,funds} = localWatchlists(storage);
  const indexes = readStoredMarketIndexes(storage.getItem(marketIndexStorageKey)) ?? defaultMarketIndexes();
  return {kind,version:1,stocks:stocks.map(stockRecord),funds:fundWatchlistRows(funds).map(fundRecord),indexes};
}

export function importWatchlists(backup, storage) {
  const importedIndexes = backup?.indexes;
  if (backup?.kind!==kind || backup.version!==1 || !Array.isArray(backup.stocks) || !Array.isArray(backup.funds) ||
      !backup.stocks.every(validStock) || !backup.funds.every((row)=>validFund(row) && typeof row.favorite==="boolean") ||
      (importedIndexes!==undefined && (!Array.isArray(importedIndexes) || !importedIndexes.every(validMarketIndex)))) {
    throw new Error("请选择从行情研究室导出的自选清单。");
  }
  const {stockRaw,fundRaw,stocks,funds} = localWatchlists(storage);
  const stockList = new Map(stocks.map((row)=>[stockWatchlistId(row),row]));
  for (const entry of backup.stocks.map(stockRecord)) {
    const id = stockWatchlistId(entry), old = stockList.get(id);
    if (!old || (entry.date??"")>(old.date??"")) stockList.set(id,{...entry,name:entry.name || old?.name || ""});
    else if (!old.name && entry.name) stockList.set(id,{...old,name:entry.name});
  }
  const fundList = new Map(fundWatchlistRows(funds).map((row)=>[row.code,row]));
  for (const entry of backup.funds.map(fundRecord)) {
    const old = fundList.get(entry.code);
    fundList.set(entry.code,old ? {...old,name:old.name || entry.name,
      category:old.category && old.category!=="unknown" ? old.category : entry.category,
      favorite:old.favorite===true || entry.favorite} : entry);
  }
  const {cachedCloudList,...settings} = funds ?? {};
  const changes = [
    [stockWatchlistKey,stockRaw,JSON.stringify([...stockList.values()])],
    [fundWatchlistKey,fundRaw,JSON.stringify({...settings,list:[...fundList.values()]})],
  ];
  let indexCount = null;
  if (importedIndexes!==undefined) {
    const indexRaw = storage.getItem(marketIndexStorageKey);
    const savedIndexes = readStoredMarketIndexes(indexRaw) ?? [];
    const indexList = new Map(savedIndexes.map((entry)=>[entry.id,entry]));
    for (const {id,name} of importedIndexes) {
      if (!indexList.has(id)) indexList.set(id,{id,name:text(name)});
    }
    changes.push([marketIndexStorageKey,indexRaw,JSON.stringify([...indexList.values()])]);
    indexCount = indexList.size;
  }
  const saved = [];
  try {
    for (const [key,before,after] of changes) {
      if (before===after) continue;
      storage.setItem(key,after);
      saved.push([key,before]);
    }
  } catch (error) {
    for (const [key,before] of saved.reverse()) {
      if (before===null) storage.removeItem(key);
      else storage.setItem(key,before);
    }
    throw error;
  }
  return {stocks:stockList.size,favorites:[...fundList.values()].filter((row)=>row.favorite).length,
    funds:fundList.size,indexes:indexCount};
}

export function initWatchlistTransfer(refresh) {
  const panel = document.querySelector("[data-watchlist-transfer]");
  if (!panel) return;
  const status = panel.querySelector("[role=status]");
  panel.querySelector("button").addEventListener("click", () => {
    try {
      const backup = exportWatchlists(localStorage);
      if (!backup.stocks.length && !backup.funds.length && !backup.indexes.length) {
        status.textContent = "这个窗口还没有清单。请在能看到原自选的网页导出。";
        return;
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:"application/json"}));
      const download = document.createElement("a");
      download.href = url;
      download.download = "行情研究室-自选清单.json";
      panel.append(download);
      download.click();
      download.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30_000);
      status.textContent = `已生成清单文件，包含 ${backup.indexes.length} 个大盘与行业指数。请在目标网页 App 中导入。`;
    } catch {
      status.textContent = "无法读取这个窗口的清单。";
    }
  });
  panel.querySelector("input").addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    if (file.size>2_000_000) {
      status.textContent = "清单文件超出 2 MB。";
      return;
    }
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      status.textContent = "无法读取该文件，请选择导出的自选清单。";
      return;
    }
    let counts;
    try {
      counts = importWatchlists(backup,localStorage);
    } catch (error) {
      status.textContent = error.name==="Error" ? error.message : "当前窗口未能保存导入的清单。";
      return;
    }
    refresh();
    if (counts.indexes!==null) window.dispatchEvent(new Event(marketIndexesChanged));
    const indexes = counts.indexes===null
      ? "这份旧清单只包含自选股和基金。请在能看到行业指数的原网页刷新并重新导出。"
      : `大盘与行业指数共 ${counts.indexes} 个。`;
    status.textContent = `合并完成。现有 ${counts.stocks} 个自选股或指数、${counts.favorites} 只自选基金，共 ${counts.funds} 只基金。${indexes}`;
  });
}
