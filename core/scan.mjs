// Finds "dust": small leftover token balances worth sweeping into USDC, across low-fee chains.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CHAINS, chainsFor, isEvmAddress, isSolanaAddress } from "./chains.mjs";
import { getJson, pool, rpc, UpstreamError } from "./http.mjs";

export const DEFAULTS = { minUsd: 0.1, maxUsd: 10 };
export const DEMO_EVM = "0xd0570000000000000000000000000000000d0570";
export const DEMO_SOLANA = "DemoDust111111111111111111111111111111111111";
export const DEMO_EMPTY = "0x0000000000000000000000000000000000000e70";

const SPAM_WORDS = /(https?:|www\.|\.com|\.io|\.xyz|\.org|t\.me|claim|airdrop|visit|reward|voucher|\$\s?\d)/i;

const fixturePath = fileURLToPath(new URL("../fixtures/demo.json", import.meta.url));
let fixtures;
// The plugin bundle inlines the fixtures as a global, since it ships as a single file.
const demo = () => (fixtures ??= globalThis.__DUST_FIXTURES__ ?? JSON.parse(readFileSync(fixturePath, "utf8")));

export function isDemo(address) {
  return [DEMO_EVM, DEMO_SOLANA, DEMO_EMPTY].includes(address);
}

export function toUnits(raw, decimals) {
  const s = BigInt(raw).toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = decimals ? s.slice(-decimals).replace(/0+$/, "") : "";
  return frac ? `${whole}.${frac}` : whole;
}

// Decide what to do with one holding. Order matters: safety checks come before value checks.
export function classify(t, { minUsd, maxUsd }) {
  const chain = CHAINS[t.chain];
  if (t.address.toLowerCase() === chain.usdc.toLowerCase()) return { status: "usdc", reason: "Already USDC" };
  if (t.flagged || SPAM_WORDS.test(`${t.name} ${t.symbol}`)) {
    return { status: "spam", reason: "Looks like a scam airdrop. Don't touch it: interacting with these can drain a wallet." };
  }
  if (t.usd == null) return { status: "unpriced", reason: "No market price, so it can't be swapped safely" };
  if (t.usd < minUsd) return { status: "too_small", reason: `Worth less than $${minUsd.toFixed(2)}, below what a swap returns after fees` };
  if (t.usd > maxUsd) return { status: "not_dust", reason: `Worth more than $${maxUsd}, so it's not dust` };
  return { status: "sweep", reason: "Sweepable into USDC" };
}

function finish(address, holdings, opts, errors, source) {
  const items = holdings
    .map((t) => ({ ...t, ...classify(t, opts) }))
    .sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
  const sweepable = items.filter((t) => t.status === "sweep");
  return {
    address,
    source,
    chains: [...new Set(items.map((t) => t.chain))],
    thresholds: opts,
    items,
    summary: {
      tokens: items.length,
      sweepable: sweepable.length,
      // Sum the rounded row values, so the total always matches the rows a person sees.
      sweepable_usd: sweepable.reduce((s, t) => s + Math.round(t.usd * 100), 0) / 100,
      spam: items.filter((t) => t.status === "spam").length,
    },
    errors,
    checked_at: new Date().toISOString(),
  };
}

async function lifiToken(chain, token) {
  try {
    const t = await getJson(`https://li.quest/v1/token?chain=${CHAINS[chain].lifiId}&token=${token}`, { timeoutMs: 6000 });
    return { price: t.priceUSD != null ? Number(t.priceUSD) : null, decimals: t.decimals, symbol: t.symbol, name: t.name };
  } catch {
    return null;
  }
}

async function scanEvm(chain, address) {
  const c = CHAINS[chain];
  const rows = await getJson(`${c.blockscout}/api/v2/addresses/${address}/token-balances`, { timeoutMs: 9000 });
  const erc20 = (Array.isArray(rows) ? rows : rows.items ?? []).filter((r) => r.token?.type === "ERC-20" && BigInt(r.value ?? 0) > 0n);
  return pool(erc20, 6, async (r) => {
    const tok = r.token;
    const tokenAddress = (tok.address_hash ?? tok.address).toLowerCase();
    const decimals = Number(tok.decimals ?? 18);
    let price = tok.exchange_rate != null ? Number(tok.exchange_rate) : null;
    if (price == null) price = (await lifiToken(chain, tokenAddress))?.price ?? null;
    const amount = toUnits(r.value, decimals);
    return {
      chain,
      address: tokenAddress,
      symbol: tok.symbol ?? "?",
      name: tok.name ?? "Unknown token",
      decimals,
      raw: String(r.value),
      amount,
      price,
      usd: price == null ? null : Number(amount) * price,
      flagged: tok.reputation != null && tok.reputation !== "ok",
    };
  });
}

async function scanSolana(address) {
  const c = CHAINS.solana;
  const programs = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
  const lists = await Promise.all(programs.map((programId) => rpc(c.rpc, "getTokenAccountsByOwner", [address, { programId }, { encoding: "jsonParsed" }])));
  const held = lists
    .flatMap((l) => l.value)
    .map((a) => a.account.data.parsed.info)
    .filter((i) => BigInt(i.tokenAmount.amount) > 0n);
  return pool(held, 6, async (i) => {
    const meta = await lifiToken("solana", i.mint);
    const decimals = i.tokenAmount.decimals;
    const amount = toUnits(i.tokenAmount.amount, decimals);
    const price = meta?.price ?? null;
    return {
      chain: "solana",
      address: i.mint,
      symbol: meta?.symbol ?? "?",
      name: meta?.name ?? "Unknown token",
      decimals,
      raw: i.tokenAmount.amount,
      amount,
      price,
      usd: price == null ? null : Number(amount) * price,
      flagged: false,
    };
  });
}

export async function scanWallet(address, options = {}) {
  const opts = { minUsd: Number(options.minUsd ?? DEFAULTS.minUsd), maxUsd: Number(options.maxUsd ?? DEFAULTS.maxUsd) };
  if (!(opts.minUsd >= 0) || !(opts.maxUsd > opts.minUsd)) throw new UpstreamError("maxUsd must be greater than minUsd", 400);
  if (!isEvmAddress(address) && !isSolanaAddress(address)) {
    throw new UpstreamError("That isn't a wallet address. Use a 0x… EVM address or a Solana address.", 400);
  }
  const wanted = (options.chains?.length ? options.chains : chainsFor(address)).filter((k) => chainsFor(address).includes(k));

  if (isDemo(address)) {
    const all = demo().wallets[address] ?? [];
    return finish(address, all.filter((t) => wanted.includes(t.chain)).map((t) => ({ ...t, usd: t.price == null ? null : Number(t.amount) * t.price })), opts, [], "demo");
  }

  const errors = [];
  const results = await Promise.all(wanted.map(async (chain) => {
    try {
      return chain === "solana" ? await scanSolana(address) : await scanEvm(chain, address);
    } catch (e) {
      errors.push({ chain, error: e.message });
      return [];
    }
  }));
  return finish(address, results.flat(), opts, errors, "live");
}
