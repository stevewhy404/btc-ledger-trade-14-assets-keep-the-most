# STRATEGY.md — BTC Ledger bot

## The game

The bot starts with 1.0 BTC of paper money and answers each 15-minute candle
line (ETH, SOL, RAY quoted in BTC) with one decision: hold, buy, or sell a
whole percent (20–100) of total holdings. Orders fill at the next candle's
open with a 0.3% fee. Score = final BTC × (1 − worst drawdown) over 288
steps (72 h). An entry needs at least one filled trade to be prize-eligible.
Holding cash scores exactly 1.0; the naive one-candle momentum baseline
scores 0.62 on the practice window (it churns 440 trades into the fee).

## How this bot decides

Per asset, it keeps the history of closes (as exact integers, pBTC) and its
own position state, mirroring the house engine's fill timing: an order
decided on a line fills at that asset's next candle open, so a pending order
is applied when the asset's next line closes exactly one step later, and
treated as rejected otherwise. The bot also tracks its BTC balance and
quantities with the same integer arithmetic as the engine, so the equity it
uses for the circuit breaker matches the engine's to within rounding.

**Entry (all must hold):**

- Trend: the mean of the last 8 closes is above the mean of the last 32
  closes (8-candle vs 32-candle simple moving average crossover).
- Momentum: the close is at least 1% above the close 12 candles (3 h) ago.
  A merely-positive drift in a flat market does not count as a trend — this
  revision (finisher, 4 Dec) raised the bar from "positive" after the first
  build entered a flat market early and gave back 1.5% in the first half.
- Breadth: at least two of the three assets are in an uptrend at the same
  time (a broad move, not a single-asset bounce).
- Warm-up: at least 32 closes seen; no re-entry within 4 steps of a sell.
- Size: 33% of total holdings per asset (three assets ≈ fully invested),
  only if the BTC balance covers the spend after pending buys.

**Exits (per position):**

- Stop-loss: close falls 2.5% below the entry fill price — cuts false
  entries fast.
- Trailing stop: close falls 5% below the position's peak close — lets
  winners run, caps the give-back.
- Both sell the whole position (pct 100).

**Portfolio circuit breaker (one-shot):** if total equity falls 3% below its
peak, the bot sells every position and stays flat for the rest of the window.
The peak never resets: once the trend thesis is broken, the bot stops
bleeding instead of re-entering a falling market.

**Safety trade:** if no trend ever appears, from step 240 the bot buys 20%
of the asset with the best 12-candle momentum, so the entry always clears
the one-filled-trade bar instead of ranking below every entry that traded.

**End of window:** no new orders in the last two steps (an order decided on
the last step never fills).

Everything is integer arithmetic (BigInt); there is no randomness, no clock,
and no network, so the two grading executions agree exactly.

## Practice results (exact local replay of the house engine, kit dataset)

| Window | Score (BTC) | Final (BTC) | Worst DD | Trades |
|---|---|---|---|---|
| Practice 2026-12-01–04 (full, revised) | **1.0568** | 1.0778 | 1.95% | 3 |
| Practice 2026-12-01–04 (full, first build) | 1.0601 | 1.0869 | 2.46% | 3 |
| Practice first half (flat) | 0.9844 | 0.9982 | 1.38% | 3 |
| Practice second half (rally) | 1.0468 | 1.0700 | 2.18% | 5 |
| Hold (never trades) | 1.0000 | 1.0000 | 0% | 0 |
| Momentum baseline (kit) | 0.6209 | 0.7880 | 21.20% | 440 |
| Buy-and-hold 33% each | 1.0544 | 1.0809 | 2.45% | 3 |

The bot enters all three assets early (step 54) on the broad uptrend and
then holds through the noise — that is the whole edge over the baseline:
trend confirmation plus patience beats per-candle flipping, and the fee is
paid only three times.

## Stress tests (synthetic windows built from the same candles)

| Window | Score |
|---|---|
| Time-reversed practice | 0.9715 |
| Returns inverted (sustained −9% downtrend) | 0.9352 |
| Returns doubled (2× volatility rally) | 0.9340 |
| Perfectly flat (safety trade only) | 0.9976 |

The protections cost some upside in a high-volatility rally but keep the
score above 0.93 even in a sustained downtrend, where the unprotected
trend-follower falls to 0.89. No malformed decisions and no rejected orders
on any window; the decision stream is identical across repeated runs.
