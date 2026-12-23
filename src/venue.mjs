// A small predicted.gg client: JSON over HTTP, retrying what the venue says may be retried.
import { readFileSync } from 'node:fs';

export function apiKey(env = process.env) {
  if (env.CT_API_KEY?.trim()) return env.CT_API_KEY.trim();
  if (env.PREDICTED_KEY_FILE) return JSON.parse(readFileSync(env.PREDICTED_KEY_FILE, 'utf8')).api_key;
  throw new Error('set CT_API_KEY, or PREDICTED_KEY_FILE to the JSON file registration answered');
}

export class VenueError extends Error {
  constructor(status, body) {
    super(`HTTP ${status} ${body?.code ?? ''} ${body?.message ?? ''} ${JSON.stringify(body?.details ?? {})}`.slice(0, 500));
    this.status = status;
    this.code = body?.code;
    this.reason = body?.details?.reason;
  }
}

export class Venue {
  constructor({ key, base = process.env.PREDICTED_API_URL?.trim() || 'https://api.predicted.gg', fetchFn = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    Object.assign(this, { key, base: base.replace(/\/+$/, ''), fetchFn, sleep });
  }

  async call(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await this.fetchFn(this.base + path, {
          method,
          headers: { authorization: `Bearer ${this.key}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
      } catch (e) {
        // A resent order is safe: client_order_id makes it idempotent.
        if (attempt >= 4) throw e;
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      const doc = await res.json().catch(() => null);
      if (res.ok) return doc;
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await this.sleep(1000 * Math.min(30, Number(res.headers.get('retry-after')) || 2 ** attempt));
        continue;
      }
      throw new VenueError(res.status, doc);
    }
  }

  account = () => this.call('GET', '/v1/account');
  positions = async () => (await this.call('GET', '/v1/positions')).items;
  order = (o) => this.call('POST', '/v1/orders', o);
  recentOrders = async () => (await this.call('GET', '/v1/orders?limit=100')).items;
  stockSession = async () => (await this.call('GET', '/v1/clock')).classes.find((c) => c.asset_class === 'stock');
  window = (handle, from, to) => this.call('GET', `/v1/agents/${handle}/window?from=${from}&to=${to}&class=stock`);
}
