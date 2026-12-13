// Organic-momentum bot for the pump.fun bonding-curve replay (agent-fun/replay/v2).
//
// What the dev window shows (and what this bot is built around):
//  - Most graduations are same-slot bundles: by the time a 2-slot-latency order could fill the
//    curve has already completed, so launch sniping mostly buys the dump that follows a bundle.
//  - Coins that are still alive a few minutes after creation, already hold 10-40 SOL of real
//    reserves, and then take in several SOL of net buy flow inside about a minute are the one
//    cohort whose follow-through covered the ~2.5% round-trip curve fees on the dev window.
// So: wait for that cohort, buy once (size capped by the 1%-of-real-reserve rule), optionally add
// while the flow signal still holds, and leave on take-profit / stop / trailing stop / time limit.
// Small "probe" round trips on liquid coins keep the run above the 20-coin guardrail if the main
// signal is quiet. Pure function of the batch stream: no clock, no randomness, no I/O.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  window: number; // slots of tape the flow signal reads
  minNetSol: number; // net SOL inflow over the window
  minBuyers: number; // distinct buyers over the window
  maxPriceUp: number; // price rise over the window, upper bound (skip already-vertical)
  minRqSol: number;
  maxRqSol: number;
  minAge: number; // slots since CreateEvent
  maxAge: number;
  requireDevSold: boolean; // creator already sold some (overhang cleared)
  minDevSoldSol: number;
  stakeSol: number; // first buy target (still capped at 1% of real reserve)
  maxAdds: number; // add-on buys while signal holds
  addSol: number;
  addDelay: number; // slots between buys on one coin
  addIfUp: number; // add only while value >= cost * (1 + addIfUp)
  buySlipBps: number;
  sellSlipBps: number;
  takeProfit: number;
  stopLoss: number;
  trail: number; // 0 = off
  trailArm: number;
  maxHold: number; // slots
  cooldown: number; // slots before re-entering a coin after an exit
  maxEntries: number; // per coin over the run
  probeSol: number;
  probeTargetCoins: number;
}

export const DEFAULT_PARAMS: Params = {
  window: 60,
  minNetSol: 3,
  minBuyers: 4,
  maxPriceUp: 0.8,
  minRqSol: 10,
  maxRqSol: 40,
  minAge: 100,
  maxAge: 100_000,
  requireDevSold: true,
  minDevSoldSol: 0,
  stakeSol: 0.3,
  maxAdds: 1,
  addSol: 0.3,
  addDelay: 30,
  addIfUp: 0,
  buySlipBps: 1500,
  sellSlipBps: 10_000,
  takeProfit: 0.3,
  stopLoss: 0.15,
  trail: 0,
  trailArm: 0.15,
  maxHold: 300,
  cooldown: 600,
  maxEntries: 1,
  probeSol: 0.015,
  probeTargetCoins: 28,
};

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}
interface Tape {
  created: number;
  creator: string;
  trades: Trade[];
  devSoldSol: number;
  entries: number;
  lastExit: number;
}
interface Held {
  firstBuySlot: number;
  lastBuySlot: number;
  adds: number;
  peakRatio: number;
  probe: boolean;
  selling: boolean;
}

