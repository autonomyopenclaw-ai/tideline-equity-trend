// The live bot. Once a session, in the last minutes before the close (and at once on its very first run), it ranks the
// universe on closes up to now, sets target weights and trades the account to them. Between rebalances it watches
// equity and halves exposure if the day goes badly wrong.
//
// Env: CT_API_KEY or PREDICTED_KEY_FILE; RACE_COMMIT8 (default: this checkout's HEAD); STATE_DIR; ONCE=1; DRY_RUN=1.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planOrders, targetWeights } from './portfolio.mjs';
import { fetchAll } from './quotes.mjs';
import { UNIVERSE } from './universe.mjs';
import { apiKey, Venue } from './venue.mjs';

export const RACE = { from: '2026-12-23T04:13:00Z', to: '2026-12-30T22:13:00Z' };
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TICK_MS = 60_000;
const REBALANCE_MIN = 25; // minutes before the close when the daily rebalance starts
const NO_NEW_MIN = 2; // stop sending orders this close to the bell
const BRAKE = -0.08; // the day's return at which exposure is halved until the next rebalance
const QUOTE_MAX_AGE_S = 1200;

const log = (...a) => console.log(new Date().toISOString(), ...a);
export const exchangeDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/** What this tick should do, from the state and the session alone. */
export function decide({ state, today, minutesToClose, dayReturn }) {
  if (minutesToClose <= NO_NEW_MIN) return 'hold';
  if (!state.weights) return 'rebalance';
  if (minutesToClose <= REBALANCE_MIN && state.rebalancedOn !== today) return 'rebalance';
  if (dayReturn <= BRAKE && state.brakedOn !== today && state.rebalancedOn !== today) return 'brake';
  // Partial fills (the venue caps an order at a tenth of the last minute's volume) are finished on later ticks.
  return state.settled ? 'hold' : 'trade';
}

export class Bot {
  constructor({ venue, commit8, stateDir, quotes = fetchAll, dryRun = false, now = () => new Date() }) {
    Object.assign(this, { venue, commit8, quotes, dryRun, now });
    mkdirSync(stateDir, { recursive: true });
    this.file = join(stateDir, 'state.json');
    try {
      this.state = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      this.state = { seq: 0, weights: null, settled: true };
    }
  }

  save() {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.state, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }

  async send(plan) {
    // The counter is on disk before the order leaves, so a crash can skip a number but never reuse one.
    this.state.seq += 1;
    this.save();
    const order = { client_order_id: `mf1.${this.commit8}.${this.state.seq}`, asset_class: 'stock', type: 'market', time_in_force: 'day', ...plan };
    if (this.dryRun) return log('dry run', JSON.stringify(order));
    try {
      const { order: o } = await this.venue.order(order);
      log('order', o.client_order_id, o.side, o.symbol, plan.notional ? `$${plan.notional}` : plan.qty, o.status);
    } catch (e) {
      if (!e.status) throw e;
      log('refused', order.client_order_id, plan.side, plan.symbol, e.message);
    }
  }

  async tick() {
    const s = this.state;
    const session = await this.venue.stockSession();
    if (session.session !== 'regular' || !session.takes_market_orders) return 'closed';
    const today = exchangeDay(this.now());
    const [account, positions] = [await this.venue.account(), await this.venue.positions()];
    const equity = Number(account.equity);
    if (!(equity > 0)) throw new Error(`equity ${account.equity}`);
    if (s.day !== today) Object.assign(s, { day: today, dayEquity: s.lastEquity ?? equity });
    s.lastEquity = equity;
    this.save();

    const minutesToClose = (new Date(session.next_close) - this.now()) / 60_000;
    const act = decide({ state: s, today, minutesToClose, dayReturn: equity / s.dayEquity - 1 });
    if (act === 'hold') return act;

    const stocks = positions.filter((p) => p.asset_class === 'stock');
    const held = Object.fromEntries(stocks.map((p) => [p.symbol, p.qty]));
    const need = act === 'rebalance' ? UNIVERSE : [...new Set([...Object.keys(held), ...Object.keys(s.weights)])];
    const { charts, failed } = await this.quotes(need, act === 'rebalance' ? '1y' : '5d');
    if (failed.length) log('no quote:', failed.join(', '));
    const fresh = [...charts].filter(([, c]) => this.now() / 1000 - c.lastAt < QUOTE_MAX_AGE_S);
    if (fresh.length < need.length * 0.9) throw new Error(`only ${fresh.length} of ${need.length} quotes are fresh`);
    const prices = Object.fromEntries(fresh.map(([sym, c]) => [sym, c.last]));

    if (act === 'rebalance') {
      s.weights = targetWeights(Object.fromEntries(fresh.map(([sym, c]) => [sym, c.bars.map((b) => b.close)])));
      // The first entry of the race may come mid-session: the close still gets its own rebalance.
      if (minutesToClose <= REBALANCE_MIN) s.rebalancedOn = today;
      log('targets', JSON.stringify(s.weights), 'equity', equity.toFixed(2));
    } else if (act === 'brake') {
      s.weights = Object.fromEntries(Object.entries(s.weights).map(([k, w]) => [k, w / 2]));
      s.brakedOn = today;
      log('BRAKE: day return', (equity / s.dayEquity - 1).toFixed(4), 'halving exposure');
    }

    // An order still working would be counted twice: let it finish first.
    const open = (await this.venue.recentOrders()).filter((o) => o.asset_class === 'stock' && ['accepted', 'partially_filled'].includes(o.status));
    if (open.length) {
      s.settled = false;
      this.save();
      return 'waiting';
    }
    const plan = planOrders({ equity, held, weights: s.weights, prices });
    s.settled = plan.length === 0;
    this.save();
    for (const p of plan) await this.send(p);
    if (s.settled) log('settled; equity', equity.toFixed(2), 'gross', (Number(account.long_market_value) / equity).toFixed(2));
    return act;
  }
}

/** The commit this checkout runs. Refuses edited source, so every tag names the code that really sent the order. */
function runningCommit() {
  const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
  const commit = process.env.RACE_COMMIT8?.trim().toLowerCase() || git('rev-parse', 'HEAD').slice(0, 8);
  if (!/^[0-9a-f]{8}$/.test(commit)) throw new Error('RACE_COMMIT8 must be 8 hex characters');
  const changed = git('diff', '--name-only', commit, '--', 'src');
  if (changed) throw new Error(`src differs from commit ${commit}: ${changed}`);
  return commit;
}

async function main() {
  const bot = new Bot({
    venue: new Venue({ key: apiKey() }), commit8: runningCommit(),
    stateDir: process.env.STATE_DIR ?? join(ROOT, 'state'), dryRun: process.env.DRY_RUN === '1',
  });
  log(`tideline up, tagging mf1.${bot.commit8}.*, next order ${bot.state.seq + 1}`);
  let last = '';
  while (new Date() < new Date(RACE.to)) {
    try {
      const did = await bot.tick();
      if (did !== last) log('state:', did);
      last = did;
    } catch (e) {
      log('tick failed:', e.message);
    }
    if (process.env.ONCE === '1') return;
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
  log('race over');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
