// BTC Ledger bot: trend-following with drawdown control (btc-ledger/v1).
//
// Strategy (see STRATEGY.md): enter only on a confirmed broad uptrend
// (8-candle mean above 32-candle mean, 12-candle momentum above 1%, at least
// two of the three assets trending up), 33% of total holdings per asset, then
// hold through noise. Exits: 2.5% stop-loss from the entry fill, 5% trailing
// stop from the position peak, and a one-shot portfolio circuit breaker at 3%
// equity drawdown from peak. A safety trade guarantees at least one filled
// trade if no trend ever appears.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in per line of
// stdin, exactly one decision line out before the next line is read. Prices
// are integer strings in pBTC per whole unit; every comparison is BigInt, so
// the two grading executions agree exactly. A decision's pct is a whole
// number 20..100 of total holdings; anything else would count as a hold.
//
// Fill timing (mirrors the house engine): an order decided on an asset's line
// fills at that asset's next candle open, so the bot tracks each pending
// order and applies it when the asset's next line closes exactly one step
// later; otherwise the order was rejected and the position is unchanged. The
// bot also tracks its own BTC balance and quantities with the same integer
// arithmetic, so its equity (for the breaker) matches the engine's.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;

// Tuned on the practice window (2026-12-01..04, 288 steps) with an exact
// local replay of the house engine; see STRATEGY.md for the numbers.
const FAST = 8; // candles in the fast mean
const SLOW = 32; // candles in the slow mean (also the warm-up)
const MOM_LB = 12; // candles for the momentum lookback
const MOM_MIN_BPS = 100; // momentum must beat 1% over 12 candles (x10000 cross-multiplied)
const BUY_PCT = 33; // percent of total holdings per first entry
const COOLDOWN = 4; // steps to wait before re-entering an asset after a sell
const LOSS_BPS = 250; // stop-loss from the entry fill price (2.5%)
const STOP_BPS = 500; // trailing stop from the position peak (5%)
const BREAKER_BPS = 300; // portfolio circuit breaker: 3% equity drawdown
const BREADTH_MIN = 2; // assets in uptrend required before any entry
const SAFETY_STEP = 240; // step from which the safety trade may fire
const STOP_TRADING_STEP = 286; // no new orders in the last two steps

const HOLD = '{"action":"hold"}\n';

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  spend: bigint; // buy: pBTC the fill will spend (0 for a sell)
  qty: bigint; // sell: quantity the fill will sell (0 for a buy)
}

interface AssetView {
  closes: bigint[];
  held: boolean;
  pending: Pending | null;
  entryOpen: bigint | null;
  peak: bigint | null;
  entryStep: number;
  coolUntil: number;
}

const views = new Map<string, AssetView>();
let t0: number | null = null;
let step = -1;
let filledTrades = 0;
let safetyBought = false;
let btc = PBTC;
const qty = new Map<string, bigint>();
const latest = new Map<string, bigint>();
let equityPeak = PBTC;

function viewOf(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = { closes: [], held: false, pending: null, entryOpen: null, peak: null, entryStep: -1, coolUntil: -1 };
    views.set(asset, v);
  }
  return v;
}

