import { validDate } from "../engine.mjs";
import { eastmoneyURL, fetchTencent } from "../providers.mjs";
import { marketClock } from "../timeframes.mjs";
import { shanghaiToday } from "./data.mjs";
import { eastmoneyIndexHosts, fetchMarketQuotes, fetchRelayIndexHistory, readIndexSnapshot } from "./market-quotes.mjs?v=sector-refresh-1";
import { commonIndexes as common, defaultMarketIndexes, marketIndexStorageKey as storageKey,
  marketIndexesChanged, readStoredMarketIndexes, visibleIndexCount as limit } from "./market-index-selection.mjs";

const {analysisOrigin,portfolioApp}=document.documentElement.dataset;
const relayOrigin=portfolioApp==="true" ? location.origin : analysisOrigin;

const price = new Intl.NumberFormat("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2});
const signed = new Intl.NumberFormat("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:"exceptZero"});
const $ = (id) => document.getElementById(id);
const board = $("market-indexes"), more = $("market-indexes-more"), expand = $("index-expand");
const picker = $("index-picker"), toggle = $("index-search-toggle"), input = $("index-term");
const results = $("index-options"), status = $("index-search-status");
const quotes = new Map();
const liveQuotes = new Map(), failedQuotes = new Set();
let snapshotQuotes = new Map(), snapshotRequest, snapshotLoaded = false;
const interval = 60_000;
const quoteStatus = $("index-quote-status");
const refreshButton = $("index-refresh"), refreshStatus = $("index-refresh-status");
let calendar, timer, pending;
let directory, expanded = false, searchVersion = 0;
const historyPending = new Map(), historyAttempt = new Map();
const historyRetryMs = 5 * 60_000;
// Exact Tencent code/name identities verified by provider probe 48511527330.
const verifiedTencentSectorNames = new Map([["0.399262","数字经济"],["0.980017","国证芯片"],["0.980022","机器人产业"]]);

function selectedIndexes() {
  try {
    return readStoredMarketIndexes(localStorage.getItem(storageKey)) ?? defaultMarketIndexes();
  } catch {}
  return defaultMarketIndexes();
}
let selected = selectedIndexes();

async function readJSON(url,cache="default") {
  const response = await fetch(url,{credentials:"omit",cache,signal:AbortSignal.timeout(7000)});
  if (!response.ok) throw new Error("指数数据暂不可用");
  return response.json();
}

async function loadIndex(id) {
  const lastDate=(history)=>[history?.intraday?.date??"",history?.rows.at(-1)?.date??""].sort().at(-1);
  let best=relayOrigin ? await fetchRelayIndexHistory(relayOrigin,id).catch(()=>null) : null;
  const dataDate=marketClock(calendar).dataDate??shanghaiToday();
  if (lastDate(best)>=dataDate) return best;
  const [market, code] = id.split(".");
  const instrument = {market:market==="1" ? "sh" : "sz",code,kind:"index"};
  const end = shanghaiToday();
  const start = new Date(Date.parse(end)-40*86_400_000).toISOString().slice(0,10);
  try {
    const url = new URL(eastmoneyURL(instrument,start,end));
    url.searchParams.set("secid",id);
    url.searchParams.set("lmt","40");
    const rows = await Promise.any(eastmoneyIndexHosts.map(async (host) => {
      const {data} = await readJSON(new URL(url.pathname+url.search,host),"no-store");
      if (data?.code !== code || data.market !== Number(market) || !data.klines?.length)
        throw new Error("指数行情缺失");
      return data.klines.map((line) => {
        const [rawDate,,rawClose] = line.split(",");
        const date = validDate(rawDate), close = Number(rawClose);
        if (date < start || date > end || !Number.isFinite(close) || close <= 0)
          throw new Error("指数行情有误");
        return {date,close};
      }).sort((a,b) => a.date.localeCompare(b.date));
    }));
    const history={rows,source:"东方财富"};
    if (lastDate(history)>lastDate(best)) best=history;
  } catch {}
  if (lastDate(best)<dataDate && (/^(?:1\.000|0\.399)\d{3}$/.test(id) || verifiedTencentSectorNames.has(id))) {
    const expectedName=verifiedTencentSectorNames.get(id);
    const read=async url=>{
      const payload=await readJSON(url,"no-store");
      if (expectedName) {
        const key=instrument.market+instrument.code;
        const identity=payload?.data?.[key]?.qt?.[key];
        if (!Array.isArray(identity) || identity[1]!==expectedName || identity[2]!==instrument.code)
          throw new Error("腾讯指数身份未验证");
      }
      return payload;
    };
    const rows=await fetchTencent(instrument,start,end,read).catch(()=>[]);
    const history={rows,source:"腾讯财经"};
    if (lastDate(history)>lastDate(best)) best=history;
  }
  return best;
}

function trend(rows,positive) {
  const canvas=document.createElement("canvas");
  canvas.width=232;
  canvas.height=40;
  canvas.setAttribute("aria-hidden","true");
  const context=canvas.getContext("2d"), prices=rows.map(({close})=>close);
  if (!context || prices.length<2) return canvas;
  const min=Math.min(...prices),range=Math.max(...prices)-min;
  const css=getComputedStyle(board);
  context.strokeStyle=css.getPropertyValue(positive?"--rise":"--fall").trim();
  context.lineWidth=2;
  context.lineJoin="round";
  context.lineCap="round";
  context.beginPath();
  prices.forEach((value,index)=>{
    const x=2+228*index/(prices.length-1), y=range ? 36-32*(value-min)/range : 20;
    if (index) context.lineTo(x,y);
    else context.moveTo(x,y);
  });
  context.stroke();
  return canvas;
}
function node(type,text,className) {
  const element=document.createElement(type);
  if (text!==null) element.textContent=text;
  if (className) element.className=className;
  return element;
}
function cardQuote(id) {
  const quote = quotes.get(id);
  const rows = quote?.rows??[];
  const daily = rows.at(-1), intraday = liveQuotes.get(id);
  const minute = quote?.intraday;
  const snapshot = snapshotQuotes.get(id);
  const timestampKey = (item) => item ? item.date+item.time : "";
  const current = timestampKey(intraday)>=timestampKey(minute) ? intraday : minute;
  const newest = timestampKey(snapshot)>timestampKey(current) ? snapshot : current;
  const live = newest && (!daily || newest.date>=daily.date) ? newest : null;
  return {quote,rows,daily,minute,live,latest:live??daily};
}

function renderQuote(element,id) {
  const {quote,rows,daily,minute,live,latest}=cardQuote(id);
  if (!latest) {
    element.replaceChildren(node("p",quote===null || failedQuotes.has(id)?"行情暂不可用":"载入中…","fund-note"));
    return;
  }
  element.replaceChildren(node("strong",price.format(latest.close)));
  const reference = live?.previousClose??rows.at(-2)?.close;
  if (reference>0) {
    const change = latest.close-reference;
    const tone = change>0 ? "fund-positive" : change<0 ? "fund-negative" : "";
    const minuteCurve = minute?.trend.length>1 && minute.date===latest.date;
    const curve = minuteCurve ? [...minute.trend.slice(0,-1),latest] :
      live ? [...rows.filter(({date})=>date<live.date),live].slice(-16) : rows.slice(-16);
    element.append(node("p",signed.format(change)+" · "+signed.format(100*change/reference)+"%",tone));
    if (curve.length>1) {
      const canvas=trend(curve,change>=0);
      canvas.title=minuteCurve ? "最近交易日分时走势" : "近期日线走势";
      element.append(canvas);
    }
  }
  const clock = marketClock(calendar);
  const expired = Boolean(clock.dataDate && clock.dataDate>latest.date);
  const delayed = !live?.snapshot && (failedQuotes.has(id) || expired ||
    (clock.phase==="trading" && (!live || Date.now()-(live.asOf??Date.parse(`${live.date}T${live.time}:00+08:00`))>180_000)));
  const timestamp = live ? `${live.date} ${live.time} · 东方财富` : `${daily.date} · ${quote.source}日线`;
  element.append(node("small",timestamp+(expired?" · 数据过期":live?.snapshot?" · 最近快照":delayed?" · 待更新":"")));
}

function updateCard(id) {
  const element=document.querySelector(`[data-index-quote="${id}"]`);
  if (element) renderQuote(element,id);
}

function card({id,name}) {
  const article = node("article",null,"market-index");
  const heading = node("div",null,"market-index-heading");
  const remove = node("button","×","market-index-remove");
  remove.type = "button";
  remove.setAttribute("aria-label","移除 "+name);
  remove.addEventListener("click",() => {
    selected = selected.filter((item) => item.id !== id);
    saveSelection();
    toggle.focus({preventScroll:true});
    if (!picker.hidden) void search();
  });
  heading.append(node("h3",name),remove);
  const quote = node("div",null);
  quote.dataset.indexQuote = id;
  renderQuote(quote,id);
  article.append(heading,quote);
  return article;
}

function visibleIndexes() {
  return expanded ? selected : selected.slice(0,limit);
}
function render() {
  const remaining = Math.max(0,selected.length-limit);
  if (!remaining) expanded = false;
  board.replaceChildren(...selected.slice(0,limit).map(card));
  if (!selected.length) board.append(node("p","点击「添加指数」选择想关注的指数。","fund-note"));
  more.replaceChildren(...(expanded ? selected.slice(limit).map(card) : []));
  more.hidden = !expanded;
  expand.hidden = !remaining;
  expand.setAttribute("aria-expanded",String(expanded));
  expand.textContent = expanded ? "收起其余指数" : `展开其余 ${remaining} 个指数`;
}

function refreshHistory(id, force=false) {
  if (historyPending.has(id)) return historyPending.get(id);
  const now=Date.now(), target=marketClock(calendar,now).dataDate??shanghaiToday();
  const old=quotes.get(id);
  const oldDate=[old?.intraday?.date??"",old?.rows.at(-1)?.date??""].sort().at(-1);
  if (!force && (oldDate>=target || now-(historyAttempt.get(id)??0)<historyRetryMs)) return;
  historyAttempt.set(id,now);
  const task=loadIndex(id).catch(()=>null).then(next=>{
    const nextDate=[next?.intraday?.date??"",next?.rows.at(-1)?.date??""].sort().at(-1);
    if (!old || nextDate>=oldDate && next) quotes.set(id,next);
    updateCard(id);
  }).finally(()=>historyPending.delete(id));
  historyPending.set(id,task);
  return task;
}

function refreshSnapshot(force=false) {
  if (!analysisOrigin || portfolioApp==="true") return;
  if (snapshotRequest) return snapshotRequest;
  if (snapshotLoaded && !force) return;
  const url=new URL("./market-index-snapshot.json",import.meta.url);
  if (force) url.searchParams.set("refresh",String(Date.now()));
  snapshotRequest=readJSON(url,"no-store")
    .then((data)=>{
      for (const [id,value] of readIndexSnapshot(data)) {
        if (value.asOf>=(snapshotQuotes.get(id)?.asOf??0)) snapshotQuotes.set(id,value);
      }
      snapshotLoaded=true;
      for (const {id} of visibleIndexes()) updateCard(id);
    }).catch(()=>{}).finally(()=>{snapshotRequest=null;});
  return snapshotRequest;
}

function refresh() {
  render();
  void refreshSnapshot();
  quoteLoop();
}

function updateQuotes(ids) {
  if (!ids.length) return;
  if (pending) {
    const remaining=ids.filter((id)=>!pending.ids.has(id));
    return remaining.length ? pending.task.then(()=>updateQuotes(remaining)) : pending.task;
  }
  const now=Date.now();
  const task=fetchMarketQuotes(ids,now,fetch,relayOrigin,marketClock(calendar,now).dataDate??undefined).catch(()=>new Map())
    .then((latest)=>{
      for (const id of ids) {
        const current=latest.get(id);
        if (current && (liveQuotes.get(id)?.asOf??0)<=current.asOf) liveQuotes.set(id,current);
        if (current) failedQuotes.delete(id);
        else failedQuotes.add(id);
        updateCard(id);
      }
    }).finally(()=>{
      pending=null;
      if (visible() && marketClock(calendar).phase==="break") quoteLoop(false);
    });
  pending={ids:new Set(ids),task};
  return task;
}

function quoteLoop(request = true) {
  clearTimeout(timer);
  if (!visible()) return;
  const now=Date.now(), clock=marketClock(calendar,now);
  const ids=visibleIndexes().map(({id})=>id);
  const lunchRetry=clock.phase==="break" && ids.some((id)=>(cardQuote(id).latest?.date??"")<clock.dataDate);
  const polling=clock.phase==="trading" || clock.phase==="unknown" || lunchRetry;
  quoteStatus.textContent=lunchRetry ? "午间休市 · 正在补取今日行情" :
    clock.phase==="break" ? "午间休市 · 北京时间 13:00 继续刷新" :
    polling ? "盘中每 60 秒刷新 · 北京时间" : "休市 · 显示最近行情（北京时间）";
  if (request) {
    void updateQuotes(ids);
    for (const id of ids) refreshHistory(id);
  }
  if (polling || clock.next!==null) {
    const delay=Math.min(polling?interval:86_400_000,clock.next===null?Infinity:Math.max(500,clock.next-now));
    timer=setTimeout(quoteLoop,delay);
  }
}

function saveSelection() {
  try {localStorage.setItem(storageKey,JSON.stringify(selected));} catch {}
  refresh();
}

const normalize = (term) => term.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
function loadDirectory() {
  directory ??= readJSON(new URL("./market-index-catalog.json?v=1",import.meta.url))
    .then(({indexes}) => indexes.map(([id,labels]) => {
      const [market,code] = id.split(".");
      const [name,...aliases] = [labels].flat();
      const codeAliases = market==="1" ? ["sh"+code] : market==="0" ? ["sz"+code] : [];
      return {id,name,keys:[code,id,name,...aliases,...codeAliases].map(normalize)};
    }))
    .catch((error) => {
      directory = null;
      throw error;
    });
  return directory;
}

function describe(id) {
  const [market,code] = id.split(".");
  const label = {"0":"深市指数","1":"沪市指数","2":"指数","90":"东方财富板块"}[market];
  return label+" · "+code;
}

function showResults(items) {
  results.replaceChildren(...items.map(({id,name}) => {
    const item = node("li",null);
    const title = node("span",null);
    title.append(node("strong",name),node("small",describe(id)));
    const added = selected.some((entry) => entry.id===id);
    const button = node("button",added?"已添加":"添加");
    button.type = "button";
    button.disabled = added;
    button.setAttribute("aria-label",button.textContent+" "+name+" "+describe(id));
    button.addEventListener("click",() => {
      if (quotes.get(id)===null) quotes.delete(id);
      selected.push({id,name});
      saveSelection();
      button.disabled = true;
      button.textContent = "已添加";
      button.setAttribute("aria-label","已添加 "+name+" "+describe(id));
      input.focus();
      status.textContent = selected.length>limit && !expanded
        ? `已添加 ${name}。展开其余指数即可查看。` : `已添加 ${name}。`;
    });
    item.append(title,button);
    return item;
  }));
}

async function search() {
  const version = ++searchVersion;
  const query = normalize(input.value);
  if (!query) {
    status.textContent = input.value.trim() ? "请输入指数名称或代码。" : "";
    showResults(common);
    return;
  }
  status.textContent = "正在搜索指数…";
  results.replaceChildren();
  try {
    const entries = await loadDirectory();
    if (version !== searchVersion) return;
    const exact = [], prefix = [], partial = [];
    for (const item of entries) {
      if (item.keys.includes(query)) exact.push(item);
      else if (item.keys.some((key) => key.startsWith(query))) prefix.push(item);
      else if (item.keys.some((key) => key.includes(query))) partial.push(item);
    }
    const matches = [...exact,...prefix,...partial];
    showResults(matches.slice(0,12));
    status.textContent = matches.length>12 ? `找到 ${matches.length} 项，显示前 12 项。可用代码精确搜索。`
      : matches.length ? "" : "没有找到匹配的指数，请试试简称或代码。";
  } catch {
    if (version !== searchVersion) return;
    showResults(common.filter(({id,name}) => normalize(id).includes(query) || normalize(name).includes(query)));
    status.textContent = "指数目录暂不可用，可稍后重试。";
  }
}

toggle.addEventListener("click",() => {
  picker.hidden = !picker.hidden;
  toggle.setAttribute("aria-expanded",String(!picker.hidden));
  toggle.textContent = picker.hidden ? "添加指数" : "关闭搜索";
  if (!picker.hidden) {
    void search();
    input.focus();
  }
});
$("index-search").addEventListener("submit",(event) => {
  event.preventDefault();
  void search();
});
input.addEventListener("input",() => {
  ++searchVersion;
  results.replaceChildren();
  status.textContent = "";
  if (!input.value.trim()) showResults(common);
});
expand.addEventListener("click",() => {
  expanded = !expanded;
  refresh();
});

const list = $("fund-list"), detail = $("fund-detail");
const visible = ()=>!document.hidden && !list.hidden && detail.hidden;
function refreshVisible() {
  if (visible()) refresh();
  else clearTimeout(timer);
}
const observation = new MutationObserver(refreshVisible);
observation.observe(list,{attributes:true,attributeFilter:["hidden"]});
observation.observe(detail,{attributes:true,attributeFilter:["hidden"]});
window.addEventListener("sdc-theme-change",() => {if (!list.hidden && detail.hidden) render();});
document.addEventListener("visibilitychange",refreshVisible);
window.addEventListener("online",refreshVisible);
function reloadSelection() {
  selected = selectedIndexes();
  refreshVisible();
  if (!picker.hidden) void search();
}
window.addEventListener(marketIndexesChanged,reloadSelection);
window.addEventListener("storage",(event)=>{
  if (event.key===storageKey || event.key===null) reloadSelection();
});
window.addEventListener("pageshow",(event)=>{if (event.persisted) reloadSelection();});
refreshButton.addEventListener("click",async()=>{
  const ids=visibleIndexes().map(({id})=>id);
  refreshStatus.hidden=false;
  if (!ids.length) {
    refreshStatus.textContent="暂无可刷新的指数。";
    return;
  }
  refreshButton.disabled=true;
  refreshButton.textContent="刷新中…";
  refreshStatus.textContent=`正在检查 ${ids.length} 个指数的最新行情…`;
  try {
    await Promise.all([refreshSnapshot(true),updateQuotes(ids),...ids.map((id)=>refreshHistory(id,true))]);
    const target=marketClock(calendar).dataDate??shanghaiToday();
    const current=ids.filter((id)=>(cardQuote(id).latest?.date??"")>=target).length;
    refreshStatus.textContent=`刷新完成 · ${target} 行情 ${current}/${ids.length} 个`+
      (current<ids.length?`，${ids.length-current} 个尚未取到。`:"。");
  } catch {
    refreshStatus.textContent="刷新未完成，请稍后重试。";
  } finally {
    refreshButton.disabled=false;
    refreshButton.textContent="刷新指数";
  }
});
void readJSON(new URL("../calendar.json",import.meta.url)).then((data)=>{calendar=data;quoteLoop(false);}).catch(()=>{});
if (!new URLSearchParams(location.search).has("fund")) refreshVisible();
