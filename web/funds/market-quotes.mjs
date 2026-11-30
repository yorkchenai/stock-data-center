import { shanghaiDate } from "../timeframes.mjs";

const endpoint = "https://push2his.eastmoney.com/api/qt/ulist.np/get";
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone:"Asia/Shanghai", hour:"2-digit", minute:"2-digit", hourCycle:"h23",
});

export async function fetchMarketQuotes(ids, now = Date.now(), read = fetch) {
  if (!ids.length) return new Map();
  const batches = [];
  for (let start=0; start<ids.length; start+=50) batches.push(ids.slice(start,start+50));
  const results = await Promise.allSettled(batches.map(async (batch) => {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      secids:batch.join(","), fields:"f2,f12,f13,f18,f124", fltt:"2", np:"1",
    });
    const response = await read(url,{credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(8_000)});
    if (!response.ok) throw new Error("指数报价暂不可用");
    const {data} = await response.json();
    if (!Array.isArray(data?.diff)) throw new Error("指数报价缺失");
    const requested = new Set(batch);
    return data.diff.flatMap((row) => {
      const id = `${row.f13}.${row.f12}`;
      const close = Number(row.f2), previousClose = Number(row.f18), asOf = Number(row.f124)*1000;
      if (!requested.has(id) || !Number.isFinite(close) || close<=0 || !Number.isFinite(previousClose) ||
          previousClose<=0 || !Number.isFinite(asOf) || asOf<=0 || asOf>now+120_000) return [];
      return [[id,{close,previousClose,asOf,date:shanghaiDate(asOf),time:timeFormat.format(asOf)}]];
    });
  }));
  return new Map(results.flatMap((result) => result.status==="fulfilled" ? result.value : []));
}
