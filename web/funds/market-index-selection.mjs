export const marketIndexStorageKey = "stock-data-center.market-indexes.v1";
export const marketIndexesChanged = "sdc-market-indexes-changed";
export const visibleIndexCount = 4;

export const commonIndexes = [
  ["1.000001","上证指数"], ["0.399001","深证成指"],
  ["0.399006","创业板指"], ["1.000688","科创50"],
  ["1.000016","上证50"], ["1.000300","沪深300"],
  ["1.000905","中证500"], ["1.000852","中证1000"],
].map(([id,name])=>({id,name}));

export function validMarketIndex(item) {
  return typeof item?.id==="string" && /^(?:[012]|90)\.[A-Z0-9]{4,12}$/.test(item.id) &&
    typeof item.name==="string" && Boolean(item.name.trim());
}

export function readStoredMarketIndexes(raw) {
  try {
    const rows=JSON.parse(raw);
    if (!Array.isArray(rows)) return null;
    const entries=new Map();
    for (const row of rows) {
      const item=typeof row==="string"
        ? commonIndexes.find(({id})=>id===row.replace(/^sh/,"1.").replace(/^sz/,"0.")) : row;
      if (validMarketIndex(item) && !entries.has(item.id)) entries.set(item.id,{id:item.id,name:item.name});
    }
    return [...entries.values()];
  } catch {
    return null;
  }
}

export function defaultMarketIndexes() {
  return commonIndexes.slice(0,visibleIndexCount);
}
