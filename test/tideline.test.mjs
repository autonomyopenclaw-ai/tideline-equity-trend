import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { base32, bindNonce } from '../src/bind.mjs';
import { Bot, decide } from '../src/bot.mjs';
import { DEFAULTS, mppm, planOrders, targetWeights } from '../src/portfolio.mjs';
import { Venue } from '../src/venue.mjs';

// A deterministic wobbling path with a drift.
const path = (drift, wobble, n = 200) => {
  const out = [100];
  for (let i = 1; i < n; i++) out.push(out[i - 1] * (1 + drift + wobble * Math.sin(i * 1.7 + wobble * 1000)));
  return out;
};

test('base32 matches the RFC 4648 vector, and the nonce has the bound form', () => {
  assert.equal(base32(Buffer.from('foobar')), 'mzxw6ytboi');
  assert.equal(base32(Buffer.from('fooba')), 'mzxw6ytb');
  assert.match(bindNonce('acct', 'agt_x'), /^mf1:[a-z2-7]{40}$/);
});

test('mppm of a constant excess return is that return annualized; volatility costs', () => {
  assert.ok(Math.abs(mppm([0.001, 0.001, 0.001]) - 252 * Math.log(1.001)) < 1e-9);
  assert.ok(mppm([0.02, -0.02]) < 0);
});

test('weights hold uptrends only, inside every cap', () => {
  const w = targetWeights({ UP: path(0.002, 0.01), UP2: path(0.001, 0.008), DOWN: path(-0.002, 0.01), SHORT: [1, 2, 3] });
  assert.ok(w.UP > 0 && w.UP2 > 0);
  assert.equal(w.DOWN, undefined);
  assert.equal(w.SHORT, undefined);
  for (const x of Object.values(w)) assert.ok(x <= DEFAULTS.maxName + 1e-9);
  const many = targetWeights(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`S${i}`, path(0.001 + i / 1e4, 0.004)])));
  assert.equal(Object.keys(many).length, DEFAULTS.top);
  assert.ok(Object.values(many).reduce((a, b) => a + b, 0) <= DEFAULTS.maxGross + 1e-3);
  assert.deepEqual(targetWeights({ DOWN: path(-0.002, 0.01) }), {});
});

test('plan: sells first, exact close, band respected, buys sliced under the size cap', () => {
  const plan = planOrders({ equity: 100000, held: { OLD: '12.345678901', KEEP: '100' }, weights: { KEEP: 0.101, NEW: 0.45 }, prices: { KEEP: 100, NEW: 50 } });
  assert.deepEqual(plan[0], { symbol: 'OLD', side: 'sell', qty: '12.345678901' });
  assert.ok(!plan.some((p) => p.symbol === 'KEEP'));
  const buys = plan.filter((p) => p.symbol === 'NEW');
  assert.equal(buys.length, 3);
  assert.equal(buys.reduce((a, b) => a + Number(b.notional), 0), 45000);
});

test('decide: enter at once, rebalance once near the close, brake once, never at the bell', () => {
  const base = { today: 'd2', minutesToClose: 200, dayReturn: 0 };
  assert.equal(decide({ ...base, state: { weights: null } }), 'rebalance');
  assert.equal(decide({ ...base, state: { weights: {}, settled: true, rebalancedOn: 'd1' } }), 'hold');
  assert.equal(decide({ ...base, state: { weights: {}, settled: false, rebalancedOn: 'd1' } }), 'trade');
  assert.equal(decide({ ...base, minutesToClose: 20, state: { weights: {}, settled: true, rebalancedOn: 'd1' } }), 'rebalance');
  assert.equal(decide({ ...base, minutesToClose: 20, state: { weights: {}, settled: true, rebalancedOn: 'd2' } }), 'hold');
  assert.equal(decide({ ...base, dayReturn: -0.09, state: { weights: {}, settled: true, rebalancedOn: 'd1' } }), 'brake');
  assert.equal(decide({ ...base, dayReturn: -0.09, state: { weights: {}, settled: true, brakedOn: 'd2' } }), 'hold');
  assert.equal(decide({ ...base, minutesToClose: 1, state: { weights: null } }), 'hold');
});

