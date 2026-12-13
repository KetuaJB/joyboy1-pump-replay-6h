// joyboy1-pump-replay-6h: organic-momentum paper-trading bot for the pump.fun 6h replay.
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and the protocol shim
// is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte in vendor/.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
