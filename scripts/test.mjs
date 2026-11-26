// Offline tests: every outside API (Blockscout, Solana RPC, LI.FI) is faked, so this runs anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, scanWallet, DEMO_EVM, DEMO_SOLANA, DEMO_EMPTY } from "../core/scan.mjs";
import { planSweep, checkQuote, jumperUrl } from "../core/sweep.mjs";

const opts = { minUsd: 0.1, maxUsd: 10 };
const tok = (o) => ({ chain: "base", address: "0x1111111111111111111111111111111111111111", name: "Token", symbol: "TOK", usd: 1, ...o });

test("classify: safety checks win over value", () => {
  assert.equal(classify(tok({ name: "Visit claim-now.xyz", usd: 5 }), opts).status, "spam");
  assert.equal(classify(tok({ flagged: true }), opts).status, "spam");
  assert.equal(classify(tok({ address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" }), opts).status, "usdc");
  assert.equal(classify(tok({ usd: null }), opts).status, "unpriced");
  assert.equal(classify(tok({ usd: 0.05 }), opts).status, "too_small");
  assert.equal(classify(tok({ usd: 44 }), opts).status, "not_dust");
  assert.equal(classify(tok({ usd: 4.2 }), opts).status, "sweep");
});

test("demo EVM wallet: total equals the sum of the rounded rows", async () => {
  const s = await scanWallet(DEMO_EVM);
  const rows = s.items.filter((t) => t.status === "sweep");
  assert.equal(rows.length, 6);
  assert.equal(s.summary.sweepable_usd, rows.reduce((a, t) => a + Math.round(t.usd * 100), 0) / 100);
  assert.equal(s.summary.sweepable_usd, 11.92);
  assert.equal(s.summary.spam, 2);
  assert.deepEqual(s.chains.sort(), ["arbitrum", "base", "optimism", "polygon"]);
});

test("chain filter and thresholds", async () => {
  const base = await scanWallet(DEMO_EVM, { chains: ["base"] });
  assert.ok(base.items.every((t) => t.chain === "base"));
  const wide = await scanWallet(DEMO_EVM, { maxUsd: 100 });
  assert.equal(wide.items.find((t) => t.symbol === "AERO").status, "sweep");
  await assert.rejects(scanWallet(DEMO_EVM, { minUsd: 5, maxUsd: 1 }), /maxUsd/);
});

test("demo Solana and empty wallets", async () => {
  const sol = await scanWallet(DEMO_SOLANA);
  assert.deepEqual(sol.items.filter((t) => t.status === "sweep").map((t) => t.symbol).sort(), ["Bonk", "JUP", "WIF"]);
  assert.equal(sol.summary.spam, 1);
  const empty = await scanWallet(DEMO_EMPTY);
  assert.equal(empty.items.length, 0);
  assert.equal(empty.summary.sweepable_usd, 0);
});

test("bad addresses are refused", async () => {
  await assert.rejects(scanWallet("hello"), /isn't a wallet address/);
  await assert.rejects(scanWallet("0x123"), /isn't a wallet address/);
});

test("demo sweep plans, Jumper links and refusals", async () => {
  const p = await planSweep({ address: DEMO_EVM, chain: "base", token: "0x4ed4e862860bed51a9570b96d89af5e1b0efefed" });
  assert.equal(p.demo, true);
  assert.equal(p.worth_it, true);
  assert.equal(p.receive_usdc, 4.18);
  assert.equal(p.net_usd, 4.17);
  const u = new URL(p.swap_url);
  assert.equal(u.origin, "https://jumper.exchange");
  assert.equal(u.searchParams.get("fromChain"), "8453");
  assert.equal(u.searchParams.get("toChain"), "8453");
  assert.equal(u.searchParams.get("fromToken"), "0x4ed4e862860bed51a9570b96d89af5e1b0efefed");
  assert.equal(u.searchParams.get("toToken"), "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  assert.equal(u.searchParams.get("fromAmount"), "812.4");
  await assert.rejects(planSweep({ address: DEMO_EVM, chain: "base", token: "0x9a1d000000000000000000000000000000000bad" }), /scam/);
  await assert.rejects(planSweep({ address: DEMO_EVM, chain: "base", token: "0x940181a94a35a4569e4529a3cdfb74e38fd98631" }), /not dust/);
  await assert.rejects(planSweep({ address: DEMO_EVM, chain: "ethereum", token: "0x00" }), /Unsupported chain/);
  await assert.rejects(planSweep({ address: DEMO_EVM, chain: "solana", token: "x" }), /not a Solana wallet/);
});

test("Solana Jumper link stays on Solana and ends in USDC", () => {
  const u = new URL(jumperUrl({ chain: "solana", token: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", amount: "2.1" }));
  assert.equal(u.searchParams.get("fromChain"), "1151111081099710");
  assert.equal(u.searchParams.get("toToken"), "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
});

test("checkQuote catches routes that leave the wallet or the chain", () => {
  const owner = "0x2222222222222222222222222222222222222222";
  const good = { action: { fromChainId: 8453, toChainId: 8453, fromToken: { address: "0xaa" }, toToken: { address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" }, toAddress: owner } };
  assert.deepEqual(checkQuote(good, { chain: "base", token: "0xAA", owner }), []);
  const bad = { action: { ...good.action, toChainId: 1, toAddress: "0x9999999999999999999999999999999999999999", toToken: { address: "0xdead" } } };
  assert.equal(checkQuote(bad, { chain: "base", token: "0xaa", owner }).length, 3);
});

// ---------- live paths with a faked network

const LIVE_EVM = "0x2222222222222222222222222222222222222222";
const DEGEN = "0x4ed4e862860bed51a9570b96d89af5e1b0efefed";
const SOL_WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

function fakeNetwork({ toAddress, failChain } = {}) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (u.includes("blockscout.com")) {
      if (failChain && u.includes(`${failChain}.blockscout`)) return json({ message: "rate limited" }, 429);
      if (!u.includes("base.blockscout")) return json([]);
      return json([
        { value: "812400000000000000000", token: { address_hash: DEGEN, decimals: "18", symbol: "DEGEN", name: "Degen", type: "ERC-20", exchange_rate: "0.0052", reputation: "ok" } },
        { value: "5", token: { address_hash: "0x7777777777777777777777777777777777777777", decimals: "0", symbol: "NFT", name: "Some NFT", type: "ERC-721" } },
      ]);
    }
    if (u.includes("api.mainnet-beta.solana.com")) {
      const body = JSON.parse(init.body);
      const legacy = body.params[1].programId.startsWith("Tokenkeg");
      return json({ jsonrpc: "2.0", id: 1, result: { value: legacy ? [{ account: { data: { parsed: { info: { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", tokenAmount: { amount: "2100000", decimals: 6 } } } } } }] : [] } });
    }
    if (u.includes("li.quest/v1/token")) return json({ priceUSD: "0.55", decimals: 6, symbol: "JUP", name: "Jupiter" });
    if (u.includes("li.quest/v1/quote")) {
      const q = new URL(u).searchParams;
      const sol = q.get("fromChain") === "1151111081099710";
      return json({
        tool: "x", toolDetails: { name: sol ? "Jupiter" : "Uniswap" },
        action: { fromChainId: Number(q.get("fromChain")), toChainId: Number(q.get("toChain")), fromToken: { address: q.get("fromToken") },
          toToken: { address: sol ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" : "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 }, toAddress: toAddress ?? q.get("toAddress") },
        estimate: { toAmount: "4180000", toAmountMin: "4130000", fromAmountUSD: "4.22", gasCosts: [{ amountUSD: "0.01" }] },
      });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  return () => { globalThis.fetch = real; };
}

test("live EVM scan reads Blockscout, skips NFTs, and plans with a live quote", async () => {
  const restore = fakeNetwork();
  try {
    const s = await scanWallet(LIVE_EVM);
    assert.equal(s.source, "live");
    assert.deepEqual(s.items.map((t) => t.symbol), ["DEGEN"]);
    assert.equal(s.summary.sweepable_usd, 4.22);
    const p = await planSweep({ address: LIVE_EVM, chain: "base", token: DEGEN });
    assert.equal(p.demo, false);
    assert.equal(p.receive_usdc, 4.18);
    assert.equal(p.route, "Uniswap");
    assert.equal(new URL(p.swap_url).searchParams.get("fromAmount"), "812.4");
  } finally { restore(); }
});

test("live: one chain failing doesn't break the others", async () => {
  const restore = fakeNetwork({ failChain: "arbitrum" });
  try {
    const s = await scanWallet(LIVE_EVM);
    assert.equal(s.items.length, 1);
    assert.deepEqual(s.errors.map((e) => e.chain), ["arbitrum"]);
  } finally { restore(); }
});

test("live: refuses a quote that sends the USDC elsewhere", async () => {
  const restore = fakeNetwork({ toAddress: "0x9999999999999999999999999999999999999999" });
  try { await assert.rejects(planSweep({ address: LIVE_EVM, chain: "base", token: DEGEN }), /different address/); } finally { restore(); }
});

test("live Solana scan and plan", async () => {
  const restore = fakeNetwork();
  try {
    const s = await scanWallet(SOL_WALLET);
    assert.equal(s.items[0].symbol, "JUP");
    assert.equal(s.items[0].status, "sweep");
    const p = await planSweep({ address: SOL_WALLET, chain: "solana", token: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" });
    assert.equal(p.route, "Jupiter");
    assert.equal(new URL(p.swap_url).searchParams.get("fromChain"), "1151111081099710");
  } finally { restore(); }
});
