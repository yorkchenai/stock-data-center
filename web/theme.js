(() => {
  const key = "stock-data-center.theme.v1";
  const param = "sdc-theme";
  const root = document.documentElement;
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const start = 8 * hour;
  const end = 18 * hour;
  const valid = (value) => ["auto", "day", "night"].includes(value);
  let timer, control;

  function readPreference() {
    try {
      const value = localStorage.getItem(key);
      return valid(value) ? value : null;
    } catch {
      return null;
    }
  }

  let preference = readPreference();
  function save(value) {
    preference = value;
    try { localStorage.setItem(key, value); } catch {}
  }

  const current = new URL(location.href);
  const incoming = current.searchParams.get(param);
  if (valid(incoming)) {
    save(incoming);
    current.searchParams.delete(param);
    history.replaceState(history.state, "", current);
  }

  function link(value) {
    const url = new URL(value, location.href);
    if (url.origin !== location.origin) {
      if (preference) url.searchParams.set(param, preference);
      else url.searchParams.delete(param);
    }
    return url;
  }

  function apply() {
    clearTimeout(timer);
    // Asia/Shanghai is UTC+08:00 year-round.
    const clock = (Date.now() + 8 * hour) % day;
    const daytime = clock >= start && clock < end;
    const mode = preference ?? "auto";
    const theme = mode === "auto" ? (daytime ? "day" : "night") : mode;
    if (control) {
      control.value = mode;
      for (const anchor of document.querySelectorAll("a[data-theme-link]")) anchor.href = link(anchor.href);
    }
    if (root.dataset.theme !== theme) {
      root.dataset.theme = theme;
      window.dispatchEvent(new Event("sdc-theme-change"));
    }
    if (mode === "auto") {
      const next = clock < start ? start : daytime ? end : day + start;
      timer = setTimeout(apply, next - clock);
    }
  }

  window.SDCTheme = { link };
  apply();
  document.addEventListener("DOMContentLoaded", () => {
    control = document.getElementById("appearance-theme");
    control?.addEventListener("change", () => {
      if (!valid(control.value)) return;
      save(control.value);
      apply();
    });
    apply();
  }, { once: true });
  window.addEventListener("storage", (event) => {
    if (event.key !== key && event.key !== null) return;
    preference = readPreference();
    apply();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) apply(); });
  window.addEventListener("pageshow", apply);
  window.addEventListener("focus", apply);
})();
