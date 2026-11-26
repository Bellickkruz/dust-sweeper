# Dust Sweeper

**Your wallet has crumbs. Sweep them into USDC.**

Most crypto wallets collect dust: $0.19 of BRETT, $0.96 of ARB, $3 of some token from an old trade, spread across chains and too small to bother with one by one. Dust Sweeper finds it, prices it, flags scam airdrops, and shows exactly what each crumb turns into as USDC after network fees, only on chains where a swap costs cents: **Solana, Base, Arbitrum, Optimism and Polygon**.

Paste any wallet address and you get:

- every token, sorted into sweepable dust, too small, not dust, no price, or scam
- a total that always equals the rows you see
- a sweep plan per token: what you sell, what you receive, the network fee, what you keep, and whether it's worth it, from a live LI.FI quote
- a **Sweep on Jumper** button that opens Jumper (LI.FI's swap site) with the swap already filled in, so you approve it in your own wallet

Dust Sweeper never connects to your wallet, holds keys or signs anything.

Every screen is verified in a real Chrome by **Kane CLI**, and Kane's results feed straight back to the coding agent that fixes the app.

## Quick start

Needs Node 20+ and Google Chrome. No `npm install`: there are no dependencies.

```bash
npm start            # http://localhost:3000 → try "Demo EVM wallet"
npm test             # offline tests: classification, totals, refusals, live paths with faked APIs, Jumper links
```

## Kane CLI: build → verify → fix → verify

```bash
npm install -g @testmuai/kane-cli
kane-cli login

npm run verify                         # 9 plain-English flows in kane/flows.json → kane/REPORT.md
npm run verify -- --headed             # watch Chrome do it
LIVE_WALLET=0x… npm run verify -- --live   # also scan a real wallet
npm run loop                           # closed loop with Claude Code (or AGENT_CMD="codex exec")
```

How the loop closes:

1. `scripts/verify.mjs` runs each flow with `kane-cli run "<objective>" --url … --agent --headless`, reads Kane's NDJSON stream (`run_end` status, reason, failed steps, evidence folder, Test Manager link) and writes `kane/REPORT.md` + `kane/report.json`.
2. `scripts/loop.mjs` hands the failures to the coding agent (`claude -p`), with strict rules in `CLAUDE.md`: fix the app, never the checks.
3. Kane re-runs only what failed, then everything once more to catch regressions. Each round is logged in `kane/LOOP.md`.

The flows check what a user would check: the total equals the sum of the rows; scam tokens never get a sweep button; unchecking a chain updates the total; the sweep plan shows what you keep after fees; bad addresses are rejected; empty wallets say so.

## Safety

- **Read-only.** No wallet connection, no keys, no signing. You approve swaps yourself on Jumper.
- **Scam airdrops are flagged, not swept.** These are tokens whose names push a website, "claim" or "reward", or that the explorer flags. They never get a sweep button, and the API refuses to plan them.
- **Re-scans before every plan.** It never trusts an amount or price sent by the page.
- **Quotes are sanity-checked.** The route must stay on the same chain, end in USDC and pay the same wallet, or no plan is shown.
- **Untrusted text stays text.** Token names are inserted with `textContent`, never as HTML.

## Data sources

LI.FI (quotes and token prices), Blockscout (EVM token balances), Solana public RPC (SPL balances), and Jumper (swap links). All are free, with no API keys.

## Built for the KaneCLI Online Hackathon

Everything in this repo was written during the hackathon (12–26 Nov 2026), with Claude as the coding agent. License: MIT.
