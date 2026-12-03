import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchPublicStockNews } from "../worker/snapshots/stock-news.mjs";

const origin = "https://yorkchenai.github.io";
const endpoint = "https://news.example/api/stock-news";
const article = { title: "思创智联公司资讯", date: "2026-12-03 09:30:00", url: "https://finance.eastmoney.com/a/1.html" };

test("news and verified stock industry are relayed from the fixed Eastmoney endpoints", async () => {
  async function read(url) {
    if (url.pathname === "/search/jsonp") {
      assert.equal(url.origin, "https://search-api-web.eastmoney.com");
      const params = JSON.parse(url.searchParams.get("param"));
      assert.equal(params.keyword, "思创智联");
      const payload = { result: { cmsArticleWebOld: { list: [{ ...article, content: "not relayed" }] } } };
      return new Response(`${url.searchParams.get("cb")}(${JSON.stringify(payload)});`);
    }
    if (url.hostname === "datacenter.eastmoney.com") return new Response(null, { status: 503 });
    assert.equal(url.origin + url.pathname, "https://push2.eastmoney.com/api/qt/stock/get");
    assert.equal(url.searchParams.get("secid"), "0.300078");
    return Response.json({ data: { f57: "300078", f127: "测试行业" } });
  }
  const news = await fetchPublicStockNews(new Request(`${endpoint}?${new URLSearchParams({ keyword: "思创智联" })}`, {
    headers: { Origin: origin },
  }), origin, null, { read });
  assert.equal(news.headers.get("Access-Control-Allow-Origin"), origin);
  assert.deepEqual(await news.json(), { keyword: "思创智联", rows: [{ ...article, mediaName: "" }] });
  const industry = await fetchPublicStockNews(new Request(`${endpoint}?symbol=sz300078`), origin, null, { read });
  assert.deepEqual(await industry.json(), { symbol: "sz300078", industry: "测试行业" });
});

test("company profile supplies the industry when the quote endpoint is unavailable", async () => {
  const industry = await fetchPublicStockNews(new Request(`${endpoint}?symbol=sz300078`), origin, null, {
    read(url) {
      if (url.hostname === "push2.eastmoney.com") return new Response(null, { status: 403 });
      assert.equal(url.origin + url.pathname, "https://datacenter.eastmoney.com/securities/api/data/v1/get");
      assert.equal(url.searchParams.get("reportName"), "RPT_F10_BASIC_ORGINFO");
      assert.equal(url.searchParams.get("filter"), '(SECUCODE="300078.SZ")');
      return Response.json({ result: { data: [{ SECUCODE: "300078.SZ", EM2016: "测试行业" }] } });
    },
  });
  assert.deepEqual(await industry.json(), { symbol: "sz300078", industry: "测试行业" });
});

test("invalid queries and unrecognized stock identities are rejected", async () => {
  const blocked = await fetchPublicStockNews(new Request(`${endpoint}?symbol=sz300078`, {
    headers: { Origin: "https://other.example" },
  }), origin);
  assert.equal(blocked.status, 403);
  for (const query of ["url=https://other.example", "symbol=sh300078", "keyword=茅台&symbol=sz300078"]) {
    const invalid = await fetchPublicStockNews(new Request(`${endpoint}?${query}`), origin, null, {
      read: () => assert.fail("invalid query must not request upstream"),
    });
    assert.equal(invalid.status, 400);
  }
  const wrongIdentity = await fetchPublicStockNews(new Request(`${endpoint}?symbol=sz300078`), origin, null, {
    read: () => Response.json({ data: { f57: "300059", f127: "测试行业" } }),
  });
  assert.equal(wrongIdentity.status, 502);
});
