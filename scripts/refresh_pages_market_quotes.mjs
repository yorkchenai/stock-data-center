import { writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { fetchEastmoneyIndexHistory, fetchMarketQuotes, readIndexHistorySnapshot, readIndexSnapshot } from "../web/funds/market-quotes.mjs";
import { shanghaiDate } from "../web/timeframes.mjs";

const [relay,pages,output]=process.argv.slice(2);
const ids=[
  "1.000001","0.399001","0.399006","1.000688",
  "1.000016","1.000300","1.000905","1.000852",
  "90.BK1036","2.H30184","2.931865","2.H30007","0.980017",
  "2.931582","0.399262","90.BK1061","2.930713","90.BK1408","2.H30590","0.980022",
];
let quotes;
const histories=new Map();
// Full names checked against the issuer for these exact CSI price indexes.
const csiNames=new Map([
  ["2.H30184","中证全指半导体产品与设备指数"],["2.931865","中证半导体产业指数"],
  ["2.H30007","中证芯片产业指数"],["2.931582","中证数字经济主题指数"],
  ["2.930713","中证人工智能主题指数"],["2.H30590","中证机器人指数"],
]);
async function csiHistory(id,start,end) {
  const code=id.slice(2),name=csiNames.get(id);
  if (!name) return null;
  const url=new URL("https://www.csindex.com.cn/csindex-home/perf/index-perf");
  url.search=new URLSearchParams({indexCode:code,startDate:start.replaceAll("-",""),endDate:end.replaceAll("-","")});
  const response=await fetch(url,{signal:AbortSignal.timeout(7000),redirect:"error",headers:{Accept:"application/json"}});
  if (!response.ok) return null;
  const {data}=await response.json();
  if (!Array.isArray(data) || data.length>40 || data.some((row)=>String(row?.indexCode)!==code || row.indexNameCnAll!==name)) return null;
  const rows=data.map(({tradeDate,close})=>({date:String(tradeDate).replace(/^(\d{4})(\d{2})(\d{2})$/,"$1-$2-$3"),close:Number(close)}))
    .sort((a,b)=>a.date.localeCompare(b.date));
  if (rows.some(({date})=>date<start || date>end)) return null;
  return {rows,source:"中证指数"};
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox"]});
try {
  const page=await browser.newPage();
  await page.goto(pages+"/build-info.json",{waitUntil:"domcontentloaded"});
  const now=Date.now();
  async function read(url) {
    const data=await page.evaluate(async (target)=>{
      try {
        const response=await fetch(target,{credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(13_000)});
        if (!response.ok) return {error:`HTTP ${response.status}`,status:response.status};
        return {payload:await response.json()};
      } catch (error) {
        return {error:error.name};
      }
    },url.href);
    if (data?.error) console.log(`Index snapshot source unavailable at ${url.hostname} (${data.error})`);
    return data?.error ? new Response(null,{status:data.status??502}) : Response.json(data.payload);
  }
  const date=shanghaiDate(now);
  const start=shanghaiDate(now-40*86_400_000);
  quotes=await fetchMarketQuotes(ids,now,read,relay,date);
  async function collectHistory(id) {
    const direct=await fetchEastmoneyIndexHistory(id,start,date,read).catch(()=>null);
    const csi=(!direct || direct.rows.at(-1).date<date) ? await csiHistory(id,start,date).catch(()=>null) : null;
    const candidates=[direct,csi].filter(Boolean).map((history)=>({id,source:history.source,rows:history.rows.slice(-16)}));
    const valid=readIndexHistorySnapshot({version:1,histories:candidates},now).get(id);
    if (valid) histories.set(id,valid);
  }
  for (let i=0;i<ids.length;i+=4) await Promise.all(ids.slice(i,i+4).map(collectHistory));
  if (ids.some((id)=>(quotes.get(id)?.date??"")<date || !histories.has(id))) {
    const response=await read(new URL(pages+"/funds/market-index-snapshot.json"));
    const snapshot=response.ok?await response.json():null;
    const previous=readIndexSnapshot(snapshot,now), previousHistories=readIndexHistorySnapshot(snapshot,now);
    for (const id of ids) {
      const entry=previous.get(id);
      if (entry && entry.asOf>(quotes.get(id)?.asOf??0)) quotes.set(id,entry);
      const history=previousHistories.get(id);
      if (history && history.rows.at(-1).date>(histories.get(id)?.rows.at(-1).date??"")) histories.set(id,history);
    }
  }
  console.log(`Published index snapshot for ${date}: ${ids.filter((id)=>quotes.get(id)?.date===date).join(", ")}`);
} finally {
  await browser.close();
}
const records=[...quotes].filter(([,value])=>value.asOf>=Date.now()-14*86_400_000)
  .map(([id,{close,previousClose,asOf}])=>({id,close,previousClose,asOf}));
const curveRecords=[...histories].map(([id,history])=>({id,...history}));
await writeFile(output,JSON.stringify({version:1,quotes:records,histories:curveRecords})+"\n");
console.log(`Published index snapshot has ${quotes.size}/${ids.length} entries`);
console.log("Published index daily histories:",JSON.stringify(curveRecords.map(({id,source,rows})=>[id,source,rows.length,rows.at(-1).date])));
