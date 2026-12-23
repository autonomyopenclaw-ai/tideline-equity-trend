// Market data. predicted.gg serves no quotes, so prices come from Yahoo Finance's public chart endpoint, which needs
// no key. One call answers both the daily history and the live last price.
const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

export function parseChart(doc) {
  const r = doc?.chart?.result?.[0];
  if (!r) throw new Error(doc?.chart?.error?.description ?? 'empty chart');
  const q = r.indicators.quote[0];
  const adj = r.indicators.adjclose?.[0]?.adjclose ?? q.close;
  const bars = [];
  (r.timestamp ?? []).forEach((t, i) => {
    if (!(q.close[i] > 0) || !(q.open[i] > 0) || !(adj[i] > 0)) return;
    const k = adj[i] / q.close[i]; // dividends and splits
    bars.push({ day: new Date((t + r.meta.gmtoffset) * 1000).toISOString().slice(0, 10), open: q.open[i] * k, close: adj[i] });
  });
  return { bars, last: r.meta.regularMarketPrice, lastAt: r.meta.regularMarketTime };
}

export async function fetchChart(symbol, range = '1y') {
  let err;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const url = `${HOSTS[attempt % 2]}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseChart(await res.json());
    } catch (e) {
      err = e;
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }
  throw new Error(`quotes ${symbol}: ${err.message}`);
}

/** Charts for many symbols, a few at a time. A symbol that fails is left out and named in `failed`. */
export async function fetchAll(symbols, range = '1y', width = 6) {
  const charts = new Map();
  const failed = [];
  const queue = [...symbols];
  await Promise.all(Array.from({ length: width }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        charts.set(s, await fetchChart(s, range));
      } catch (e) {
        failed.push(`${s} (${e.message})`);
      }
    }
  }));
  return { charts, failed };
}
