// Only Eastmoney index and sector identities are exposed through this public feed.
const idPattern=/^(?:1\.00\d{4}|0\.(?:39|47|48|97|98)\d{4,6}|2\.[A-Z0-9]{5,8}|90\.BK\d{4})$/;
const hosts=["https://push2his.eastmoney.com","https://push2.eastmoney.com"];
const marketDate=(now)=>new Date(now+8*3_600_000).toISOString().slice(0,10);
const price=(value)=>Number.isFinite(Number(value)) && Number(value)>0 ? Number(value) : null;
const identity=({market,code})=>`${market}.${code}`;
const minuteFields={fields1:"f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13",fields2:"f51,f52,f53,f54,f55,f56,f57,f58"};

async function vendorJSON(host,path,query,read) {
  const url=new URL(path,host);
  url.search=new URLSearchParams(query);
  const response=await read(url,{redirect:"manual",signal:AbortSignal.timeout(4500)});
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{});
    throw new Error("Index market source unavailable");
  }
  return response.json();
}

async function quotesFor(ids,read,now) {
  const values=new Map();
  for (const host of hosts) {
    const remaining=ids.filter((id)=>!values.has(id));
    if (!remaining.length) break;
    const payload=await vendorJSON(host,"/api/qt/ulist.np/get",{
      secids:remaining.join(","),fields:"f2,f12,f13,f18,f124",fltt:"2",np:"1",
    },read).catch(()=>null);
    const rows=payload?.data?.diff;
    const requested=new Set(remaining);
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row) continue;
      const id=identity({market:row.f13,code:row.f12});
      const close=price(row.f2), previousClose=price(row.f18), asOf=Number(row.f124)*1000;
      if (!requested.has(id) || close===null || previousClose===null || !Number.isSafeInteger(asOf) ||
          asOf<=0 || asOf>now+120_000) continue;
      values.set(id,{id,close,previousClose,asOf});
    }
  }
  return [...values.values()];
}

async function daysFor(id,read,now) {
  const end=marketDate(now), start=marketDate(now-40*86_400_000);
  return Promise.any(hosts.map(async (host)=>{
    const payload=await vendorJSON(host,"/api/qt/stock/kline/get",{
      secid:id,fields1:"f1,f2,f3,f4,f5,f6",fields2:"f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61",
      klt:"101",fqt:"0",beg:start.replaceAll("-",""),end:end.replaceAll("-",""),lmt:"40",
    },read);
    const row=payload?.data;
    if (!row || identity(row)!==id || !Array.isArray(row.klines)) throw new Error("Index daily identity mismatch");
    const rows=new Map();
    for (const line of row.klines) {
      if (typeof line!=="string") continue;
      const [date,,raw]=line.split(","), close=price(raw);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date>=start && date<=end && close!==null) rows.set(date,close);
    }
    if (rows.size<2) throw new Error("Index daily history unavailable");
    return [...rows].sort(([a],[b])=>a.localeCompare(b)).slice(-25).map(([date,close])=>({date,close}));
  })).catch(()=>[]);
}

async function minutesFor(id,read,now) {
  const payload=await vendorJSON(hosts[0],"/api/qt/stock/trends2/get",{
    secid:id,...minuteFields,ndays:"1",iscr:"0",iscca:"0",
  },read).catch(()=>null);
  const data=payload?.data, previousClose=price(data?.preClose);
  if (!data || identity(data)!==id || previousClose===null || !Array.isArray(data.trends) || data.trends.length>300)
    return null;
  const points=new Map();
  for (const line of data.trends) {
    if (typeof line!=="string") continue;
    const [stamp,,raw]=line.split(","), close=price(raw);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(stamp) || close===null) continue;
    const time=Date.parse(stamp.replace(" ","T")+":00+08:00");
    if (time>=now-40*86_400_000 && time<=now+120_000) points.set(stamp,close);
  }
  if (!points.size) return null;
  const rows=[...points].sort(([a],[b])=>a.localeCompare(b));
  const [stamp,close]=rows.at(-1);
  const date=stamp.slice(0,10), time=stamp.slice(11);
  const trend=rows.filter(([label])=>label.startsWith(date)).map(([,value])=>({close:value}));
  return {date,time,close,previousClose,trend};
}

export async function fetchPublicIndexMarket(request,allowedOrigin,ctx,{read=fetch,now=Date.now()}={}) {
  const origin=request.headers.get("Origin");
  const headers={Vary:"Origin","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
  const send=(data,status=200)=>Response.json(data,{status,headers});
  if (!allowedOrigin || (origin!==null && origin!==allowedOrigin)) return send({status:"access_denied"},403);
  if (origin) headers["Access-Control-Allow-Origin"]=allowedOrigin;
  if (request.method!=="GET") return send({status:"method_not_allowed"},405);
  const url=new URL(request.url);
  if (url.search.length>850 || url.searchParams.size!==1) return send({status:"invalid_arguments"},400);
  const ids=url.searchParams.get("ids")?.split(","), id=url.searchParams.get("id");
  if (ids ? !ids.length || ids.length>50 || !ids.every((value)=>idPattern.test(value)) : !idPattern.test(id??""))
    return send({status:"invalid_arguments"},400);
  const symbols=ids ? [...new Set(ids)].sort() : null;
  url.search=new URLSearchParams(symbols?{ids:symbols.join(","),day:marketDate(now)}:{id,day:marketDate(now)});
  const cache=globalThis.caches?.default, key=new Request(url);
  const previous=await cache?.match(key).catch(()=>null);
  if (previous) return new Response(previous.body,{headers:{...headers,"Content-Type":"application/json"}});
  const values=symbols ? await quotesFor(symbols,read,now) : await daysFor(id,read,now);
  const intraday=!symbols && !values.length ? await minutesFor(id,read,now) : null;
  if (!values.length && !intraday) return send({status:"upstream_unavailable"},502);
  const data=symbols ? {quotes:values} : {id,rows:values,intraday};
  if (ctx?.waitUntil && cache && (!symbols || values.length===symbols.length)) {
    const entry=Response.json(data,{headers:{"Cache-Control":`public, max-age=${symbols || intraday?15:300}`}});
    ctx.waitUntil(cache.put(key,entry).catch(()=>{}));
  }
  return send(data);
}
