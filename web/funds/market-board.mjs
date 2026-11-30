import { eastmoneyURL, fetchTencent, parseEastmoney } from "../providers.mjs";
import { shanghaiToday } from "./data.mjs";

const indexes = new Map([
  ["sh000001", "上证指数"], ["sz399001", "深证成指"],
  ["sz399006", "创业板指"], ["sh000688", "科创50"],
  ["sh000016", "上证50"], ["sh000300", "沪深300"],
  ["sh000905", "中证500"], ["sh000852", "中证1000"],
]);
const defaults = [...indexes.keys()].slice(0,4);
const storageKey = "stock-data-center.market-indexes.v1";
const price = new Intl.NumberFormat("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2});
const signed = new Intl.NumberFormat("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:"exceptZero"});
const board = document.getElementById("market-indexes"), options = document.getElementById("index-options");
const quotes = new Map();

function selectedIndexes() {
  try {
    const value=JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(value)) return [...new Set(value.filter(code=>indexes.has(code)))];
  } catch {}
  return defaults;
}
let selected = selectedIndexes();

async function readJSON(url) {
  const response = await fetch(url,{credentials:"omit",signal:AbortSignal.timeout(7000)});
  if (!response.ok) throw new Error("指数行情暂不可用");
  return response.json();
}
async function loadIndex(symbol) {
  const instrument = {market:symbol.slice(0,2),code:symbol.slice(2),kind:"index"};
  const end=shanghaiToday();
  const start=new Date(Date.parse(end)-40*86_400_000).toISOString().slice(0,10);
  try {
    const rows=parseEastmoney(await readJSON(eastmoneyURL(instrument,start,end)),instrument);
    return {rows,source:"东方财富"};
  } catch {
    return {rows:await fetchTencent(instrument,start,end,readJSON),source:"腾讯财经"};
  }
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
function render() {
  const cards=selected.map((code)=>{
    const article=node("article",null,"market-index");
    article.append(node("h3",indexes.get(code)));
    const quote=quotes.get(code), latest=quote?.rows?.at(-1);
    if (!latest) {
      article.append(node("p",quote===null?"行情暂不可用":"载入中…","fund-note"));
      return article;
    }
    article.append(node("strong",price.format(latest.close)));
    const previous=quote.rows.at(-2);
    if (previous) {
      const change=latest.close-previous.close;
      const tone=change>0?"fund-positive":change<0?"fund-negative":"";
      article.append(node("p",signed.format(change)+" · "+signed.format(100*change/previous.close)+"%",tone),
        trend(quote.rows.slice(-16),change>=0));
    }
    const date=node("small",latest.date+" · "+quote.source);
    article.append(date);
    return article;
  });
  board.replaceChildren(...cards);
  if (!cards.length) board.append(node("p","选择想关注的指数。","fund-note"));
}

function refresh() {
  for (const code of selected) {
    if (quotes.has(code)) continue;
    quotes.set(code,undefined);
    void loadIndex(code).then(quote=>quotes.set(code,quote),()=>quotes.set(code,null)).then(render);
  }
  render();
}
for (const [code,name] of indexes) {
  const label=node("label",null);
  const input=node("input",null);
  input.type="checkbox";
  input.checked=selected.includes(code);
  input.addEventListener("change",()=>{
    if (input.checked && quotes.get(code)===null) quotes.delete(code);
    selected=input.checked?[...selected,code]:selected.filter(value=>value!==code);
    try {localStorage.setItem(storageKey,JSON.stringify(selected));} catch {}
    refresh();
  });
  label.append(input,document.createTextNode(name));
  options.append(label);
}
const list=document.getElementById("fund-list"), detail=document.getElementById("fund-detail");
function refreshVisible() {
  if (!list.hidden && detail.hidden) refresh();
}
const observation=new MutationObserver(refreshVisible);
observation.observe(list,{attributes:true,attributeFilter:["hidden"]});
observation.observe(detail,{attributes:true,attributeFilter:["hidden"]});
window.addEventListener("sdc-theme-change", () => { if (!list.hidden && detail.hidden) render(); });
if (!new URLSearchParams(location.search).has("fund")) refreshVisible();
