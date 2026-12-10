import { writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { fetchMarketQuotes, readIndexSnapshot } from "../web/funds/market-quotes.mjs";
import { shanghaiDate } from "../web/timeframes.mjs";

const [relay,pages,output]=process.argv.slice(2);
const ids=[
  "1.000001","0.399001","0.399006","1.000688",
  "1.000016","1.000300","1.000905","1.000852",
  "90.BK1036","2.H30184","2.931865","2.H30007","0.980017",
  "2.931582","0.399262","90.BK1061","2.930713","90.BK1408","2.H30590","0.980022",
];
let quotes;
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
  quotes=await fetchMarketQuotes(ids,now,read,relay,date);
  if (ids.some((id)=>(quotes.get(id)?.date??"")<date)) {
    const response=await read(new URL(pages+"/funds/market-index-snapshot.json"));
    const previous=readIndexSnapshot(response.ok?await response.json():null,now);
    for (const id of ids) {
      const entry=previous.get(id);
      if (entry && entry.asOf>(quotes.get(id)?.asOf??0)) quotes.set(id,entry);
    }
  }
  console.log(`Published index snapshot for ${date}: ${ids.filter((id)=>quotes.get(id)?.date===date).join(", ")}`);
} finally {
  await browser.close();
}
const records=[...quotes].filter(([,value])=>value.asOf>=Date.now()-14*86_400_000)
  .map(([id,{close,previousClose,asOf}])=>({id,close,previousClose,asOf}));
await writeFile(output,JSON.stringify({version:1,quotes:records})+"\n");
console.log(`Published index snapshot has ${quotes.size}/${ids.length} entries`);
