// Entrypoint for the crowd-confirmed dip-pyramid replay bot.
// The harness speaks the agent-fun/replay/v2 batch protocol over stdio; the vendored
// shim in vendor/ handles framing, and strategy.ts holds every trading decision.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const strategy = createStrategy(DEFAULT_PARAMS);
await runBot(strategy);
