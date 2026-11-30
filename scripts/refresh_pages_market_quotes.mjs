import { writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const [relay,pages,output]=process.argv.slice(2);
const ids=[
  "1.000001","0.399001","0.399006","1.000688",
  "1.000016","1.000300","1.000905","1.000852",
  "90.BK1036","2.H30184","2.931865","2.H30007","0.980017",
  "2.931582","0.399262","90.BK1061","2.930713","90.BK1408","2.H30590","0.980022",
];
const quotes=new Map();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox"]});
try {
  const page=await browser.newPage();
  await page.goto(pages+"/build-info.json",{waitUntil:"domcontentloaded"});
  const now=Date.now();
  async function collect(url) {
    const data=await page.evaluate(async (target)=>{
      try {
        const response=await fetch(target,{credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(13_000)});
        if (!response.ok) return {error:`HTTP ${response.status}`};
        return await response.json();
      } catch (error) {
        return {error:error.name};
      }
    },url.href);
    if (data?.error) console.log(`Index snapshot source unavailable at ${url.hostname} (${data.error})`);
    if (!Array.isArray(data?.quotes)) return;
    for (const {id,close,previousClose,asOf} of data.quotes.filter((row)=>row && ids.includes(row.id))) {
      if (Number.isFinite(close) && close>0 && Number.isFinite(previousClose) && previousClose>0 &&
          Number.isSafeInteger(asOf) && asOf>=now-14*86_400_000 && asOf<=now+120_000 &&
          (quotes.get(id)?.asOf??0)<asOf) {
        quotes.set(id,{id,close,previousClose,asOf});
      }
    }
  }
  async function batch(values) {
    const url=new URL("/api/index-market",relay);
    url.searchParams.set("ids",values.join(","));
    await collect(url);
  }
  const preferred=[ids.slice(0,10),ids.slice(10)];
  await Promise.all(preferred.map(batch));
  const missing=ids.filter((id)=>!quotes.has(id));
  if (missing.length) await batch(missing);
  if (quotes.size<ids.length) await collect(new URL(pages+"/funds/market-index-snapshot.json"));
} finally {
  await browser.close();
}
await writeFile(output,JSON.stringify({version:1,quotes:[...quotes.values()]})+"\n");
console.log(`Published index snapshot has ${quotes.size}/${ids.length} entries`);
