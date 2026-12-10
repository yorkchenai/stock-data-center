import { shanghaiDate } from "../timeframes.mjs";
import { validDate } from "../engine.mjs";
import { eastmoneyURL } from "../providers.mjs";

const eastmoneyIndexHosts = ["https://push2his.eastmoney.com", "https://push2.eastmoney.com"];
const eastmoneyQuoteHosts = [...eastmoneyIndexHosts,"https://push2delay.eastmoney.com"];
const indexID = /^(?:[012]|90)\.[A-Z0-9]{4,12}$/;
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

export async function fetchEastmoneyIndexHistory(id,start,end,read=fetch) {
  if (!indexID.test(id)) throw new Error("指数代码无效");
  const [market,code]=id.split(".");
  const request=new URL(eastmoneyURL({market:market==="1"?"sh":"sz",code,kind:"index"},start,end));
  request.searchParams.set("secid",id);
  request.searchParams.set("lmt","40");
  return Promise.any(eastmoneyIndexHosts.map(async (host)=>{
    const response=await read(new URL(request.pathname+request.search,host),{
      credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(7000),
    });
    if (!response.ok) throw new Error("指数日线暂不可用");
    const {data}=await response.json();
    if (data?.code!==code || data.market!==Number(market) || !Array.isArray(data.klines) || data.klines.length>40)
      throw new Error("指数日线身份无效");
    const rows=data.klines.map((line)=>{
      const [rawDate,,rawClose]=line.split(",");
      const date=validDate(rawDate),close=Number(rawClose);
      if (date<start || date>end || !Number.isFinite(close) || close<=0) throw new Error("指数日线数据无效");
      return {date,close};
    }).sort((a,b)=>a.date.localeCompare(b.date));
    if (rows.length<2 || rows.some((row,i)=>i && row.date===rows[i-1].date)) throw new Error("指数日线不足或重复");
    return {rows,source:"东方财富"};
  }));
}

function quote(row,requested,now) {
  const {id,close,previousClose,asOf}=row??{};
  if (!requested.has(id) || !Number.isFinite(close) || close<=0 || !Number.isFinite(previousClose) ||
      previousClose<=0 || !Number.isFinite(asOf) || asOf<=0 || asOf>now+120_000) return [];
  return [[id,{close,previousClose,asOf,date:shanghaiDate(asOf),time:timeFormat.format(asOf)}]];
}

export function readIndexSnapshot(data, now = Date.now()) {
  if (data?.version!==1 || !Array.isArray(data.quotes)) return new Map();
  const ids=new Set(data.quotes.flatMap((row)=>indexID.test(row?.id) ? [row.id] : []));
  const entries=data.quotes.flatMap((row)=>row?.asOf>=now-14*86_400_000 ? quote(row,ids,now) : []);
  return new Map(entries.map(([id,value])=>[id,{...value,snapshot:true}]));
}

export function readIndexHistorySnapshot(data,now=Date.now()) {
  const output=new Map();
  if (data?.version!==1 || !Array.isArray(data.histories)) return output;
  const today=shanghaiDate(now), oldest=shanghaiDate(now-14*86_400_000);
  for (const {id,source,rows} of data.histories.filter(Boolean)) {
    if (!indexID.test(id) || !["东方财富","中证指数"].includes(source) || !Array.isArray(rows) ||
        rows.length<2 || rows.length>16 || rows.at(-1)?.date<oldest) continue;
    try {
      if (rows.every((row,i)=>validDate(row.date)<=today && Number.isFinite(row.close) && row.close>0 &&
          (!i || row.date>rows[i-1].date)) && rows.at(-1).date>=(output.get(id)?.rows.at(-1).date??""))
        output.set(id,{rows:rows.map(({date,close})=>({date,close})),source});
    } catch {}
  }
  return output;
}

export async function fetchMarketQuotes(ids, now = Date.now(), read = fetch, relayOrigin, dataDate = shanghaiDate(now)) {
  if (!ids.length) return new Map();
  const batches = [];
  for (let start=0; start<ids.length; start+=50) batches.push(ids.slice(start,start+50));
  const results = await Promise.allSettled(batches.map(async (batch) => {
    const requested=new Set(batch);
    const relayed=relayOrigin ? await relayData(relayOrigin,{ids:batch.join(",")},read).catch(()=>null) : null;
    const results=new Map(Array.isArray(relayed?.quotes)?relayed.quotes.flatMap((row)=>quote(row,requested,now)):[]);
    for (const host of eastmoneyQuoteHosts) {
      const remaining=batch.filter((id)=>(results.get(id)?.date??"")<dataDate);
      if (!remaining.length) break;
      const url = new URL("/api/qt/ulist.np/get",host);
      url.search = new URLSearchParams({
        secids:remaining.join(","), fields:"f2,f12,f13,f18,f124", fltt:"2", np:"1",
      });
      const response = await read(url,{credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(4_000)})
        .then((res)=>res.ok?res.json():null).catch(()=>null);
      const rows=response?.data?.diff, missing=new Set(remaining);
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!row) continue;
        for (const [id,value] of quote({id:`${row.f13}.${row.f12}`,
          close:Number(row.f2),previousClose:Number(row.f18),asOf:Number(row.f124)*1000},missing,now)) {
          if (value.asOf>(results.get(id)?.asOf??0)) results.set(id,value);
        }
      }
    }
    return [...results];
  }));
  return new Map(results.flatMap((result) => result.status==="fulfilled" ? result.value : []));
}
