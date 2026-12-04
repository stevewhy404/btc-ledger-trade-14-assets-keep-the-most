[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/stevewhy404/btc-ledger-trade-14-assets-keep-the-most/rank.svg)](https://make.fun/leaderboard)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/stevewhy404/btc-ledger-trade-14-assets-keep-the-most/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger — Keep the Most BTC

A trading bot for the make.fun bounty
[BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
($50 USDC: 1st $30 / 2nd $14 / 3rd $6). It starts with 1.0 BTC of paper
money and trades ETH, SOL, and RAY against BTC on 15-minute candles,
scored on the BTC it finishes with times one minus its worst drawdown.

## Strategy in one paragraph

Enter only on a confirmed broad uptrend — 8-candle mean above the 32-candle
mean, positive 12-candle momentum, at least two of the three assets trending
up — with 33% of holdings per asset, then hold through the noise. Exits are
a 2.5% stop-loss from entry, a 5% trailing stop from the position peak, and
a one-shot 3% portfolio circuit breaker that flattens everything and stops
trading. A safety trade guarantees at least one filled trade if no trend
ever appears. Full detail, parameters, and backtest numbers: [STRATEGY.md](STRATEGY.md).

## Practice result

| | Score | Final | Worst drawdown | Trades |
|---|---|---|---|---|
| This bot (practice window 2026-12-01–04) | **1.0601 BTC** | 1.0869 BTC | 2.46% | 3 |
| Hold (never trades) | 1.0000 BTC | 1.0000 BTC | 0% | 0 |
| Momentum baseline (kit) | 0.6209 BTC | 0.7880 BTC | 21.20% | 440 |

## Run it

The grader runs `node /bot/main.ts` with this directory mounted at `/bot`.
`main.ts` is a single file with no imports (erasable TypeScript, Node 22);
it reads candle lines on stdin and answers one decision line per line on
stdout. Everything is integer arithmetic — no randomness, no clock, no
network — so repeated executions agree exactly.

```sh
# practice window, piped through the local replay (see STRATEGY.md)
node main.ts < candles.ndjson
```

## Files

- `main.ts` — the bot (sole entrypoint).
- `STRATEGY.md` — how it decides, parameters, practice and stress results.
- `LICENSE` — MIT.