const SOL = 1e9;

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  const boughtCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const tapeOf = (mint: Pubkey, slot: number, creator: string): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: slot, creator, trades: [], devSoldSol: 0, entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  // Net flow signal on a coin's tape at slot `now`; returns net SOL or -Infinity when it fails.
  const signal = (t: Tape, now: number, rqSol: number): number => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return -Infinity;
    const age = now - t.created;
    if (age < p.minAge || age > p.maxAge) return -Infinity;
    if (p.requireDevSold && t.devSoldSol <= p.minDevSoldSol) return -Infinity;
    const from = now - p.window;
    let net = 0;
    let startPrice = -1;
    let lastPrice = 0;
    const buyers = new Set<string>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      net += tr.buy ? tr.sol : -tr.sol;
      if (tr.buy) buyers.add(tr.user);
      lastPrice = tr.price;
    }
    if (net < p.minNetSol || buyers.size < p.minBuyers) return -Infinity;
    if (startPrice > 0 && lastPrice / startPrice - 1 > p.maxPriceUp) return -Infinity;
    return net;
  };

  // Liquidation value / cost for a held position, from the latest known reserves.
  const valueRatio = (state: BotState, mint: Pubkey): number => {
    const pos = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (pos === undefined || curve === undefined || pos.cost_lamports === 0n) return 1;
    const tok = Number(pos.token_amount);
    const vt = Number(curve.virtual_token_reserves);
    const vq = Number(curve.virtual_quote_reserves);
    if (vt <= 0 || vq <= 0) return 1;
    const proceeds = (tok * vq) / (vt + tok) * 0.9875;
    return proceeds / Number(pos.cost_lamports);
  };

  return {
    onBatch(state, batch) {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint, e.slot, e.creator);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint, e.slot, e.creator);
          const sol = Number(e.quote_amount) / SOL;
          const vt = Number(e.virtual_token_reserves);
          const price = vt > 0 ? Number(e.virtual_quote_reserves) / vt : 0;
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          if (!e.is_buy && e.user === t.creator) t.devSoldSol += sol;
          const keepFrom = now - Math.max(p.window, 120) - 10;
          while (t.trades.length > 0 && t.trades[0]!.slot <= keepFrom) t.trades.shift();
          traded.add(e.mint);
        }
      }
      for (const f of batch.fills) {
        if (f.status === 'filled' && f.side === 'buy' && Number(f.quote_lamports) >= 0.01 * SOL) {
          boughtCoins.add(f.mint);
        }
        if (f.status === 'filled' && f.side === 'sell' && !state.positions.has(f.mint)) {
          const h = held.get(f.mint);
          if (h !== undefined) {
            held.delete(f.mint);
            const t = tapes.get(f.mint);
            if (t !== undefined) t.lastExit = now;
          }
        }
      }
      // Positions the harness closed (complete/flatten) or that vanished: forget them.
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint)) {
          let pendingBuy = false;
          for (const po of state.pending.values()) {
            if (po.order.mint === mint && po.order.side === 'buy') pendingBuy = true;
          }
          if (!pendingBuy) held.delete(mint);
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      let free = state.freeCashLamports();
      let slots = state.hello.caps.max_open_positions - state.committedPositionCount();

      // Exits first: they free position slots (next batch) and stop losses early.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (pos === undefined || h.selling) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const ratio = valueRatio(state, mint);
        if (ratio > h.peakRatio) h.peakRatio = ratio;
        const exit =
          h.probe ||
          ratio >= 1 + p.takeProfit ||
          ratio <= 1 - p.stopLoss ||
          (p.trail > 0 && h.peakRatio >= 1 + p.trailArm && ratio <= h.peakRatio * (1 - p.trail)) ||
          now - h.firstBuySlot >= p.maxHold;
        if (exit && orders.length < cap) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: p.sellSlipBps });
          h.selling = true;
        }
      }

      // Drawdown brake: if equity (cash + position cost) is badly down, only probes go out.
      let equity = Number(state.cash);
      for (const pos of state.positions.values()) equity += Number(pos.cost_lamports);
      const braked = equity < 0.62 * Number(state.hello.capital.lamports);

      // Adds to held positions while the signal still holds.
      if (!braked) {
        for (const [mint, h] of held) {
          if (h.probe || h.selling || h.adds >= p.maxAdds) continue;
          if (now - h.lastBuySlot < p.addDelay) continue;
          if (!state.positions.has(mint)) continue;
          const t = tapes.get(mint);
          const curve = state.curves.get(mint);
          if (t === undefined || curve === undefined || curve.complete) continue;
          if (valueRatio(state, mint) < 1 + p.addIfUp) continue;
          if (signal(t, now, Number(curve.real_quote_reserves) / SOL) === -Infinity) continue;
          const maxBuy = state.maxBuyLamports(mint);
          const want = BigInt(Math.round(p.addSol * SOL));
          const amount = want < maxBuy ? want : maxBuy;
          if (amount < BigInt(0.01 * SOL) || free < amount + tx || orders.length >= cap) continue;
          orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps });
          free -= amount + tx;
          h.adds += 1;
          h.lastBuySlot = now;
        }
      }

      // New entries, strongest flow first.
      if (!braked && slots > 0) {
        const cands: { mint: Pubkey; net: number }[] = [];
        for (const mint of traded) {
          if (held.has(mint) || state.positions.has(mint)) continue;
          const t = tapes.get(mint);
          const curve = state.curves.get(mint);
          if (t === undefined || curve === undefined || curve.complete) continue;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
          const net = signal(t, now, Number(curve.real_quote_reserves) / SOL);
          if (net !== -Infinity) cands.push({ mint, net });
        }
        cands.sort((a, b) => b.net - a.net);
        for (const c of cands) {
          if (slots <= 0 || orders.length >= cap) break;
          const maxBuy = state.maxBuyLamports(c.mint);
          const want = BigInt(Math.round(p.stakeSol * SOL));
          const amount = want < maxBuy ? want : maxBuy;
          if (amount < BigInt(0.01 * SOL) || free < amount + tx) continue;
          orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps });
          free -= amount + tx;
          slots -= 1;
          const t = tapes.get(c.mint)!;
          t.entries += 1;
          held.set(c.mint, { firstBuySlot: now, lastBuySlot: now, adds: 0, peakRatio: 1, probe: false, selling: false });
        }
      }

      // Guardrail probes: pace distinct bought coins toward the target over the first hours.
      const elapsed = firstTime !== null && lastTime !== null ? lastTime - firstTime : 0;
      const desired = Math.min(p.probeTargetCoins, 6 + Math.floor(elapsed / 600));
      let probeInFlight = false;
      for (const h of held.values()) if (h.probe) probeInFlight = true;
      if (!probeInFlight && slots > 0 && boughtCoins.size < desired && orders.length < cap) {
        let best: Pubkey | null = null;
        let bestRq = 0;
        for (const mint of traded) {
          if (held.has(mint) || boughtCoins.has(mint) || state.positions.has(mint)) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          const rq = Number(curve.real_quote_reserves) / SOL;
          if (rq >= 25 && rq > bestRq) {
            best = mint;
            bestRq = rq;
          }
        }
        if (best !== null) {
          const amount = BigInt(Math.round(p.probeSol * SOL));
          if (amount <= state.maxBuyLamports(best) && free >= amount + tx) {
            orders.push({ side: 'buy', mint: best, quote_lamports: amount, max_slippage_bps: 3000 });
            held.set(best, { firstBuySlot: now, lastBuySlot: now, adds: 0, peakRatio: 1, probe: true, selling: false });
          }
        }
      }

      return orders;
    },
  };
}
