import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function checkWatchlistTransfer(browser, root) {
  const funds = new URL("funds.html",root);
  funds.search = new URL(root).search;
  const stockKey = "stock-data-center.stock-watchlist.v1";
  const fundKey = "stock-data-center.off-market-funds.v1";
  const viewports = [
    {viewport:{width:390,height:844},isMobile:true,hasTouch:true},
    {viewport:{width:1440,height:900}},
  ];
  const source = await browser.newContext();
  const targetOrigin = new URL(root).origin;
  const blockExternal = (context) => context.route("**/*",(route)=>{
    return new URL(route.request().url()).origin===targetOrigin ? route.continue() : route.abort();
  });
  try {
    await blockExternal(source);
    const page = await source.newPage();
    await page.goto(root,{waitUntil:"domcontentloaded"});
    await page.evaluate(([stocks,funds])=>{
      localStorage.setItem(stocks,JSON.stringify([
        {market:"sh",code:"600519",kind:"stock",name:"贵州茅台",close:1465,date:"2026-11-27",change:0.012},
      ]));
      localStorage.setItem(funds,JSON.stringify({list:[
        {code:"014320",name:"德邦半导体",category:"mixed",favorite:true},
        {code:"000001",name:"华夏成长",category:"mixed",favorite:false},
      ],cachedCloudList:[{code:"020256",favorite:true}],pinLatest:true}));
    },[stockKey,fundKey]);
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("button",{name:/^自选股/}).click();
    await page.locator("[data-watchlist-transfer] summary").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),page.getByRole("button",{name:"导出清单"}).click(),
    ]);
    const file = await readFile(await download.path());
    const backup = JSON.parse(file);
    assert.deepEqual(backup.stocks.map(({code})=>code),["600519"]);
    assert.deepEqual(backup.funds.map(({code,favorite})=>[code,favorite]),
      [["014320",true],["000001",false],["020256",true]]);
    assert.equal(backup.pinLatest,undefined);
    for (const options of viewports) {
      const isolated = await browser.newContext(options);
      try {
        await blockExternal(isolated);
        const app = await isolated.newPage();
        await app.goto(funds.href,{waitUntil:"domcontentloaded"});
        assert.equal(await app.evaluate((key)=>localStorage.getItem(key),stockKey),null);
        await app.evaluate((key)=>{
          localStorage.setItem(key,JSON.stringify({list:[{code:"000001",favorite:true}]}));
        },fundKey);
        await app.reload({waitUntil:"domcontentloaded"});
        if (!options.isMobile) {
          await app.goto(root,{waitUntil:"domcontentloaded"});
          await app.getByRole("button",{name:/^自选股/}).click();
        }
        const panel = app.locator("[data-watchlist-transfer]");
        await panel.locator("summary").click();
        const upload = panel.getByLabel("导入清单");
        await upload.setInputFiles({name:"净值.json",mimeType:"application/json",buffer:Buffer.from("{}")});
        await panel.getByText("请选择从行情研究室导出的自选清单。").waitFor();
        await upload.setInputFiles({name:download.suggestedFilename(),mimeType:"application/json",buffer:file});
        const merged = panel.getByText("合并完成。现有 1 个自选股或指数、3 只自选基金，共 3 只基金。");
        await merged.waitFor();
        await panel.locator("[role=status]").evaluate((element)=>{element.textContent="";});
        await upload.setInputFiles({name:download.suggestedFilename(),mimeType:"application/json",buffer:file});
        await merged.waitFor();
        await app.close();

        const reopened = await isolated.newPage();
        await reopened.goto(root,{waitUntil:"domcontentloaded"});
        await reopened.getByRole("button",{name:/^自选股/}).click();
        await reopened.getByRole("button",{name:"贵州茅台",exact:true}).waitFor();
        await reopened.goto(funds.href,{waitUntil:"domcontentloaded"});
        await reopened.getByRole("button",{name:"自选基金"}).click();
        for (const code of ["014320","000001","020256"]) {
          await reopened.getByRole("button",{name:`取消自选 ${code}`}).waitFor();
        }
      } finally {
        await isolated.close();
      }
    }
    console.log("Watchlist file migrated between independent browser stores on mobile and desktop.");
  } finally {
    await source.close();
  }
}
