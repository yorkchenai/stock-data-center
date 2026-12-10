// Layout and interaction checks use explicitly labeled synthetic fund histories.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { normalizeFund } from "../web/funds/data.mjs";
import { analyzePerformance, FUND_RISK_REFERENCE, PERIODS, periodReturn, periodStart, selectWindow } from "../web/funds/performance.mjs";

const site = path.resolve(process.env.PAGES_SITE || "work/pages-site");
const output = path.resolve(process.env.BROWSER_OUTPUT || "work/pages-browser");
const prefix = "/stock-data-center/";
const mime = {".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
await mkdir(output,{recursive:true});
let fixtureSina;
const server = createServer(async (request,response)=>{
  try {
    const url = new URL(request.url,"http://localhost");
    const location = url.pathname;
    if (location==="/__fixture-sina" && fixtureSina) return fixtureSina(url.searchParams,response);
    if (!location.startsWith(prefix)) return response.writeHead(404).end();
    const file = path.resolve(site,location.slice(prefix.length) || "index.html");
    if (!file.startsWith(site+path.sep)) return response.writeHead(403).end();
    const data = await readFile(file);
    response.writeHead(200,{"Content-Type":mime[path.extname(file)] ?? "application/json"}).end(data);
  } catch {response.writeHead(404).end();}
});
await new Promise((resolve)=>server.listen(0,"127.0.0.1",resolve));
const origin = `http://127.0.0.1:${server.address().port}${prefix}`;
const browser = await chromium.launch({
  executablePath:process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless:true,args:["--no-sandbox"],
});

function synthetic(code, name, category, start, withBenchmark) {
  const end = "2026-11-20";
  const dates=[];
  for (let ms=Date.parse(start);ms<=Date.parse(end);ms+=86_400_000) {
    const date=new Date(ms);
    if (date.getUTCDay()!==0 && date.getUTCDay()!==6) dates.push(date.toISOString().slice(0,10));
  }
  const payload={
    schema_version:1,kind:"off_market_fund",synthetic:true,code,name,category,
    inception:start,manager:"合成样本管理人",valuation_frequency:"daily",return_basis:"adjusted_nav",
    source:{name:"合成界面测试",method:"独立生成的测试总回报",retrieved_at:"2026-11-20T11:00:00Z"},
    rows:dates.map((date,i)=>{
      const value = 1 + i*.00045 + Math.sin(i/13)*.03 + Math.sin(i/73)*.075;
      return {date,unit_nav:value,accumulated_nav:value+.2,return_index:value,cash_distribution:0,split_factor:1};
    }),
  };
  if (withBenchmark) {
    payload.benchmark={official:true,name:"合成比较基准",source:"界面测试",
      regimes:[{source:"界面测试",method:"single_index",effective_from:start,
        components:[{id:"SYN",basis:"price",weight:1}]}],
      series:[{id:"SYN",source:"界面测试",basis:"price",
        rows:dates.slice(0,-1).map((date,i)=>({date,value:1+i*.00026+Math.sin(i/34)*.023}))}]};
    payload.risk_free={name:"合成三个月利率",source:"界面测试",convention:"simple_act_365f",
      effective_from:start,effective_to:end,max_age_days:3,
      rows:dates.map((date,i)=>({date,annual_rate:.01+.001*Math.sin(i/35)}))};
    payload.holdings={source:"合成披露数据",period_end:"2026-09-30",disclosed_at:"2026-10-20",allocation:"股票 70% · 债券 20% · 现金 10%"};
  }
  return payload;
}
const first = synthetic("000001","合成测试 · 混合基金（A 类份额）","mixed","2020-01-02",true);
const second = synthetic("000002","合成测试 · 短历史债券","bond","2026-03-02",false);
// Simulate a split while keeping the adjusted series continuous.
second.rows.at(-1).unit_nav /= 2;
second.rows.at(-1).split_factor = 2;
const files = [first,second].map((fixture)=>({name:fixture.code+".json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))}));
function fixtureBundle() {
  const end=first.rows.at(-1).date;
  const market=[["399997","合成指数甲"],["932139","合成指数乙"]];
  const sectors=market.map(([code,name],i)=>({code,name,rank:i+1,quality:"strong",beta:.4,stability:1,
    holdings:{status:i?"conflict":"unverified"},index_as_of:end,
    windows:Object.fromEntries([60,120].map((n)=>[n,{count:n,partial_count:n,pearson:.8,partial:.7}]))}));
  return {schema_version:1,kind:"fund_chart_bundle",fund:first,analysis:{
    schema_version:1,kind:"fund_sector_analysis",fund_code:first.code,computed_at:"2026-11-20T12:00:00Z",
    fund_as_of:end,model_as_of:end,sectors,
  },indices:sectors.map(({code,name},i)=>({
    schema_version:1,kind:"fund_sector_history",fund_code:first.code,code,name,
    model_as_of:end,first:first.rows[0].date,last:end,currency:"CNY",basis:"price",volume_unit:i?null:"手",
    source:{url:"https://example.test/fixture",name:"合成测试"},
    quality:{internal_gaps:0},rows:first.rows.map((row)=>({date:row.date,close:row.unit_nav*100,
      open:i?null:row.unit_nav*99,high:i?null:row.unit_nav*102,low:i?null:row.unit_nav*98,
      MA5:row.unit_nav*100,MA10:row.unit_nav*100,MA20:row.unit_nav*100,MA60:row.unit_nav*100,
      volume:i?null:100,VOL5:i?null:100,VOL10:i?null:100})),
  }))};
}
const expectedDisclosures = {
  "014194": ["中证芯片产业指数收益率 × 95% + 银行人民币活期存款利率（税后） × 5%", "2021-12-02",
    "https://www.99fund.com/main/products/pofund/014194/fundyield.shtml"],
  "018993": ["中证数字经济主题指数收益率 × 65% + 中证港股通综合指数（人民币）收益率 × 15% + 银行活期存款利率（税后） × 20%",
    "2023-09-12", "https://www.zofund.com/index2015/018993.shtml"],
  "110022": ["中证内地消费主题指数收益率 × 85% + 中债总指数收益率 × 15%", "2010-08-20",
    "https://www.efunds.com.cn/Mobile/fund/110022.shtml"],
};
const report = {mode:"explicitly labeled synthetic fund test",viewports:[]};
try {
  const file = await readFile(path.join(site,"funds.html"),"utf8");
  const marketPage=await browser.newPage();
  try {
    await marketPage.clock.install({time:new Date("2026-11-30T02:00:00Z")});
    await marketPage.route(origin+"funds.html**",(route)=>route.fulfill({contentType:"text/html",
      body:file.replace(/ data-analysis-origin="[^"]+"/,"").replace("<html ",'<html data-analysis-origin="https://index.test" ')}));
    await marketPage.route("https://push2his.eastmoney.com/**",(route)=>route.abort());
    await marketPage.route("https://proxy.finance.qq.com/**",(route)=>route.abort());
    let batches=0;
    await marketPage.route("https://index.test/api/index-market**",(route)=>{
      const query=new URL(route.request().url()).searchParams;
      const id=query.get("id");
      const json=id ? {id,rows:[{date:"2026-11-27",close:100}]} : {
        quotes:query.get("ids").split(",").map((id)=>({id,close:100+batches,previousClose:100,asOf:1796004000000})),
      };
      if (!id) {batches++;for(const row of json.quotes) row.close++;}
      return route.fulfill({headers:{"Access-Control-Allow-Origin":"*"},json});
    });
    await marketPage.goto(origin+"funds.html");
    const quote=marketPage.locator('[data-index-quote="1.000001"]');
    await quote.getByText("101.00",{exact:true}).waitFor();
    await marketPage.clock.fastForward(60_100);
    await quote.getByText("102.00",{exact:true}).waitFor();
    assert.equal(batches,2);
    assert.match(await quote.locator("small").textContent(),/2026-11-30 10:00/);
    await quote.locator("canvas").waitFor();
  } finally {
    await marketPage.close();
  }
  const desktopIndexPage = await browser.newPage({viewport:{width:1440,height:900}});
  try {
    await desktopIndexPage.clock.install({time:new Date("2026-11-30T04:05:00Z")});
    await desktopIndexPage.addInitScript(() => localStorage.setItem("stock-data-center.market-indexes.v1",JSON.stringify([
      {id:"90.BK1036",name:"半导体"},{id:"2.931865",name:"中证半导"},
    ])));
    await desktopIndexPage.route(origin+"funds.html**",(route)=>route.fulfill({contentType:"text/html",
      body:file.replace(/ data-analysis-origin="[^"]+"/,"").replace("<html ",'<html data-analysis-origin="https://index.test" ')}));
    const previous=Date.parse("2026-11-27T07:00:00Z"), morning=Date.parse("2026-11-30T03:30:00Z");
    let batches=0, snapshots=0, releaseSnapshot;
    const manualSnapshot=new Promise((resolve)=>{releaseSnapshot=resolve;});
    await desktopIndexPage.route("https://index.test/api/index-market**",(route)=>{
      const query=new URL(route.request().url()).searchParams;
      if (!query.has("ids")) return route.abort();
      batches++;
      return route.fulfill({headers:{"Access-Control-Allow-Origin":"*"},json:{quotes:[
        {id:"90.BK1036",close:110,previousClose:100,asOf:previous},
      ]}});
    });
    await desktopIndexPage.route("https://push2his.eastmoney.com/**",(route)=>route.abort());
    await desktopIndexPage.route("https://push2.eastmoney.com/**",(route)=>{
      const url=new URL(route.request().url());
      if (!url.pathname.endsWith("/ulist.np/get")) return route.abort();
      return route.fulfill({headers:{"Access-Control-Allow-Origin":"*"},json:{data:{diff:[
        {f13:90,f12:"BK1036",f2:120,f18:100,f124:morning/1000},
      ]}}});
    });
    await desktopIndexPage.route("https://push2delay.eastmoney.com/**",(route)=>route.fulfill({
      headers:{"Access-Control-Allow-Origin":"*"},json:{data:{diff:batches>1 ? [
        {f13:2,f12:"931865",f2:105,f18:90,f124:morning/1000},
      ]:[]}},
    }));
    await desktopIndexPage.route(origin+"funds/market-index-snapshot.json**",async (route)=>{
      const manual=++snapshots>1;
      assert.equal(new URL(route.request().url()).searchParams.has("refresh"),manual);
      if (manual) await manualSnapshot;
      await route.fulfill({json:{version:1,quotes:[
        {id:"90.BK1036",close:110,previousClose:100,asOf:previous},
        {id:"2.931865",close:manual?106:90,previousClose:100,asOf:manual?morning+60_000:previous},
      ],histories:[{id:"2.931865",source:"中证指数",rows:[
        {date:"2026-11-25",close:96},{date:"2026-11-26",close:100},{date:"2026-11-27",close:90},
      ]}]}});
    });
    await desktopIndexPage.goto(origin+"funds.html");
    const direct=desktopIndexPage.locator('[data-index-quote="90.BK1036"]');
    const cached=desktopIndexPage.locator('[data-index-quote="2.931865"]');
    await direct.getByText("120.00",{exact:true}).waitFor();
    await cached.getByText("90.00",{exact:true}).waitFor();
    const curve=cached.locator('canvas[title="近期日线走势 · 中证指数"]');
    await curve.waitFor();
    assert.equal(await curve.evaluate((canvas)=>canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height)
      .data.some((component,i)=>i%4===3 && component>0)),true);
    assert.match(await direct.locator("small").textContent(),/2026-11-30 11:30 · 东方财富$/);
    assert.match(await cached.locator("small").textContent(),/2026-11-27 15:00 · 东方财富 · (?:最近快照|数据过期)$/);
    await desktopIndexPage.getByText("午间休市 · 正在补取今日行情",{exact:true}).waitFor();
    await desktopIndexPage.clock.fastForward(61_000);
    await cached.getByText("105.00",{exact:true}).waitFor();
    await desktopIndexPage.getByText("午间休市 · 北京时间 13:00 继续刷新",{exact:true}).waitFor();
    assert.match(await cached.locator("small").textContent(),/2026-11-30 11:30 · 东方财富$/);
    await desktopIndexPage.getByRole("button",{name:"刷新指数",exact:true}).click();
    const refreshing=desktopIndexPage.getByRole("button",{name:"刷新中…",exact:true});
    assert.equal(await refreshing.isDisabled(),true);
    releaseSnapshot();
    await desktopIndexPage.getByRole("status").getByText("刷新完成 · 2026-11-30 行情 2/2 个。",{exact:true}).waitFor();
    await cached.getByText("106.00",{exact:true}).waitFor();
    await curve.waitFor();
    assert.equal(snapshots,2);
  } finally {
    await desktopIndexPage.close();
  }
  for (const [width,height,mobile] of [[1440,900,false],[390,844,true]]) {
    const context = await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile});
    await context.route("https://push2his.eastmoney.com/api/qt/ulist.np/get**",(route)=>
      route.fulfill({headers:{"Access-Control-Allow-Origin":"*"},json:{data:{diff:[]}}}));
    const indexRequests = [];
    await context.route("https://push2his.eastmoney.com/api/qt/stock/kline/get**",(route) => {
      const {searchParams:query} = new URL(route.request().url());
      const id = query.get("secid"), [market,code] = id.split(".");
      indexRequests.push(id);
      const end = Date.parse(query.get("end").replace(/(\d{4})(\d{2})(\d{2})/,"$1-$2-$3"));
      const klines = [5,4].map((offset,i) => new Date(end-offset*86_400_000).toISOString().slice(0,10)+`,100,${100+i}`);
      return route.fulfill({headers:{"Access-Control-Allow-Origin":"*"},json:{data:{market:Number(market),code,klines}}});
    });
    if (mobile) await context.addInitScript(() => {
      const key = "stock-data-center.market-indexes.v1";
      if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(["sh000688","sh000001","sz399001","sz399006"]));
    });
    // The import-only layout test keeps its synthetic fund names across reloads.
    // The Pages-mode test below exercises automatic list loading separately.
    await context.route(origin+"funds.html**",(route)=>route.fulfill({contentType:"text/html; charset=utf-8",
      body:file.replace('data-mode="pages"','data-mode="offline"')}));
    await context.addInitScript(()=>{
      const charts = new Map();
      const labels = new Map();
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text,x,y,...args) {
        const chart = this.canvas.closest(".fund-chart");
        if (chart && (this.fillStyle==="#a94344" || this.fillStyle==="#087e75")) {
          const width = this.measureText(text).width;
          labels.set(`${chart.id}:${text}`,{left:x,x:x+width/2,y,right:x+width,
            width:this.canvas.clientWidth,height:this.canvas.clientHeight});
        }
        return fillText.call(this,text,x,y,...args);
      };
      let chartLibrary;
      Object.defineProperty(window,"LightweightCharts",{
        get:()=>chartLibrary,
        set(library) {
          chartLibrary = {...library,createChart(element,options) {
            const chart = library.createChart(element,options);
            charts.set(element.id,chart);
            return chart;
          }};
        },
      });
      window.extremeLabelIsDrawn = (id,date,value)=>{
        const label = labels.get(`${id}:${value}`);
        const point = charts.get(id)?.timeScale().timeToCoordinate(date);
        return label && Number.isFinite(point) && Math.abs(label.x-point)<1 &&
          label.left>=0 && label.right<=label.width && label.y>0 && label.y<label.height;
      };
      window.fundChart = ()=>charts.get("returns-chart");
    });
    const page = await context.newPage();
    const checkExtreme = (id,date,value)=>page.waitForFunction(({id,date,value})=>window.extremeLabelIsDrawn(id,date,value),
      {id,date,value},{timeout:4_000});
    const errors=[];
    page.on("pageerror",(error)=>errors.push(error.message));
    await page.goto(origin+"funds.html");
    const market = page.locator(".market-board"), indexSearch = market.getByRole("searchbox");
    assert.equal(await market.locator("article").count(),4);
    if (mobile) assert.equal(await market.locator("article h3").first().textContent(),"科创50");
    await market.getByRole("button",{name:"添加指数",exact:true}).click();
    for (const [term,id] of [["半导体","BK1036"],["399986","399986"]]) {
      await indexSearch.fill(term);
      await indexSearch.press("Enter");
      await market.getByRole("button",{name:new RegExp("^添加 .*"+id+"$")}).click();
      await market.getByRole("button",{name:new RegExp("^已添加 .*"+id+"$")}).waitFor();
    }
    assert.equal(await market.locator("article").count(),4);
    assert.ok(!indexRequests.includes("90.BK1036") && !indexRequests.includes("0.399986"));
    await market.getByRole("button",{name:"展开其余 2 个指数"}).click();
    const semiconductor = market.locator("article",{has:page.getByRole("heading",{name:"半导体",exact:true})});
    await semiconductor.getByText("101.00").waitFor();
    await market.getByRole("heading",{name:"中证银行",exact:true}).waitFor();
    assert.equal(await market.locator("article").count(),6);
    await market.getByRole("button",{name:"收起其余指数"}).click();
    assert.equal(await market.locator("article").count(),4);
    await page.reload();
    await market.getByRole("button",{name:"展开其余 2 个指数"}).click();
    await semiconductor.getByRole("button",{name:"移除 半导体"}).click();
    await market.getByRole("button",{name:"收起其余指数"}).click();
    assert.equal(await market.getByRole("button",{name:"展开其余 1 个指数"}).isVisible(),true);
    await page.locator("#list-import").setInputFiles(files);
    await page.getByRole("link",{name:first.name}).waitFor();
    await page.getByRole("link",{name:second.name}).waitFor();
    const tbody = page.locator("#fund-table tbody");
    const long = tbody.locator("tr",{hasText:first.name});
    const short = tbody.locator("tr",{hasText:second.name});
    const change = (row)=>row.locator('[data-column="latest-change"]');
    assert.equal(await change(long).textContent(),"+0.21%");
    assert.equal(await change(long).getAttribute("class"),"fund-positive");
    assert.equal(await change(short).textContent(),"-0.11%");
    assert.equal(await change(short).getAttribute("class"),"fund-negative");
    await page.getByRole("button",{name:"最新涨幅",exact:true}).click();
    assert.equal(await tbody.locator("tr").first().getAttribute("data-fund-code"),"000001");
    assert.notEqual(await long.locator('[data-column="5y"]').textContent(),"—");
    assert.equal(await short.locator('[data-column="5y"]').textContent(),"—");
    await page.locator("#search-term").fill(first.name);
    await page.getByRole("button",{name:"搜索",exact:true}).click();
    assert.match(await page.locator("#search-result").innerText(),/已添加/);
    await page.locator("#search-term").fill("短历史债券");
    await page.getByRole("button",{name:"搜索",exact:true}).click();
    assert.match(await page.locator("#search-result").innerText(),/000002/);
    const dimensions=await page.locator(".fund-table-scroll").evaluate((target)=>{
      const cell=target.querySelector("tbody td");
      const before=cell.getBoundingClientRect().left;
      target.scrollLeft=360;
      return {width:target.clientWidth,total:target.scrollWidth,delta:cell.getBoundingClientRect().left-before,
        sticky:getComputedStyle(target.querySelector("th")).position};
    });
    assert.ok(dimensions.total > dimensions.width || !mobile);
    assert.ok(Math.abs(dimensions.delta)<2);
    assert.equal(dimensions.sticky,"sticky");
    await page.locator(".fund-table-scroll").evaluate((el)=>{el.scrollLeft=0;});
    await long.getByRole("button",{name:"加入自选 000001"}).click();
    await page.getByRole("button",{name:"自选基金"}).click();
    assert.equal(await tbody.locator("tr").count(),1);
    await page.getByRole("button",{name:"全部基金"}).click();
    await page.locator("#type-filter").selectOption("bond");
    assert.match(await tbody.innerText(),/短历史债券/);
    assert.ok(!(await tbody.innerText()).includes("A 类份额"));
    await page.locator("#type-filter").selectOption("");
    await page.getByRole("button",{name:"近5年",exact:true}).click();
    assert.equal(await page.locator("th[aria-sort]").getAttribute("aria-sort"),"descending");
    await page.getByText("列设置",{exact:true}).click();
    await page.locator("#column-options").getByText("来源",{exact:true}).click();
    assert.equal(await page.getByRole("columnheader",{name:"来源"}).count(),0);
    await page.getByText("列设置",{exact:true}).click();
    await page.screenshot({path:path.join(output,`funds-list-${width}.png`),fullPage:true});
    await page.getByRole("link",{name:first.name}).click();
    await page.locator("#returns-chart canvas").first().waitFor();
    assert.equal(await page.locator("#fund-latest-change").textContent(),"+0.21%");
    const changeBox = await page.locator("#fund-latest-change").boundingBox();
    const navBox = await page.locator("#fund-nav").boundingBox();
    assert.ok(changeBox.x+changeBox.width<=navBox.x && Math.abs(changeBox.y-navBox.y)<1);
    assert.equal(await page.locator("#returns-title").textContent(),"基金净值与累计收益率");
    const axes = page.locator(".fund-axis-legend");
    const left = await axes.getByText("左轴 · 复权净值").boundingBox();
    const right = await axes.getByText("右轴 · 累计收益率").boundingBox();
    assert.ok(left.x+left.width<right.x);
    const chart = page.locator("#returns-chart");
    await chart.scrollIntoViewIfNeeded();
    const latest = first.rows.at(-1).date;
    const plot = await chart.boundingBox();
    const {start,leftWidth,rightWidth,x} = await page.evaluate((end)=>{
      const current=window.fundChart();
      return {
        start:current.timeScale().getVisibleRange().from,
        leftWidth:current.priceScale("left").width(),
        rightWidth:current.priceScale("right").width(),
        x:current.timeScale().timeToCoordinate(end),
      };
    },latest);
    assert.ok(leftWidth>=50 && rightWidth>=57);
    assert.ok(Number.isFinite(x));
    await page.mouse.move(plot.x+leftWidth+x,plot.y+plot.height*.5);
    const navHover=await page.locator("#nav-hover").textContent();
    const hovered=first.rows.slice(-3).find(({date})=>navHover.startsWith(date));
    assert.ok(hovered,navHover);
    assert.equal(navHover,`${hovered.date} · ${hovered.unit_nav.toFixed(4)}`);
    const growth=hovered.return_index/first.rows.find(({date})=>date===start).return_index-1;
    assert.equal(await page.locator("#hover-values").textContent(),
      `${hovered.date} · 累计收益率 +${(100*growth).toFixed(2)}%`);
    await page.mouse.move(0,0);
    await chart.locator("..").screenshot({path:path.join(output,`fund-dual-axis-${width}.png`)});
    const extrema = ()=>page.locator(".chart-extremes span").allTextContents();
    const oneYearExtrema = await extrema();
    assert.equal(oneYearExtrema.length,6);
    assert.ok(oneYearExtrema.every((label,index)=>new RegExp(`${index%2 ? "谷" : "峰"}值 \\d{4}-\\d{2}-\\d{2} ·`).test(label)));
    for (const [id,summary] of [["returns-chart","nav-extremes"],["drawdown-chart","drawdown-extremes"]]) {
      for (const label of await page.locator(`#${summary} span`).allTextContents()) {
        const [,date,,value] = label.split(" ");
        await checkExtreme(id,date,value);
      }
    }
    assert.equal(await page.locator("#returns-chart").evaluate((chart)=>
      [...chart.childNodes].some((node)=>node.nodeType===3&&node.textContent.trim())),false);
    assert.match(await page.locator("#returns-source").innerText(),/基金净值来源.*最新确认/);
    assert.ok(page.url().endsWith("/funds.html?fund=000001"));
    const benchmarkCard = page.locator(".fund-identity .fund-benchmark");
    await benchmarkCard.getByRole("heading",{name:"业绩比较基准"}).waitFor();
    assert.ok((await benchmarkCard.boundingBox()).y < (await page.locator("#core-metrics").boundingBox()).y);
    const dataPanel = page.locator("#fund-detail > section:last-child");
    assert.equal(await dataPanel.getAttribute("id"),"fund-data-panel");
    assert.match(await dataPanel.locator("#fund-source").innerText(),/合成界面测试/);
    await dataPanel.locator("#fund-freshness").waitFor();
    await dataPanel.getByText("导入该基金数据",{exact:true}).waitFor();
    assert.equal(await page.locator("#detail-status").isVisible(),false);
    assert.equal(await page.locator("#core-metrics article").count(),5);
    assert.match(await page.locator("#risk-reference-note").innerText(),/2\.5%.*252.*不构成投资建议/);
    const sharpeCard = page.locator('[data-metric="sharpe"]');
    assert.notEqual(await sharpeCard.locator(".metric-result .risk-rating").innerText(),"");
    await sharpeCard.locator("summary").click();
    assert.match(await sharpeCard.locator(".risk-metric-help p").innerText(),/日参考收益率.*√252/);
    assert.equal(await sharpeCard.locator(".risk-rating-ranges dd:visible").count(),7);
    await sharpeCard.locator("summary").click();
    for (const id of ["volatility","sortino"]) {
      const card = page.locator(`[data-metric="${id}"]`);
      await card.locator(".metric-result .risk-rating").waitFor();
      await card.locator("summary").click();
      assert.equal(await card.locator(".risk-rating-ranges dd:visible").count(),id==="sortino" ? 6 : 7);
      await card.locator("summary").click();
    }
    const grid = await page.locator("#core-metrics").evaluate((el)=>getComputedStyle(el).gridTemplateColumns.split(" ").length);
    assert.equal(grid,mobile ? 2 : 3);
    const detail=page.locator("#fund-missing-facts");
    assert.equal(await detail.isVisible(),mobile);
    assert.ok(await page.locator("#fund-more dt.fact-missing").count());
    if (mobile) {
      assert.equal(await page.locator("#fund-more dt.fact-missing:visible").count(),0);
      assert.ok(await page.locator("#fund-more dd:not(.fact-missing):visible").count());
      await detail.locator("summary").click();
      assert.deepEqual(await detail.locator("dt:visible").allTextContents(),
        await page.locator("#fund-more dt.fact-missing").allTextContents());
      await detail.locator("summary").click();
    } else {
      assert.ok(await page.locator("#fund-more dt.fact-missing:visible").count());
    }
    const nav = await page.locator("#fund-nav").innerText();
    const value = page.locator("[data-metric='return'] strong");
    const initial = await value.innerText();
    await page.getByRole("button",{name:"全部历史",exact:true}).click();
    await page.getByText(`图表视窗 ${first.inception} 至 ${first.rows.at(-1).date}`,{exact:true}).waitFor();
    await page.getByRole("button",{name:"近3年",exact:true}).click();
    assert.notEqual(initial,await value.innerText());
    assert.equal(await page.locator("#fund-nav").innerText(),nav);
    const threeYearExtrema = await extrema();
    assert.notDeepEqual(threeYearExtrema,oneYearExtrema);
    const stats = await page.locator("#core-metrics").innerText();
    if (!mobile) {
      const bound=await page.locator("#returns-chart").boundingBox();
      await page.mouse.move(bound.x+bound.width/2,bound.y+100);
      await page.mouse.wheel(0,-300);
      await page.mouse.move(bound.x+bound.width/2,bound.y+100);
      assert.equal(await page.locator("#core-metrics").innerText(),stats);
      assert.deepEqual(await extrema(),threeYearExtrema);
      const viewport = await page.evaluate(async ()=>{
        const scale = window.fundChart().timeScale();
        const full = scale.getVisibleLogicalRange();
        scale.setVisibleLogicalRange({from:Math.floor((full.from+full.to)/2),to:Math.floor(full.to)-20});
        await new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return scale.getVisibleLogicalRange();
      });
      await page.locator("#nav-raw").click();
      await page.waitForFunction(({from,to})=>{
        const next=window.fundChart().timeScale().getVisibleLogicalRange();
        return Math.abs(next.from-from)<0.01 && Math.abs(next.to-to)<0.01;
      },viewport);
      assert.equal(await page.locator("#nav-axis-label").textContent(),"左轴 · 原始单位净值");
      await page.locator("#nav-adjusted").click();
    }
    assert.equal(await page.locator("#benchmark-disclosure").innerText(),"合成比较基准");
    assert.equal(await page.locator("#benchmark-source [data-date-kind=effective]").textContent(),first.inception);
    assert.match(await page.locator("#benchmark-source").innerText(),/披露日期 未披露/);
    assert.equal(await page.locator("#benchmark-validity").innerText(),"当前有效性待核实");
    assert.equal(await page.getByRole("heading",{name:"强关联板块指数分析"}).count(),0);
    assert.equal(await page.locator("#benchmark-line").count(),0);
    assert.equal(await page.getByText("超额收益",{exact:true}).count(),0);
    assert.notEqual(await page.locator("[data-metric='sharpe'] strong").innerText(),"—");
    await page.getByRole("button",{name:"自定义",exact:true}).click();
    await page.locator("#fund-start").fill("2026-09-01");
    await page.locator("#fund-end").fill("2026-10-20");
    await page.getByRole("button",{name:"应用区间"}).click();
    assert.match(await page.locator("#range-status").innerText(),/2026-09-01 至 2026-10-20/);
    assert.equal(await page.locator("[data-metric='excess']").count(),0);
    await page.locator("#fund-start").fill("2026-11-01");
    await page.getByRole("button",{name:"应用区间"}).click();
    assert.match(await page.locator("#range-status").innerText(),/开始日期不能晚于结束日期/);
    assert.equal(await value.innerText(),"—");
    assert.equal(await sharpeCard.locator("strong").innerText(),"—");
    assert.equal(await sharpeCard.locator(".metric-result .risk-rating").count(),0);
    assert.deepEqual(await extrema(),[]);
    await page.getByRole("button",{name:"近1年",exact:true}).click();
    assert.equal(await value.innerText(),initial);
    assert.deepEqual(await extrema(),oneYearExtrema);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
    await page.screenshot({path:path.join(output,`funds-detail-${width}.png`),fullPage:true});
    await page.locator("#detail-import").setInputFiles({name:"test-fund-bundle.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify(fixtureBundle()))});
    await dataPanel.getByText("已载入 000001。",{exact:true}).waitFor();
    await page.locator("#nav-raw").click();
    assert.match(await page.locator("#nav-basis").innerText(),/原始单位净值/);
    assert.equal(await page.locator("#sector-chart").count(),0);
    const levels = [["2024-02-01",1],["2024-02-02",.5099],["2024-02-05",.66],
      ["2024-02-06",null],["2024-02-07",null],["2024-02-08",null],["2024-02-09",.70],
      ["2025-07-30",1.2],["2026-02-02",1.8],["2026-06-30",2.555],["2026-11-20",1.2429]];
    const segmented = {...first,rows:levels.map(([date,level])=>({date,
      unit_nav:level??.72,return_index:level,return_issue:level==null?"unrecognized_event":null}))};
    await page.locator("#detail-import").setInputFiles({name:"segmented-nav.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify(segmented))});
    await dataPanel.getByText("已载入 000001。",{exact:true}).waitFor();
    await checkExtreme("returns-chart","2026-06-30","2.5550");
    await page.getByRole("button",{name:"全部历史",exact:true}).click();
    await checkExtreme("returns-chart","2026-06-30","2.5550");
    await checkExtreme("returns-chart","2024-02-02","0.5099");
    assert.match(await page.locator("#returns-unavailable").textContent(),/暂无可计算的累计收益率/);
    const gap = {...segmented,rows:segmented.rows.map((row,index)=>index===levels.length-1
      ? {...row,return_index:null,return_issue:"unrecognized_event"} : row)};
    await page.locator("#detail-import").setInputFiles({name:"missing-latest-return.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify(gap))});
    await page.locator("#fund-latest-change").getByText("—",{exact:true}).waitFor();
    assert.equal(await page.locator("#fund-nav").textContent(),"1.2429");
    await page.getByRole("link",{name:"返回基金列表"}).click();
    assert.equal(await change(long).textContent(),"—");
    await page.getByRole("link",{name:second.name}).click();
    assert.equal(await page.locator("#fund-latest-change").textContent(),"-0.11%");
    assert.equal(await page.locator("#benchmark-disclosure").innerText(),"业绩比较基准暂未核实");
    assert.equal(await page.locator("[data-metric='sharpe'] strong").innerText(),"—");
    assert.equal(await page.locator("[data-metric='excess']").count(),0);
    assert.match(await page.locator("#holdings-data").innerText(),/暂无/);
    await page.getByRole("link",{name:"返回基金列表"}).click();
    await page.waitForURL(origin+"funds.html");
    await page.reload();
    await page.getByRole("link",{name:first.name}).waitFor();
    assert.equal(await page.getByRole("columnheader",{name:"来源"}).count(),0);
    assert.equal(await page.getByRole("button",{name:"取消自选 000001"}).count(),1);
    await page.getByRole("link",{name:"场内 ETF"}).click();
    assert.match(await page.locator("main").innerText(),/尚未接入/);
    assert.deepEqual(errors,[]);
    await context.close();
    report.viewports.push({width,height,pass:true});
  }
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const service = "https://snapshot.test";
  const {analysis_model_version:model} = JSON.parse(await readFile(path.join(site,"build-info.json"),"utf8"));
  await context.route(origin+"funds.html**",(route)=>route.fulfill({contentType:"text/html",
    body:file.replace("<html ",`<html data-analysis-origin="${service}" `)}));
  const requests = [];
  let failedHistoryCode = null;
  let updatedHistoryCode = null;
  // Give the browser an explicit HTTP outage. An aborted CORS fetch triggers
  // the sandbox script fallback, whose requests can escape this test fixture.
  await context.route("https://fund.eastmoney.com/**",(route)=>route.fulfill({
    status:503,headers:{"Access-Control-Allow-Origin":"*"},body:"NAV fixture unavailable",
  }));
  await context.route(service+"/api/analysis**",(route)=>{
    const {searchParams:query} = new URL(route.request().url());
    const symbol = query.get("symbol");
    const category = query.get("category");
    requests.push([symbol,category]);
    if (symbol===failedHistoryCode) return route.fulfill({status:503,headers:{"Access-Control-Allow-Origin":"*"}});
    const fund = {...first,code:symbol,synthetic:false,valuation_frequency:null};
    if (symbol===updatedHistoryCode) {
      const last = fund.rows.at(-1);
      fund.rows = [...fund.rows,{...last,date:"2026-11-23",unit_nav:last.unit_nav*1.01,return_index:last.return_index*1.01}];
      fund.source = {...fund.source,retrieved_at:"2026-11-23T12:00:00Z"};
    }
    const data = {snapshot_id:"11111111-1111-4111-8111-111111111111",asset_type:"fund",symbol,
      status:"partial",model_version:model,schema_version:1,data_as_of:fund.rows.at(-1).date,
      expires_at:new Date(Date.now()+60_000).toISOString()};
    if (category === "page") {
      const normalized = normalizeFund(fund);
      const range = selectWindow(normalized,periodStart(data.data_as_of,"1y"),data.data_as_of);
      const returns = Object.fromEntries(PERIODS.map(([id])=>[id,periodReturn(normalized,id)]));
      Object.assign(data,{detail_status:"available",data:{fund,risk:{reference:FUND_RISK_REFERENCE,returns,windows:{"1y":{...range,
        ...analyzePerformance(normalized,range)}}}}});
    }
    return route.fulfill({json:data,headers:{"Access-Control-Allow-Origin":"*"}});
  });
  const valuationRequests = [];
  const failedProviders = new Set();
  let staleQuotes = false;
  let delaySina = null;
  let relaySina = false;
  const relayRequests = [];
  await context.route(service+"/api/fund-valuation**",(route)=>{
    const {searchParams} = new URL(route.request().url());
    const symbol = searchParams.get("symbol"), provider = searchParams.get("provider");
    const relay = relaySina && provider==="sina";
    if (relay) relayRequests.push(symbol);
    return route.fulfill({status:relay ? 200 : 502,headers:{"Access-Control-Allow-Origin":"*"},
      json:{symbol,provider,values:[{id:"sina_ds3",value:2.51,change:1.5,updatedAt:"2026-11-26 11:33:00"}]}});
  });
  await context.route("https://fundcomapi.tiantianfunds.com/**",(route)=>{
    const code = new URL(route.request().url()).searchParams.get("FCODES");
    valuationRequests.push(["eastmoney",code]);
    return route.fulfill({status:failedProviders.has("eastmoney") ? 503 : 200,headers:{"Access-Control-Allow-Origin":"*"},
      json:{success:true,data:code==="014194" ? [{FCODE:code,GSZ:1.2297,GSZZL:-1.06,GZTIME:"2026-11-26 11:30"}] : []}});
  });
  fixtureSina = (query,response)=>{
    const code = query.get("symbol");
    valuationRequests.push(["sina",code]);
    const price = code==="018993" ? 2.4485 : 2.9550;
    const payload = {result:{status:{code:0},data:{symbol:code,networth:[{
      pre_date:staleQuotes ? "2026-11-25" : "2026-11-26",min_time:"11:33:00",
      pre_nav:price,growthrate:code==="110022" ? null : 0.011762,pre_nav2:price+0.0198,growthrate2:0.01996,
    }]}}};
    const failed = failedProviders.has("sina");
    const send = ()=>response.writeHead(failed ? 503 : 200,{"Content-Type":"application/json"}).end(JSON.stringify(payload));
    if (delaySina) return void delaySina.then(send);
    return send();
  };
  const estimateScript = await readFile(path.join(site,"funds/valuation.mjs"),"utf8");
  // The live browser suite exercises the real JSONP sandbox; the clock test uses an exact local source.
  await context.route(origin+"funds/valuation.mjs",(route)=>route.fulfill({contentType:"text/javascript",
    body:estimateScript.replace("const data = await readSinaValuation(url.href,signal);",
      'const data = await fetch("/__fixture-sina"+url.search,{signal}).then((response)=>{if (!response.ok) throw new Error("fixture outage"); return response.json();});')}));
  await context.addInitScript(()=>{
    Object.defineProperty(document,"hidden",{get:()=>window.fixtureHidden===true});
  });
  const page = await context.newPage();
  await page.clock.install({time:new Date("2026-11-26T04:25:00Z")});
  const navigate = (code)=>page.evaluate((symbol)=>{
    history.pushState(null,"",`?fund=${symbol}`);
    dispatchEvent(new PopStateEvent("popstate"));
  },code);
  const expectedEstimates = {
    "014194":[["fundgz","估值1","-1.06%"],["sina_ds2","估值2","+1.18%"],["sina_ds3","估值3","+2.00%"]],
    "018993":[["sina_ds2","估值2","+1.18%"],["sina_ds3","估值3","+2.00%"]],
    "110022":[["sina_ds3","估值3","+2.00%"]],
  };
  const renderedEstimates = () => page.locator("#valuation-quotes article").evaluateAll((items)=>items.map((item)=>[
    item.dataset.valuationSource,...Array.from(item.children,(child)=>child.textContent),
  ]));
  for (const [code,[formula,since,source]] of Object.entries(expectedDisclosures)) {
    let resumeSina;
    if (code==="014194") delaySina = new Promise((resolve)=>{resumeSina=resolve;});
    if (page.url()==="about:blank") await page.goto(origin+"funds.html?fund="+code);
    else await navigate(code);
    await page.locator("#fund-source").getByText(/共享快照/).waitFor();
    assert.equal(await page.locator("#benchmark-disclosure").innerText(),formula);
    assert.equal(await page.locator("#benchmark-source [data-date-kind=effective]").textContent(),since);
    assert.equal(await page.locator("#benchmark-source a").last().getAttribute("href"),source);
    assert.equal(await page.locator("#tracking-index").isVisible(),code==="014194");
    if (code==="014194") assert.equal(await page.locator("#tracking-index").innerText(),"跟踪指数 · 中证芯片产业指数");
    assert.equal(await page.getByRole("heading",{name:"强关联板块指数分析"}).count(),0);
    assert.equal(await page.locator("#benchmark-source [data-date-kind=published]").textContent(),
      code==="018993" ? "2026-10-20" : "2026-10-27");
    assert.equal(await page.locator("#benchmark-validity").isVisible(),false);
    const estimates = page.locator("#valuation-quotes article");
    await estimates.first().waitFor({timeout:18_000}).catch(async (error)=>{
      throw new Error(`${code} · ${await page.locator("#valuation-status").innerText()} · ${JSON.stringify(valuationRequests)}`,{cause:error});
    });
    if (resumeSina) {
      assert.deepEqual(await renderedEstimates(),[expectedEstimates[code][0]]);
      await page.getByText("正在更新估值…",{exact:true}).waitFor();
      resumeSina();
      delaySina = null;
    }
    await page.locator("#valuation-refresh:enabled").waitFor();
    assert.deepEqual(await renderedEstimates(),expectedEstimates[code]);
    if (code==="014194") {
      failedProviders.add("sina");
      await page.getByRole("button",{name:"刷新估值"}).click();
      await page.getByText("部分估值来源更新失败 · 保留上次成功估值",{exact:true}).waitFor();
      assert.deepEqual(await renderedEstimates(),expectedEstimates[code]);
      failedProviders.clear();
    }
    assert.equal(await page.locator("#fund-nav").innerText(),first.rows.at(-1).unit_nav.toFixed(4));
  }
  assert.deepEqual(requests,Object.keys(expectedDisclosures).flatMap((code)=>[[code,null],[code,"page"]]));
  const quote = page.locator("#valuation-quotes article").first();
  const previous = await quote.innerText();
  const currentCode = "018993";
  const navCount = requests.length;
  let valuationCount = valuationRequests.length;
  await page.clock.fastForward(60_000);
  await page.waitForFunction(()=>!document.getElementById("valuation-refresh").disabled);
  assert.deepEqual(valuationRequests.slice(valuationCount).sort(),[["eastmoney",currentCode],["sina",currentCode]]);

  valuationCount = valuationRequests.length;
  await page.evaluate(()=>{
    window.fixtureHidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(120_000);
  assert.equal(valuationRequests.length,valuationCount);
  await page.evaluate(()=>{
    window.fixtureHidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(()=>!document.getElementById("valuation-refresh").disabled);
  assert.deepEqual(valuationRequests.slice(valuationCount).sort(),[["eastmoney",currentCode],["sina",currentCode]]);

  failedProviders.add("eastmoney");
  await page.getByRole("button",{name:"刷新估值"}).click();
  await page.getByText("部分估值来源更新失败",{exact:true}).waitFor();
  assert.deepEqual(await renderedEstimates(),expectedEstimates[currentCode]);
  failedProviders.clear();

  valuationCount = valuationRequests.length;
  await page.getByRole("button",{name:"刷新估值"}).click();
  await page.locator("#valuation-refresh:enabled").waitFor();
  assert.deepEqual(valuationRequests.slice(valuationCount).sort(),[
    ["eastmoney",currentCode],["sina",currentCode],
  ]);
  assert.deepEqual(await renderedEstimates(),expectedEstimates[currentCode]);
  assert.equal(await page.locator("#valuation-status").isVisible(),false);

  relaySina = true;
  valuationCount = valuationRequests.length;
  await page.getByRole("button",{name:"刷新估值"}).click();
  await page.locator("#valuation-refresh:enabled").waitFor();
  assert.deepEqual(relayRequests,[currentCode]);
  assert.deepEqual(valuationRequests.slice(valuationCount),[["eastmoney",currentCode]]);
  assert.deepEqual(await renderedEstimates(),[["sina_ds3","估值3","+1.50%"]]);
  relaySina = false;
  await page.getByRole("button",{name:"刷新估值"}).click();
  await page.locator("#valuation-refresh:enabled").waitFor();

  failedProviders.add("eastmoney");
  failedProviders.add("sina");
  await page.getByRole("button",{name:"刷新估值"}).click();
  await page.getByText("更新失败 · 保留上次成功估值",{exact:true}).waitFor();
  assert.equal(await quote.innerText(),previous);
  failedProviders.clear();
  staleQuotes = true;
  await page.getByRole("button",{name:"刷新估值"}).click();
  await page.getByText("暂无当日估值",{exact:true}).waitFor();
  assert.equal(await page.locator("#valuation-quotes article").count(),0);
  assert.equal(requests.length,navCount);
  await navigate("003095");
  await page.getByText("历史基准披露",{exact:true}).click();
  const old = page.locator("#benchmark-history-list li").first();
  assert.match(await old.innerText(),/65%.*35%/);
  assert.equal(await old.locator("[data-date-kind=published]").textContent(),"2026-10-27");
  assert.equal(await old.locator("[data-date-kind=effective]").textContent(),"2026-07-01");
  assert.equal(await old.locator("a").count(),1);

  const listHistoryLoads = requests.length;
  await page.evaluate(()=>{
    const key = "stock-data-center.off-market-funds.v1";
    const saved = JSON.parse(localStorage.getItem(key));
    saved.list.push({code:"019830",name:"华夏数字产业混合C",category:"mixed"});
    localStorage.setItem(key,JSON.stringify(saved));
  });
  staleQuotes = false;
  failedHistoryCode = "003095";
  await page.goto(origin+"funds.html");
  const table = page.locator("#fund-table");
  const savedFund = table.locator('tr[data-fund-code="018993"]');
  await savedFund.locator('[data-estimate="sina_ds3"]').getByText("+2.00%",{exact:true}).waitFor();
  const headings = await table.locator("th").allTextContents();
  const navColumn = headings.indexOf("最新单位净值");
  assert.deepEqual(headings.slice(navColumn-4,navColumn),["估值1","估值2","估值3","最新涨幅"]);
  assert.deepEqual(await savedFund.locator("td[data-estimate]").allTextContents(),["—","+1.18%","+2.00%"]);
  const checkedCodes = ["019830","014194","018993","110022"];
  const normalized = normalizeFund(first);
  for (const code of checkedCodes) {
    const row = table.locator(`tr[data-fund-code="${code}"]`);
    await row.locator('[data-column="nav"]').getByText(first.rows.at(-1).unit_nav.toFixed(4),{exact:true}).waitFor();
    assert.equal(await row.locator('[data-column="latest-change"]').textContent(),"+0.21%");
    assert.equal(await row.locator('[data-column="date"]').textContent(),first.rows.at(-1).date);
    for (const [id] of PERIODS) {
      const {value} = periodReturn(normalized,id);
      assert.equal(await row.locator(`[data-column="${id}"]`).textContent(),value==null ? "—" : (100*value).toFixed(2)+"%");
    }
  }
  const failedRow = table.locator('tr[data-fund-code="003095"]');
  await failedRow.locator('[data-column="nav"]').getByText("载入失败",{exact:true}).waitFor();
  assert.deepEqual(requests.slice(listHistoryLoads).sort(),[
    ...checkedCodes.flatMap((code)=>[[code,null],[code,"page"]]),["003095",null],
  ].sort());
  const afterListLoads = requests.length;
  await table.getByRole("button",{name:"估值1",exact:true}).click();
  assert.equal(await table.locator("tbody tr").first().getAttribute("data-fund-code"),"014194");
  staleQuotes = true;
  await page.clock.fastForward(60_000);
  await savedFund.locator('[data-estimate="sina_ds3"]').getByText("—",{exact:true}).waitFor();
  assert.equal(requests.length,afterListLoads);
  failedHistoryCode = null;
  await failedRow.getByRole("button",{name:"载入 003095 的净值"}).click();
  await failedRow.locator('[data-column="nav"]').getByText(first.rows.at(-1).unit_nav.toFixed(4),{exact:true}).waitFor();
  assert.deepEqual(requests.slice(afterListLoads),[["003095",null],["003095","page"]]);
  const updatedRow = table.locator('tr[data-fund-code="014194"]');
  await updatedRow.getByRole("button",{name:"加入自选 014194"}).click();
  await savedFund.getByRole("button",{name:"加入自选 018993"}).click();
  await page.getByRole("button",{name:"自选基金",exact:true}).click();
  assert.equal(await table.locator("tbody tr").count(),2);
  const beforeRefresh = requests.length;
  updatedHistoryCode = "014194";
  failedHistoryCode = "018993";
  await page.getByRole("button",{name:"刷新数据",exact:true}).click();
  await page.getByText("净值查询完成，018993 更新失败，保留已有数据。",{exact:true}).waitFor();
  assert.deepEqual(requests.slice(beforeRefresh).sort(),[["014194",null],["014194","page"],["018993",null]].sort());
  assert.equal(await updatedRow.locator('[data-column="date"]').textContent(),"2026-11-23");
  assert.equal(await updatedRow.locator('[data-column="latest-change"]').textContent(),"+1.00%");
  assert.equal(await savedFund.locator('[data-column="date"]').textContent(),first.rows.at(-1).date);
  assert.equal(await savedFund.locator('[data-column="latest-change"]').textContent(),"+0.21%");
  assert.equal(await page.getByRole("button",{name:"刷新数据",exact:true}).isEnabled(),true);
  report.valuation = {fixedLabels:true,listColumns:true,automatic:true,background:true,manual:true,retainsLastQuote:true,
    listReloadConfirmedNav:true,listNavRetry:true,listRefresh:true,historyLoadsDuringRefresh:0};
  await context.close();

  const homeScreen = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await homeScreen.addInitScript(() => {
    Object.defineProperty(navigator,"standalone",{value:true});
    const key="stock-data-center.off-market-funds.v1";
    if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({
      libraryLinked:true,
      list:[{code:"018993",name:"本机基金",category:"mixed",favorite:true}],
      cachedCloudList:[{code:"018993",favorite:false},{code:"014194",favorite:false}],
    }));
  });
  let cloudRequests=0;
  await homeScreen.route(/^https:\/\//,(route)=>{
    if (new URL(route.request().url()).hostname==="sdc-fund-portfolio.finalnoodle2.chatgpt.site") cloudRequests++;
    return route.abort();
  });
  const shortcut=await homeScreen.newPage();
  await shortcut.goto(origin+"funds.html");
  assert.equal(await shortcut.locator('tr[data-fund-code]').count(),2);
  assert.equal(await shortcut.getByText("连接云端清单",{exact:true}).count(),0);
  await shortcut.getByRole("button",{name:"自选基金",exact:true}).click();
  assert.equal(await shortcut.locator('tr[data-fund-code="018993"]').count(),1);
  assert.equal(await shortcut.locator('tr[data-fund-code="014194"]').count(),0);
  await shortcut.getByRole("button",{name:"全部基金",exact:true}).click();
  await shortcut.getByRole("button",{name:"加入自选 014194",exact:true}).click();
  await shortcut.reload();
  await shortcut.getByRole("button",{name:"自选基金",exact:true}).click();
  assert.equal(await shortcut.locator('tr[data-fund-code]').count(),2);
  const localState=await shortcut.evaluate(()=>JSON.parse(localStorage.getItem("stock-data-center.off-market-funds.v1")));
  assert.equal(Object.hasOwn(localState,"cachedCloudList"),false);
  assert.equal(cloudRequests,0);
  await homeScreen.close();
  report.homeScreenLocalList={localFavoritesPersist:true,migratesLocalCache:true,cloudRequests};
} finally {
  await browser.close();
  await new Promise((resolve)=>server.close(resolve));
}
await writeFile(path.join(output,"funds-browser-report.json"),JSON.stringify(report,null,2)+"\n");
console.log("Fund Pages desktop and mobile checks passed");
