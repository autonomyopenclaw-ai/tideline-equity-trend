// Walks the live strategy over daily history: weights from closes up to day t, held close t to close t+1.
// Usage: node research/backtest.mjs [--grid]     (caches prices in research/cache/)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fetchAll } from '../src/quotes.mjs';
import { DEFAULTS, mppm, targetWeights } from '../src/portfolio.mjs';
import { UNIVERSE } from '../src/universe.mjs';

const CACHE = new URL('./cache/bars.json', import.meta.url);
const COST = 0.0003; // of traded notional: half spread and fees
const RF = 0.00015;

async function load() {
  if (existsSync(CACHE)) return JSON.parse(readFileSync(CACHE, 'utf8'));
  const { charts, failed } = await fetchAll(UNIVERSE, '5y');
  if (failed.length) console.error('no data:', failed.join(', '));
  const out = Object.fromEntries([...charts].map(([s, c]) => [s, c.bars]));
  mkdirSync(new URL('./cache/', import.meta.url), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(out));
  return out;
}

export function simulate(bars, params) {
  const days = bars.SPY.map((b) => b.day).slice(0, -1); // the last bar is today's, unfinished
  const index = Object.fromEntries(Object.entries(bars).map(([s, bs]) => [s, new Map(bs.map((b, i) => [b.day, i]))]));
  const out = [];
  let prev = {};
  for (let d = 200; d < days.length - 1; d++) {
    const closes = {};
    for (const s of Object.keys(bars)) {
      const i = index[s].get(days[d]);
      if (i !== undefined && i >= 130) closes[s] = bars[s].slice(i - 199 < 0 ? 0 : i - 199, i + 1).map((b) => b.close);
    }
    const w = targetWeights(closes, params);
    let r = 0;
    let turnover = 0;
    for (const s of new Set([...Object.keys(w), ...Object.keys(prev)])) turnover += Math.abs((w[s] ?? 0) - (prev[s] ?? 0));
    for (const [s, x] of Object.entries(w)) {
      const i = index[s].get(days[d]);
      const j = index[s].get(days[d + 1]);
      if (j !== undefined) r += x * (bars[s][j].close / bars[s][i].close - 1);
    }
    const gross = Object.values(w).reduce((a, b) => a + b, 0);
    out.push({ day: days[d + 1], r: r - turnover * COST - Math.max(0, gross - 1) * (0.07 / 252), gross, turnover });
    prev = w;
  }
  return out;
}

export function summarize(sim) {
  const r = sim.map((x) => x.r);
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / r.length);
  const weeks = [];
  for (let i = 0; i + 5 <= r.length; i++) weeks.push(mppm(r.slice(i, i + 5), RF));
  weeks.sort((a, b) => a - b);
  const q = (p) => weeks[Math.floor(p * (weeks.length - 1))];
  const over = (x) => weeks.filter((w) => w > x).length / weeks.length;
  let peak = 1, eq = 1, dd = 0;
  for (const x of r) { eq *= 1 + x; peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); }
  return {
    sharpe: ((m - RF) / sd) * Math.sqrt(252), vol: sd * Math.sqrt(252), maxDD: dd, worstDay: Math.min(...r),
    gross: sim.reduce((a, x) => a + x.gross, 0) / sim.length, turn: sim.reduce((a, x) => a + x.turnover, 0) / sim.length,
    wk10: q(0.1), wk50: q(0.5), wk90: q(0.9), 'P>0': over(0), 'P>3': over(3), 'P>6': over(6),
  };
}

const bars = await load();
const rows = {};
const add = (name, params) => {
  const s = summarize(simulate(bars, params));
  rows[name] = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v.toFixed(2))]));
};
if (process.argv.includes('--grid')) {
  for (const lookbacks of [[21], [63], [126], [21, 63, 126]])
    for (const top of [4, 6, 10]) add(`lb ${lookbacks} top ${top}`, { lookbacks, top });
  for (const volTarget of [0.15, 0.3, 0.45, 0.6]) add(`vol ${volTarget}`, { volTarget });
  for (const volTarget of [0.45, 0.6]) add(`vol ${volTarget} gross 2`, { volTarget, maxGross: 1.9, maxName: 0.5 });
}
add('default', DEFAULTS);
const spy = bars.SPY.slice(200, -1).map((b, i, a) => ({ r: i ? b.close / a[i - 1].close - 1 : 0, gross: 1, turnover: 0 }));
rows['SPY held'] = Object.fromEntries(Object.entries(summarize(spy)).map(([k, v]) => [k, Number(v.toFixed(2))]));
console.table(rows);
const closes = Object.fromEntries(Object.entries(bars).map(([s, b]) => [s, b.map((x) => x.close).slice(-200)]));
console.log('weights now:', targetWeights(closes));
