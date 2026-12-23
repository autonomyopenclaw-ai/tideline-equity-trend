// The strategy, as pure functions: the backtest and the live bot run exactly this code.
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

export const DEFAULTS = {
  lookbacks: [21, 63, 126], // trend horizons in sessions
  volDays: 21, // sessions in the covariance estimate
  top: 6, // names held
  volTarget: 0.45, // annualized portfolio volatility aimed for
  maxGross: 1.6, // gross exposure cap, times equity (the venue allows 2)
  maxName: 0.35, // one name's cap, times equity
};

export function dailyReturns(closes) {
  const out = [];
  for (let i = 1; i < closes.length; i++) out.push(closes[i] / closes[i - 1] - 1);
  return out;
}

export function stdev(xs) {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
}

/** Volatility-scaled trend: the mean over horizons of total return / (daily vol * sqrt(horizon)). Null if too short. */
export function trendScore(closes, { lookbacks, volDays }) {
  const longest = Math.max(...lookbacks);
  if (closes.length < longest + 1) return null;
  const vol = stdev(dailyReturns(closes.slice(-Math.max(volDays, 21) * 3 - 1)));
  if (!(vol > 0)) return null;
  const now = closes.at(-1);
  return mean(lookbacks.map((n) => (now / closes.at(-1 - n) - 1) / (vol * Math.sqrt(n))));
}

/**
 * Target weights (fraction of equity) from {symbol: closes}, long only: the `top` positive trends, inverse-vol weighted,
 * scaled so the basket's own realized volatility meets `volTarget`, then capped per name and in total.
 */
export function targetWeights(closesBySymbol, params = {}) {
  const p = { ...DEFAULTS, ...params };
  const ranked = [];
  for (const [symbol, closes] of Object.entries(closesBySymbol)) {
    const score = trendScore(closes, p);
    if (score !== null && score > 0) ranked.push({ symbol, score, rets: dailyReturns(closes.slice(-p.volDays - 1)) });
  }
  ranked.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  const held = ranked.slice(0, p.top);
  if (held.length === 0) return {};
  const inv = held.map((h) => 1 / Math.max(stdev(h.rets), 0.002));
  const sum = inv.reduce((a, b) => a + b, 0);
  // Fewer names than `top` have an uptrend: hold proportionally less instead of piling into those left.
  const breadth = held.length / p.top;
  const w = inv.map((x) => (x / sum) * breadth);
  const basket = held[0].rets.map((_, t) => held.reduce((a, h, i) => a + w[i] * h.rets[t], 0));
  const vol = stdev(basket) * Math.sqrt(252);
  const scale = vol > 0 ? p.volTarget / vol : 0;
  const capped = w.map((x) => Math.min(x * scale, p.maxName));
  const gross = capped.reduce((a, b) => a + b, 0);
  const shrink = Math.min(1, p.maxGross / gross);
  return Object.fromEntries(held.map((h, i) => [h.symbol, round(capped[i] * shrink, 4)]));
}

/** Annualized manipulation-proof performance measure of daily returns, as the bounty scores it. */
export function mppm(returns, rfs = 0, gamma = 10) {
  const g = returns.map((r, i) => ((1 + r) / (1 + (Array.isArray(rfs) ? rfs[i] : rfs))) ** (1 - gamma));
  return (252 / (1 - gamma)) * Math.log(mean(g));
}

/**
 * Orders that move the account from `held` ({symbol: qty}) to `weights`, sells first so buys have the room.
 * A change under `band` of equity is left alone unless it closes a name. A buy is cut into pieces of at most
 * `slice` of equity, since the venue refuses a larger order (size_cap, 25 %).
 */
export function planOrders({ equity, held, weights, prices, band = 0.015, slice = 0.2 }) {
  const sells = [];
  const buys = [];
  for (const symbol of [...new Set([...Object.keys(held), ...Object.keys(weights)])].sort()) {
    const qty = Number(held[symbol] ?? 0);
    const target = weights[symbol] ?? 0;
    if (target === 0) {
      // The venue wants the exact decimal string it reported, so a close leaves no crumb.
      if (qty > 0) sells.push({ symbol, side: 'sell', qty: String(held[symbol]) });
      continue;
    }
    const price = prices[symbol];
    if (!(price > 0)) continue;
    const delta = target * equity - qty * price;
    if (Math.abs(delta) < band * equity) continue;
    if (delta < 0) {
      sells.push({ symbol, side: 'sell', qty: Math.min(qty, -delta / price).toFixed(4) });
      continue;
    }
    const pieces = Math.ceil(delta / (slice * equity));
    for (let i = 0; i < pieces; i++) buys.push({ symbol, side: 'buy', notional: (delta / pieces).toFixed(2) });
  }
  return [...sells, ...buys];
}
