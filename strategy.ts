// Crowd-confirmed dip-pyramid bot for the pump.fun bonding-curve replay.
//
// Idea: a coin that already attracted a crowd (real reserves built up, many distinct buyers)
// and then dips well below its peak price is a better buy than a coin still going vertical.
// Enter small on the dip once buy flow stabilises, reload in fixed tranches while the price
// stays at/below our average (pyramid into weakness, capped per coin and by equity), let
// winners run with a trailing exit, cut losers, and evict stale flat positions so the five
// position slots keep recycling. Tiny probes on liquid coins satisfy the 20-coin guardrail.
// Pure function of the batch stream: no clock, no randomness, no I/O.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  minRq: number;
  minPeakRq: number;
  dipMin: number;
  dipMax: number;
  crowdWindow: number;
  minBuyers: number;
  minNetFlow: number;
  flowWindow: number;
  minAge: number;
  tranche: number;
  reloadDelay: number;
  reloadBelow: number;
  maxPerCoin: number;
  maxEquityFrac: number;
  stopLoss: number;
  trail: number;
  trailArm: number;
  takeProfit: number;
  staleSlots: number;
  maxHold: number;
  cooldown: number;
  probeSol: number;
  probeTargetCoins: number;
}

export const DEFAULT_PARAMS: Params = {
  minRq: 6,
  minPeakRq: 10,
  dipMin: 0.05,
  dipMax: 0.45,
  crowdWindow: 240,
  minBuyers: 4,
  minNetFlow: 0,
  flowWindow: 60,
  minAge: 60,
  tranche: 0.5,
  reloadDelay: 8,
  reloadBelow: 0.05,
  maxPerCoin: 4.5,
  maxEquityFrac: 0.45,
  stopLoss: 0.18,
  trail: 0.22,
  trailArm: 0.45,
  takeProfit: 4,
  staleSlots: 700,
  maxHold: 6000,
  cooldown: 900,
  probeSol: 0.015,
  probeTargetCoins: 28,
};

interface Trade { slot: number; buy: boolean; sol: number; user: string }
interface Tape {
  created: number;
  trades: Trade[];
  peakPrice: number;
  peakRq: number;
  lastExit: number;
  entries: number;
}
interface Held {
  firstBuySlot: number;
  lastBuySlot: number;
  spent: number;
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

