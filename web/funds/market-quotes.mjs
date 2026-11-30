import { shanghaiDate } from "../timeframes.mjs";

const endpoint = "https://push2his.eastmoney.com/api/qt/ulist.np/get";
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone:"Asia/Shanghai", hour:"2-digit", minute:"2-digit", hourCycle:"h23",
});

async function relayData(origin,query,read) {
  const url=new URL("/api/index-market",origin);
  url.search=new URLSearchParams(query);
  const response=await read(url,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(10_000)});
  if (!response.ok) throw new Error("指数行情服务暂不可用");
  return response.json();
}

export async function fetchRelayIndexHistory(origin,id,read=fetch) {
  const data=await relayData(origin,{id},read);
  if (data?.id!==id || !Array.isArray(data.rows) || data.rows.length>25 ||
      !data.rows.every((row,i)=>/^\d{4}-\d{2}-\d{2}$/.test(row?.date) && row.close>0 &&
        Number.isFinite(row.close) && (!i || row.date>data.rows[i-1].date))) throw new Error("指数日线缺失");
  const minute=data.intraday;
  const intraday=minute && /^\d{4}-\d{2}-\d{2}$/.test(minute.date) && /^\d{2}:\d{2}$/.test(minute.time) &&
    Number.isFinite(minute.close) && minute.close>0 && Number.isFinite(minute.previousClose) && minute.previousClose>0 &&
    Array.isArray(minute.trend) && minute.trend.length<=300 &&
    minute.trend.every((row)=>Number.isFinite(row?.close) && row.close>0) ? minute : null;
  if (!data.rows.length && !intraday) throw new Error("指数走势缺失");
  return {rows:data.rows,intraday,source:"东方财富"};
}

function quote(row,requested,now) {
  const {id,close,previousClose,asOf}=row??{};
  if (!requested.has(id) || !Number.isFinite(close) || close<=0 || !Number.isFinite(previousClose) ||
      previousClose<=0 || !Number.isFinite(asOf) || asOf<=0 || asOf>now+120_000) return [];
  return [[id,{close,previousClose,asOf,date:shanghaiDate(asOf),time:timeFormat.format(asOf)}]];
}

export async function fetchMarketQuotes(ids, now = Date.now(), read = fetch, relayOrigin) {
  if (!ids.length) return new Map();
  const batches = [];
  for (let start=0; start<ids.length; start+=50) batches.push(ids.slice(start,start+50));
  const results = await Promise.allSettled(batches.map(async (batch) => {
    const requested=new Set(batch);
    const relayed=relayOrigin ? await relayData(relayOrigin,{ids:batch.join(",")},read).catch(()=>null) : null;
    const results=new Map(Array.isArray(relayed?.quotes)?relayed.quotes.flatMap((row)=>quote(row,requested,now)):[]);
    const remaining=batch.filter((id)=>!results.has(id));
    if (!remaining.length) return [...results];
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      secids:remaining.join(","), fields:"f2,f12,f13,f18,f124", fltt:"2", np:"1",
    });
    const response = await read(url,{credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(8_000)})
      .then((res)=>res.ok?res.json():null).catch(()=>null);
    const rows=response?.data?.diff, missing=new Set(remaining);
    const direct=Array.isArray(rows) ? rows.flatMap((row)=>row ? quote({id:`${row.f13}.${row.f12}`,
      close:Number(row.f2),previousClose:Number(row.f18),asOf:Number(row.f124)*1000},missing,now) : []) : [];
    return [...results,...direct];
  }));
  return new Map(results.flatMap((result) => result.status==="fulfilled" ? result.value : []));
}
