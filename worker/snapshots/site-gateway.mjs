import { fetchPublicValuation } from "./valuation.mjs";
import { fetchPublicStockMinutes } from "./stock-minutes.mjs";
import { fetchPublicIndexMarket } from "./index-market.mjs";
import { fetchPublicStockNews } from "./stock-news.mjs";

const headers = {"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};

export function mountSnapshotSite({analysis, legacy, calendar}) {
  return {
    async fetch(request, env={}, ctx) {
      const {pathname}=new URL(request.url);
      const expected=env.SNAPSHOT_MCP_OWNER_EMAIL?.trim().toLowerCase();
      if (pathname==="/api/analysis" && env.SNAPSHOT_PUBLIC_ENABLED==="1" && expected) {
        return analysis.fetch(request,env,ctx);
      }
      if (pathname==="/api/fund-valuation" && env.SNAPSHOT_PUBLIC_ENABLED==="1" && expected) {
        return fetchPublicValuation(request,env.SNAPSHOT_PUBLIC_ORIGIN,ctx);
      }
      if (pathname==="/api/stock-minutes" && env.SNAPSHOT_PUBLIC_ENABLED==="1" && expected) {
        return fetchPublicStockMinutes(request,env.SNAPSHOT_PUBLIC_ORIGIN,calendar,ctx);
      }
      if (pathname==="/api/index-market" && env.SNAPSHOT_PUBLIC_ENABLED==="1" && expected) {
        return fetchPublicIndexMarket(request,env.SNAPSHOT_PUBLIC_ORIGIN,ctx);
      }
      if (pathname==="/api/stock-news" && env.SNAPSHOT_PUBLIC_ENABLED==="1" && expected) {
        return fetchPublicStockNews(request,env.SNAPSHOT_PUBLIC_ORIGIN,ctx);
      }
      if (pathname==="/mcp" || pathname==="/") {
        // These identity headers must be supplied by the Sites dispatch gateway.
        const email=request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
        const user=request.headers.get("oai-authenticated-user-id")?.trim();
        if (!expected || !user || email!==expected) return new Response(null,{status:403,headers});
        return legacy.fetch(request,env,ctx);
      }
      return new Response(null,{status:404,headers});
    },
  };
}
