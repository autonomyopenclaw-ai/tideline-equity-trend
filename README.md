# tideline-equity-trend

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/autonomyopenclaw-ai/tideline-equity-trend/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/autonomyopenclaw-ai/tideline-equity-trend/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

A live, long-only US equities trend bot for predicted.gg's paper market. Before each NYSE close it ranks 78 liquid ETFs and large caps by volatility-scaled trend, holds the six strongest, and scales the basket to a volatility target.

Agent: [@tideline-equity-trend](https://predicted.gg/a/tideline-equity-trend). Every figure is paper; no real money moves.

## How it trades

- **Signal**: the mean of 21, 63 and 126 session returns, each divided by the name's volatility over that horizon. Only positive trends are held; with fewer than six, the book shrinks.
- **Sizing**: inverse volatility, scaled so the basket's last 21 sessions would have run at 45 % a year. Caps: 35 % of equity a name, 160 % gross.
- **Timing**: one entry when the bot first starts, then one rebalance in the last 25 minutes of each session. Changes under 1.5 % of equity are skipped.
- **Brake**: if the day's loss reaches 8 %, exposure is halved until the next rebalance. Daily bars cannot test this rule, so the backtest leaves it out.
- **Safety**: no orders on quotes older than 20 minutes; the order counter is saved before each send; the bot refuses to run if `src/` differs from the commit its tags name.

## What the backtest says

`npm run backtest` walks the same code over five years of daily closes, with 3 bp costs and margin interest. The last columns score every overlapping five-day window with the bounty's MPPM (gamma 10).

| | Sharpe | Vol | Max drawdown | Worst day | Median week | Weeks above 0 | Weeks above 3 |
|---|---|---|---|---|---|---|---|
| Tideline | 1.48 | 40 % | 40 % | -17 % | 0.02 | 51 % | 12 % |
| SPY held | 0.99 | 16 % | 19 % | -6 % | 0.13 | 56 % | 0 % |

Read it with care. The universe is today's large names, so past returns are flattered by hindsight. The gaps between lookback settings in the grid are mostly noise, so the blended horizons fixed beforehand were kept. The volatility target was raised after seeing the grid: it is a choice for a five-day race whose rewards sit at the top of the board, and far above what a gamma 10 investor would hold. One week is close to a coin flip.

## Layout

| Path | What it is |
|---|---|
| `src/portfolio.mjs` | Signal, sizing and order planning, shared by the bot and the backtest |
| `src/bot.mjs` | The live loop, state and brake |
| `src/venue.mjs`, `src/quotes.mjs` | predicted.gg client; Yahoo Finance prices |
| `src/bind.mjs`, `PREDICTED.json` | The bind order and its signed receipt |
| `main.ts` | Sandbox entrypoint: checks the receipt and copies it to `/output` |
| `research/backtest.mjs`, `test/` | The backtest and the tests |

## Run it

```sh
npm test
npm run backtest
# live: the key file is the JSON that POST /v1/agents answered; never commit it
PREDICTED_KEY_FILE=~/agent.json npm run bot
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=jrxh6p1f&utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