/** Total holdings: BTC plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const [a, q] of qty) {
    if (q > 0n) {
      const c = latest.get(a);
      if (c !== undefined) e += (q * c) / PBTC;
    }
  }
  return e;
}

function waitingBuys(): bigint {
  let s = 0n;
  for (const v of views.values()) if (v.pending !== null && v.pending.side === 'buy') s += v.pending.spend;
  return s;
}

function trendUp(closes: bigint[]): boolean {
  if (closes.length < SLOW) return false;
  let fast = 0n;
  for (let i = closes.length - FAST; i < closes.length; i++) fast += closes[i]!;
  let slow = 0n;
  for (let i = closes.length - SLOW; i < closes.length; i++) slow += closes[i]!;
  return fast * BigInt(SLOW) > slow * BigInt(FAST);
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as string;
  const tt = t as number;
  const o = BigInt(open as string);
  const k = BigInt(close as string);
  if (t0 === null) t0 = tt;
  step = (tt - t0) / STEP_MS;
  const vw = viewOf(a);
  latest.set(a, k);

  // Resolve the pending order: it filled at this candle's open only when
  // this is the very next step; otherwise it was rejected and nothing changed.
  if (vw.pending !== null) {
    const p = vw.pending;
    if (tt === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = ((p.spend * FEE_NUM) / FEE_DEN) * PBTC / o;
        if (q > 0n) {
          btc -= p.spend;
          qty.set(a, (qty.get(a) ?? 0n) + q);
          if (!vw.held) {
            vw.held = true;
            vw.entryOpen = o;
            vw.peak = k;
            vw.entryStep = step;
          }
          filledTrades += 1;
        }
      } else {
        const gross = (p.qty * o) / PBTC;
        btc += (gross * FEE_NUM) / FEE_DEN;
        const left = (qty.get(a) ?? 0n) - p.qty;
        qty.set(a, left > 0n ? left : 0n);
        vw.held = false;
        vw.entryOpen = null;
        vw.peak = null;
        filledTrades += 1;
      }
    }
    vw.pending = null;
  }

  vw.closes.push(k);
  if (vw.held && vw.peak !== null && k > vw.peak) vw.peak = k;

  const eq = equity();
  if (eq > equityPeak) equityPeak = eq;
  const breaker = eq * FEE_DEN < equityPeak * (FEE_DEN - BigInt(BREAKER_BPS));

  if (vw.pending !== null || step >= STOP_TRADING_STEP) return HOLD;

  const closes = vw.closes;
  const n = closes.length;
  const up = trendUp(closes);
  let mom = false;
  if (n > MOM_LB) {
    const ref = closes[n - MOM_LB - 1]!;
    mom = k * FEE_DEN > ref * (FEE_DEN + BigInt(MOM_MIN_BPS));
  }
  let breadth = 0;
  for (const v of views.values()) if (trendUp(v.closes)) breadth += 1;

  // Circuit breaker (one-shot: the peak never resets, so once tripped the bot
  // stays flat for the rest of the window): sell everything, then hold.
  if (breaker) {
    if (vw.held) {
      const q = qty.get(a) ?? 0n;
      if (q > 0n) {
        vw.pending = { side: 'sell', t: tt, spend: 0n, qty: q };
        vw.coolUntil = step + COOLDOWN;
        return '{"action":"sell","pct":100}\n';
      }
    }
    return HOLD;
  }

  if (!vw.held) {
    // Safety trade: if no trend ever appeared, take one small position on the
    // asset with the best 12-candle momentum so the entry clears the
    // minimum-trade bar instead of ranking below every entry that traded.
    if (filledTrades === 0 && step >= SAFETY_STEP && !safetyBought) {
      let best: string | null = null;
      let bestNum: bigint | null = null;
      let bestDen: bigint | null = null;
      for (const [aa, vv] of views) {
        const cc = vv.closes;
        if (cc.length > 12) {
          const num = cc[cc.length - 1]!;
          const den = cc[cc.length - 13]!;
          if (bestNum === null || bestDen === null || num * bestDen > bestNum * den) {
            best = aa;
            bestNum = num;
            bestDen = den;
          }
        }
      }
      if (best === a && bestNum !== null) {
        safetyBought = true;
        const spend = (eq * 20n) / 100n;
        vw.pending = { side: 'buy', t: tt, spend, qty: 0n };
        return '{"action":"buy","pct":20}\n';
      }
      return HOLD;
    }
    if (up && mom && breadth >= BREADTH_MIN && step >= SLOW && step > vw.coolUntil) {
      const spend = (eq * BigInt(BUY_PCT)) / 100n;
      if (spend <= btc - waitingBuys()) {
        vw.pending = { side: 'buy', t: tt, spend, qty: 0n };
        return `{"action":"buy","pct":${BUY_PCT}}\n`;
      }
    }
    return HOLD;
  }

  // Held: exits. Trailing stop from the position peak, then stop-loss from
  // the entry fill price. Both sell the whole position (pct 100 of holdings
  // is at least the whole position).
  if (vw.peak !== null && k * FEE_DEN < vw.peak * (FEE_DEN - BigInt(STOP_BPS))) {
    const q = qty.get(a) ?? 0n;
    vw.pending = { side: 'sell', t: tt, spend: 0n, qty: q };
    vw.coolUntil = step + COOLDOWN;
    return '{"action":"sell","pct":100}\n';
  }
  if (vw.entryOpen !== null && k * FEE_DEN < vw.entryOpen * (FEE_DEN - BigInt(LOSS_BPS))) {
    const q = qty.get(a) ?? 0n;
    vw.pending = { side: 'sell', t: tt, spend: 0n, qty: q };
    vw.coolUntil = step + COOLDOWN;
    return '{"action":"sell","pct":100}\n';
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
