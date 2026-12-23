// Sandbox entrypoint: hands the grader the bind receipt. The live strategy is src/bot.mjs; it does not run here.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Bind = { handle?: string; order?: { client_order_id?: string }; receipt?: { client_order_id?: string; signature?: string } };

const here = dirname(fileURLToPath(import.meta.url));
const source = existsSync('/bot/PREDICTED.json') ? '/bot/PREDICTED.json' : join(here, 'PREDICTED.json');
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const bind = JSON.parse(readFileSync(source, 'utf8')) as Bind;
const nonce = bind.order?.client_order_id ?? '';
if (!/^mf1:[a-z2-7]{40}$/.test(nonce)) throw new Error('PREDICTED.json: the order carries no bind nonce');
if (bind.receipt?.client_order_id !== nonce || !bind.receipt.signature) throw new Error('PREDICTED.json: the receipt does not sign that order');
if (!bind.handle) throw new Error('PREDICTED.json: no handle');

mkdirSync(outDir, { recursive: true });
copyFileSync(source, join(outDir, 'PREDICTED.json'));
console.log(`bind receipt of @${bind.handle} written`);
