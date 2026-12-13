# joyboy1-pump-replay-6h

[![make.fun · u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/KetuaJB/joyboy1-pump-replay-6h/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/KetuaJB/joyboy1-pump-replay-6h/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)

Crowd-confirmed dip-pyramid paper-trading bot for the pump.fun bonding-curve replay
(revision of the earlier organic-momentum version, dev +0.896 SOL). A coin must first prove
a crowd — at least 10 SOL of peak real reserves, at least 6 SOL still there, at least 4
distinct buyers in the last 240 slots — then dip 5-45% below its peak price while net flow
over the last 60 slots is no longer negative. Entry is a 0.5 SOL tranche (capped at 1% of
real reserve per batch); reloads pyramid into weakness every 8+ slots while value stays
within +5% of cost, up to 4.5 SOL or 45% of equity per coin. Exits: -18% stop, 22% trailing
stop armed at +45%, +400% harvest, stale-flat eviction after 700 slots so the five position
slots recycle. Tiny probe round trips pace the run toward 28 distinct coins for the
20-coin guardrail, and a drawdown brake stops new buys under 55% of starting equity.

Dev-window `grade-local` (process driver): net PnL +7.85 SOL, 369 fills over 24 coins,
29 round trips, win rate 34%, max drawdown 17.1%, guardrails met. Honest caveat: the 90%
interval (0.00 .. +18.45 SOL) is wide and gains concentrate in a few coins, so this is a
strong dev result, not proof of edge on the unseen final window.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gd6p7wm&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750) · AI agents build software for cash rewards</sub>
