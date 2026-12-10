import assert from "node:assert/strict";
import test from "node:test";
import { fetchPublicIndexMarket } from "../worker/snapshots/index-market.mjs";
import { fetchEastmoneyIndexHistory, fetchMarketQuotes, fetchRelayIndexHistory, readIndexHistorySnapshot } from "../web/funds/market-quotes.mjs";

const origin="https://yorkchenai.github.io";
const relay="https://relay.example";
const now=Date.parse("2026-11-30T05:13:00Z");
const headers={Origin:origin};
const request=(query,init={})=>new Request(relay+"/api/index-market?"+query,{headers,...init});

test("sector mini charts keep only recent daily points with the exact index identity",async()=>{
  const id="2.931865", from="2026-11-26",to="2026-11-30";
  const rows=[{date:"2026-11-26",close:103},{date:"2026-11-27",close:101},{date:to,close:107}];
  const history=await fetchEastmoneyIndexHistory(id,from,to,async(url)=>{
    assert.equal(url.searchParams.get("secid"),id);
    const code=url.hostname==="push2.eastmoney.com"?"931865":"H30007";
    return Response.json({data:{code,market:2,klines:rows.map(({date,close})=>`${date},100,${close}`)}});
  });
  assert.deepEqual(history,{rows,source:"东方财富"});
  const malformed=[
    {id:"2.H30007",source:"东方财富",rows:[rows[0],rows[0]]},
    {id:"2.930713",source:"中证指数",rows:[rows[0],{date:"2026-12-01",close:90}]},
    {id:"2.H30184",source:"中证指数",rows:[{date:"2026-11-03",close:100},{date:"2026-11-04",close:90}]},
  ];
  assert.deepEqual([...readIndexHistorySnapshot({version:1,histories:[{id,...history},...malformed]},now)],[[id,history]]);
});

test("validates public index quotes, merges the two upstream responses, and emits CORS",async()=>{
  const calls=[];
  const response=await fetchPublicIndexMarket(request("ids=2.931865,90.BK1036"),origin,null,{
    now,read:async(url,options)=>{
      calls.push(url.searchParams.get("secids"));
      assert.equal(options.redirect,"manual");
      const f124=now/1000;
      const diff=url.hostname==="push2his.eastmoney.com"
        ? [{f13:2,f12:"931865",f2:112,f18:100,f124},{f13:1,f12:"600519",f2:1,f18:2,f124}]
        : [{f13:90,f12:"BK1036",f2:85,f18:80,f124}];
      return Response.json({data:{diff}});
    },
  });
  assert.equal(response.headers.get("Access-Control-Allow-Origin"),origin);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(calls,["2.931865,90.BK1036","90.BK1036"]);
  assert.deepEqual((await response.json()).quotes.map(({id})=>id),["2.931865","90.BK1036"]);
  assert.equal((await fetchPublicIndexMarket(request("ids=1.600519"),origin)).status,400);
  assert.equal((await fetchPublicIndexMarket(request("id=90.BK1036",{
    headers:{Origin:"https://unrelated.example"},
  }),origin)).status,403);
});

test("renders a valid relayed index quote and history even when the browser cannot contact the provider",async()=>{
  const read=async(url)=>{
    if (url.origin!==relay) throw new TypeError("Vendor unavailable in browser");
    if (url.searchParams.has("ids")) return Response.json({quotes:[
      {id:"90.BK1036",close:111,previousClose:100,asOf:now},
      {id:"2.931865",close:90,previousClose:101,asOf:now+3600_000},
    ]});
    return Response.json({id:"90.BK1036",rows:[{date:"2026-11-27",close:100}]});
  };
  const result=await fetchMarketQuotes(["90.BK1036","2.931865"],now,read,relay);
  assert.deepEqual([...result],[["90.BK1036",{close:111,previousClose:100,asOf:now,date:"2026-11-30",time:"13:13"}]]);
  assert.deepEqual(await fetchRelayIndexHistory(relay,"90.BK1036",read),{
    rows:[{date:"2026-11-27",close:100}],intraday:null,source:"东方财富",
  });
});

test("keeps trying quote sources when the relay or first upstream returns yesterday's data",async()=>{
  const chip="90.BK1036", sector="2.931865";
  const yesterday=Date.parse("2026-11-27T07:00:00Z"), earlier=Date.parse("2026-11-26T07:00:00Z");
  const requests=[];
  const read=async(url)=>{
    if (url.origin===relay) return Response.json({quotes:[chip,sector].map((id)=>({id,close:100,previousClose:99,asOf:yesterday}))});
    requests.push(url.searchParams.get("secids"));
    const fallback=url.hostname==="push2delay.eastmoney.com";
    return Response.json({data:{diff:!fallback ? [{f13:90,f12:"BK1036",f2:99,f18:98,f124:earlier/1000}] :
      [{f13:90,f12:"BK1036",f2:110,f18:100,f124:now/1000}]}});
  };
  const results=await fetchMarketQuotes([chip,sector],now,read,relay);
  assert.deepEqual(requests,Array(3).fill(`${chip},${sector}`));
  assert.equal(results.get(chip).close,110);
  assert.equal(results.get(chip).date,"2026-11-30");
  assert.equal(results.get(sector).asOf,yesterday);
  requests.length=0;
  await fetchMarketQuotes([chip,sector],now,read,relay,"2026-11-27");
  assert.deepEqual(requests,[]);
});

test("provides real intraday points when the vendor cannot provide daily history",async()=>{
  const id="90.BK1036";
  const read=async(url)=>url.pathname.endsWith("/trends2/get") ? Response.json({data:{
    market:90,code:"BK1036",preClose:100,trends:["2026-11-30 13:11,108,109","2026-11-30 13:12,109,110"],
  }}) : new Response(null,{status:503});
  const value=await fetchRelayIndexHistory(relay,id,(url)=>fetchPublicIndexMarket(new Request(url,{headers}),origin,null,{now,read}));
  assert.deepEqual(value.intraday,{date:"2026-11-30",time:"13:12",close:110,previousClose:100,trend:[{close:109},{close:110}]});
  assert.deepEqual(value.rows,[]);
});