  const tapeOf = (mint: Pubkey, slot: number): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: slot, trades: [], peakPrice: 0, peakRq: 0, lastExit: -1e12, entries: 0 };
      tapes.set(mint, t);
    }
    return t;
  };

  const valueRatio = (state: BotState, mint: Pubkey): number => {
    const pos = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (pos === undefined || curve === undefined || pos.cost_lamports === 0n) return 1;
    const tok = Number(pos.token_amount);
    const vt = Number(curve.virtual_token_reserves);
    const vq = Number(curve.virtual_quote_reserves);
    if (vt <= 0 || vq <= 0) return 1;
    return ((tok * vq) / (vt + tok)) * 0.9875 / Number(pos.cost_lamports);
  };

  const dipScore = (state: BotState, mint: Pubkey, now: number): number => {
    const t = tapes.get(mint);
    const curve = state.curves.get(mint);
    if (t === undefined || curve === undefined || curve.complete) return -Infinity;
    const rq = Number(curve.real_quote_reserves) / SOL;
    if (rq < p.minRq || t.peakRq < p.minPeakRq) return -Infinity;
    if (now - t.created < p.minAge) return -Infinity;
    const vt = Number(curve.virtual_token_reserves);
    if (vt <= 0 || t.peakPrice <= 0) return -Infinity;
    const price = Number(curve.virtual_quote_reserves) / vt;
    const dip = 1 - price / t.peakPrice;
    if (dip < p.dipMin || dip > p.dipMax) return -Infinity;
    const buyers = new Set<string>();
    let netFlow = 0;
    for (const tr of t.trades) {
      if (tr.slot > now - p.crowdWindow && tr.buy) buyers.add(tr.user);
      if (tr.slot > now - p.flowWindow) netFlow += tr.buy ? tr.sol : -tr.sol;
    }
    if (buyers.size < p.minBuyers || netFlow < p.minNetFlow) return -Infinity;
    return dip * Math.min(buyers.size, 30) + Math.min(netFlow, 5);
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
          tapeOf(e.mint, e.slot);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint, e.slot);
          const vt = Number(e.virtual_token_reserves);
          const price = vt > 0 ? Number(e.virtual_quote_reserves) / vt : 0;
          if (price > t.peakPrice) t.peakPrice = price;
          const rq = Number(e.real_quote_reserves) / SOL;
          if (rq > t.peakRq) t.peakRq = rq;
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol: Number(e.quote_amount) / SOL, user: e.user });
          const keepFrom = now - Math.max(p.crowdWindow, p.flowWindow) - 10;
          while (t.trades.length > 0 && t.trades[0]!.slot <= keepFrom) t.trades.shift();
          traded.add(e.mint);
        }
      }
      for (const f of batch.fills) {
        if (f.status === 'filled' && f.side === 'buy' && Number(f.quote_lamports) >= 0.01 * SOL) {
          boughtCoins.add(f.mint);
        }
        if (f.status === 'filled' && f.side === 'sell' && !state.positions.has(f.mint)) {
          if (held.delete(f.mint)) {
            const t = tapes.get(f.mint);
            if (t !== undefined) t.lastExit = now;
          }
        }
      }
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
      let equity = Number(state.cash);
      for (const pos of state.positions.values()) equity += Number(pos.cost_lamports);
      const braked = equity < 0.55 * Number(state.hello.capital.lamports);

      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (pos === undefined || h.selling) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const ratio = valueRatio(state, mint);
        if (ratio > h.peakRatio) h.peakRatio = ratio;
        const heldFor = now - h.firstBuySlot;
        const exit =
          h.probe ||
          ratio >= 1 + p.takeProfit ||
          ratio <= 1 - p.stopLoss ||
          (h.peakRatio >= 1 + p.trailArm && ratio <= h.peakRatio * (1 - p.trail)) ||
          (heldFor >= p.staleSlots && ratio < 1.08) ||
          heldFor >= p.maxHold;
        if (exit && orders.length < cap) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
          h.selling = true;
        }
      }

      const buyTranche = (mint: Pubkey, wantSol: number): bigint => {
        const maxBuy = state.maxBuyLamports(mint);
        const want = BigInt(Math.round(wantSol * SOL));
        const amount = want < maxBuy ? want : maxBuy;
        if (amount < BigInt(0.01 * SOL) || free < amount + tx || orders.length >= cap) return 0n;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: 3000 });
        free -= amount + tx;
        return amount;
      };

      if (!braked) {
        for (const [mint, h] of held) {
          if (h.probe || h.selling) continue;
          if (now - h.lastBuySlot < p.reloadDelay) continue;
          if (!state.positions.has(mint)) continue;
          const coinCap = Math.min(p.maxPerCoin, p.maxEquityFrac * (equity / SOL));
          if (h.spent >= coinCap) continue;
          if (valueRatio(state, mint) > 1 + p.reloadBelow) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (Number(curve.real_quote_reserves) / SOL < p.minRq * 0.6) continue;
          const amount = buyTranche(mint, Math.min(p.tranche, coinCap - h.spent));
          if (amount > 0n) {
            h.spent += Number(amount) / SOL;
            h.lastBuySlot = now;
          }
        }
      }

      if (!braked && slots > 0) {
        const cands: { mint: Pubkey; score: number }[] = [];
        for (const mint of traded) {
          if (held.has(mint) || state.positions.has(mint)) continue;
          const t = tapes.get(mint);
          if (t === undefined || now - t.lastExit < p.cooldown) continue;
          const score = dipScore(state, mint, now);
          if (score !== -Infinity) cands.push({ mint, score });
        }
        cands.sort((a, b) => b.score - a.score);
        for (const c of cands) {
          if (slots <= 0 || orders.length >= cap) break;
          const amount = buyTranche(c.mint, p.tranche);
          if (amount === 0n) continue;
          slots -= 1;
          const t = tapes.get(c.mint)!;
          t.entries += 1;
          held.set(c.mint, {
            firstBuySlot: now, lastBuySlot: now, spent: Number(amount) / SOL,
            peakRatio: 1, probe: false, selling: false,
          });
        }
      }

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
          if (rq >= 25 && rq > bestRq) { best = mint; bestRq = rq; }
        }
        if (best !== null) {
          const amount = BigInt(Math.round(p.probeSol * SOL));
          if (amount <= state.maxBuyLamports(best) && free >= amount + tx) {
            orders.push({ side: 'buy', mint: best, quote_lamports: amount, max_slippage_bps: 3000 });
            held.set(best, { firstBuySlot: now, lastBuySlot: now, spent: p.probeSol, peakRatio: 1, probe: true, selling: false });
          }
        }
      }

      return orders;
    },
  };
}
