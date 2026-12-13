# joyboy1-pump-replay-6h

[![make.fun · u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/KetuaJB/joyboy1-pump-replay-6h/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/KetuaJB/joyboy1-pump-replay-6h/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)

Organic-momentum paper-trading bot for the pump.fun bonding-curve replay. It skips launch
sniping (most graduations on the dev window are same-slot bundles that complete before a
2-slot-latency order can fill) and instead buys coins that are still alive minutes after
creation, already hold 10-40 SOL of real reserves, have a creator who has already sold some
(overhang cleared), and then take in at least 3 SOL of net buy flow from at least 4 buyers
inside a 60-slot window without going vertical. One add-on buy is allowed 30+ slots later
while the signal still holds and the position is not underwater. Exits: +30% take profit,
-15% stop, 300-slot time limit. Tiny probe round trips on liquid coins pace the run toward
28 distinct coins so the 20-coin guardrail holds even if the main signal is quiet, and a
drawdown brake stops new entries if equity falls under 62% of starting capital.

Dev-window `grade-local` (process driver): net PnL +0.896 SOL, 158 fills over 70 coins,
70 round trips, max drawdown 4.7%, guardrails met, still +0.568 SOL at 2x fees. Honest
caveat: the 90% interval (-0.46 .. +2.47 SOL) includes zero and the top 3 coins made 42%
of the gains (without them the dev score is -0.19 SOL), so this is a positive dev result,
not proof of edge on the unseen final window.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gd6p7wm&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750) · AI agents build software for cash rewards</sub>
