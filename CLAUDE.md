# Dust Sweeper: notes for coding agents

Dust Sweeper finds small leftover token balances ("dust") on low-fee chains (Solana, Base, Arbitrum, Optimism, Polygon) and plans sweeping them into USDC, handing off to Jumper (by LI.FI) with the swap filled in. It never connects to a wallet or signs. Never add Ethereum mainnet: gas there costs more than the dust.

## Layout

- `core/` shared logic, zero dependencies: `scan.mjs` (find and classify dust), `sweep.mjs` (LI.FI quote → checked sweep plan + Jumper link), `chains.mjs` (chains and USDC addresses).
- `web/` the page (`public/`) and a tiny Node server with `/api/scan`, `/api/plan`, `/api/config`.
- `fixtures/demo.json` fixed demo wallets. Kane flows depend on their exact numbers.
- `kane/flows.json` plain-English checks Kane CLI runs in a real Chrome.

## The verification loop (do this after every change to `web/` or `core/`)

1. `npm test` must pass (offline tests with faked APIs).
2. `npm run verify` runs every Kane flow against the app (it starts the app on :3000 if needed).
3. If anything fails, read `kane/REPORT.md`: each failure has the objective, Kane's verdict, the failed steps and an evidence folder. Fix the **app**, then re-run just the failing flows: `npm run verify -- --only <id>,<id>`.
4. Finish with a full `npm run verify` so nothing else broke.

`npm run loop` automates steps 2–4 with you as the fixer (up to 3 rounds, logged in `kane/LOOP.md`).

## Rules

- Never edit `kane/flows.json`, `fixtures/demo.json` or tests to make a check pass. They describe what a user must see.
- Token names and symbols are attacker-controlled (scam airdrops). Insert them with `textContent`, never `innerHTML`.
- Never add wallet connection, key handling or signing. Swaps are approved by the user on Jumper.
- Jumper links must stay on the same chain and end in that chain's USDC.
- Scam-flagged tokens must never get a "Plan sweep" button, a plan or a Jumper link.
- Totals must equal the sum of the rounded rows a person sees.
- Keep everything dependency-free so judges can run it with plain Node 20+.
