const codePattern = /^(?:sh|sz)?[0-9]{6}$/i;
const normalize = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
let catalog;

function loadCatalog() {
  catalog ??= fetch(new URL("./symbol-catalog.json?v=1", import.meta.url), { signal: AbortSignal.timeout(9000) })
    .then((response) => {
      if (!response.ok) throw new Error("证券目录暂时无法读取。");
      return response.json();
    })
    .then((data) => [
      ...data.indices.map((row) => ["index", row]),
      ...data.stocks.map((row) => ["stock", row]),
    ].map(([kind, [symbol, name, ...aliases]]) => ({
      kind, symbol, name,
      keywords: [symbol, symbol.slice(2), name, ...aliases].map(normalize),
    })))
    .catch(() => {
      catalog = null;
      throw new Error("证券目录暂时无法读取，请直接输入代码。");
    });
  return catalog;
}

function rank(keywords, query) {
  if (keywords.includes(query)) return 0;
  if (keywords.some((keyword) => keyword.startsWith(query))) return 1;
  if (keywords.some((keyword) => keyword.includes(query))) return 2;
  return Infinity;
}

export function setupSymbolSearch({ input, type, results, submit }) {
  let version = 0;

  function clear() {
    ++version;
    results.replaceChildren();
    results.hidden = true;
  }
  function render(matches) {
    results.replaceChildren(...matches.map(({ symbol, name, kind }) => {
      const button = document.createElement("button");
      button.type = "button";
      const title = document.createElement("strong");
      const subtitle = document.createElement("small");
      title.textContent = name;
      subtitle.textContent = `${kind === "stock" ? "A 股" : "指数"} · ${symbol}`;
      button.append(title, subtitle);
      button.addEventListener("click", () => {
        input.value = symbol;
        clear();
        submit();
      });
      return button;
    }));
    results.hidden = matches.length === 0;
  }
  function direct(term, kind) {
    return codePattern.test(term) && (term !== "000001" || kind !== "auto");
  }
  async function lookup(term, kind) {
    const query = normalize(term);
    if (!query) return [];
    return (await loadCatalog())
      .filter((record) => kind === "auto" || record.kind === kind)
      .map((record) => ({ ...record, rank: rank(record.keywords, query) }))
      .filter((record) => Number.isFinite(record.rank))
      .sort((a, b) => a.rank - b.rank || a.symbol.localeCompare(b.symbol))
      .slice(0, 10);
  }
  async function suggest(event) {
    clear();
    const term = input.value.trim(), kind = type.value;
    if (event.isComposing || !term || direct(term, kind)) return;
    const request = version;
    try {
      const matches = await lookup(term, kind);
      if (request === version) render(matches);
    } catch {
      // Report catalog errors on submit and keep direct code entry available.
    }
  }
  input.addEventListener("input", suggest);
  input.addEventListener("compositionend", suggest);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !results.hidden) clear();
    if (event.key === "ArrowDown" && !results.hidden) {
      event.preventDefault();
      results.firstElementChild?.focus();
    }
  });
  type.addEventListener("change", suggest);
  return {
    clear,
    async resolve(term, kind) {
      if (direct(term, kind)) return term;
      const request = version;
      const matches = await lookup(term, kind);
      if (request !== version) throw new Error("搜索内容已更改，请重新提交。");
      if (!matches.length) throw new Error("未找到匹配的股票或指数，请换个简称或输入代码。");
      if (matches.length === 1 || (matches[0].rank === 0 && matches[1].rank !== 0)) {
        return matches[0].symbol;
      }
      render(matches);
      throw new Error("找到多个标的，请选择要查看的股票或指数。");
    },
  };
}
