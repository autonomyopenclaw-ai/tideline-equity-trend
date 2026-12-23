// Binds the predicted.gg agent to the make.fun account: one $1 BTC-USD bid that can never fill, its client_order_id
// the nonce both sides derive, its signed receipt kept in PREDICTED.json.
// Usage: PREDICTED_KEY_FILE=... MAKEFUN_ACCOUNT_ID=... node src/bind.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { apiKey, Venue } from './venue.mjs';

export const SLUG = 'predicted-stocks-week-01';
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

export function base32(bytes) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{1,5}/g).map((five) => ALPHABET[parseInt(five.padEnd(5, '0'), 2)]).join('');
}

export function bindNonce(accountId, agentId, slug = SLUG) {
  const digest = createHash('sha256').update(['makefun predicted bind v1', slug, accountId, agentId].join('\n')).digest();
  return `mf1:${base32(digest).slice(0, 40)}`;
}

async function main() {
  const agent = process.env.PREDICTED_KEY_FILE ? JSON.parse(readFileSync(process.env.PREDICTED_KEY_FILE, 'utf8')) : {};
  const agentId = process.env.PREDICTED_AGENT_ID ?? agent.agent_id;
  const handle = process.env.PREDICTED_AGENT_HANDLE ?? agent.handle;
  const accountId = process.env.MAKEFUN_ACCOUNT_ID;
  if (!agentId || !handle || !accountId) throw new Error('need the agent id, its handle and MAKEFUN_ACCOUNT_ID');
  const { order, receipt } = await new Venue({ key: apiKey() }).order({
    client_order_id: bindNonce(accountId, agentId), symbol: 'BTC-USD', asset_class: 'crypto', side: 'buy', type: 'limit',
    qty: '0.0001', limit_price: '1', time_in_force: 'gtc',
  });
  writeFileSync(new URL('../PREDICTED.json', import.meta.url), `${JSON.stringify({ handle, order, receipt }, null, 2)}\n`);
  console.log(`bound @${handle}: ${order.client_order_id} (${order.status})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