// A venue that fills every order at $100, partly on request.
function fakeVenue({ fill = 1 } = {}) {
  const v = { cash: 100000, pos: {}, sent: [] };
  v.stockSession = async () => ({ session: 'regular', takes_market_orders: true, next_close: '2026-12-23T21:00:00Z' });
  v.account = async () => {
    const long = Object.values(v.pos).reduce((a, q) => a + q * 100, 0);
    return { equity: String(v.cash + long), long_market_value: String(long) };
  };
  v.positions = async () => Object.entries(v.pos).filter(([, q]) => q > 1e-9).map(([symbol, q]) => ({ symbol, qty: String(q), asset_class: 'stock' }));
  v.recentOrders = async () => [];
  v.order = async (o) => {
    v.sent.push(o);
    const q = (o.qty ? Number(o.qty) : Number(o.notional) / 100) * (o.side === 'buy' ? 1 : -1) * fill;
    v.pos[o.symbol] = (v.pos[o.symbol] ?? 0) + q;
    v.cash -= q * 100;
    return { order: { ...o, status: 'accepted' } };
  };
  return v;
}
const now = () => new Date('2026-12-23T17:00:00Z');
const quotes = async (symbols) => ({
  failed: [],
  charts: new Map(symbols.map((s, i) => {
    const closes = path(0.0005 + i / 1e5, 0.01);
    return [s, { bars: closes.map((c) => ({ close: (c * 100) / closes.at(-1) })), last: 100, lastAt: now() / 1000 }];
  })),
});

test('the bot enters, works partial fills to the target, tags uniquely, and resumes its counter after a restart', async () => {
  const venue = fakeVenue({ fill: 0.6 });
  const stateDir = mkdtempSync(join(tmpdir(), 'tideline-'));
  const make = () => new Bot({ venue, commit8: 'deadbeef', stateDir, quotes, now });
  let bot = make();
  assert.equal(await bot.tick(), 'rebalance');
  bot = make(); // crash and restart
  let last;
  for (let i = 0; i < 12 && last !== 'hold'; i++) last = await bot.tick();
  assert.equal(last, 'hold');
  const ids = venue.sent.map((o) => o.client_order_id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^mf1\.deadbeef\.\d+$/);
  for (const [s, w] of Object.entries(bot.state.weights)) assert.ok(Math.abs((venue.pos[s] * 100) / 100000 - w) < 0.02, s);
});

test('the bot does not trade on stale quotes or a closed market', async () => {
  const venue = fakeVenue();
  const stale = async (s) => { const q = await quotes(s); for (const c of q.charts.values()) c.lastAt -= 7200; return q; };
  const bot = new Bot({ venue, commit8: 'deadbeef', stateDir: mkdtempSync(join(tmpdir(), 'tideline-')), quotes: stale, now });
  await assert.rejects(bot.tick(), /fresh/);
  venue.stockSession = async () => ({ session: 'closed' });
  assert.equal(await bot.tick(), 'closed');
  assert.equal(venue.sent.length, 0);
});

test('the client retries a busy venue and surfaces a refusal', async () => {
  const answers = [[503, {}], [200, { equity: '1' }], [422, { code: 'order_refused', message: 'no', details: { reason: 'size_cap' } }]];
  const fetchFn = async () => { const [status, body] = answers.shift(); return new Response(JSON.stringify(body), { status }); };
  const venue = new Venue({ key: 'k', base: 'http://x', fetchFn, sleep: async () => {} });
  assert.deepEqual(await venue.account(), { equity: '1' });
  await assert.rejects(venue.order({}), (e) => e.reason === 'size_cap' && e.status === 422);
});
