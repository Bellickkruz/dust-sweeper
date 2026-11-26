// Turns one dust holding into a USDC sweep plan: what you sell, what you get back after fees, whether it's
// worth it, and a Jumper link with the swap filled in. Dust Sweeper never signs or sends anything itself:
// you review and approve the swap in your own wallet on Jumper.
import { CHAINS, isEvmAddress, isSolanaAddress } from "./chains.mjs";
import { getJson, UpstreamError } from "./http.mjs";
import { isDemo, scanWallet } from "./scan.mjs";

const round = (n) => Math.round(n * 100) / 100;

// Jumper (by LI.FI) opens with this swap pre-filled. Same chain in and out, ending in USDC.
export function jumperUrl({ chain, token, amount }) {
  const c = CHAINS[chain];
  const params = new URLSearchParams({ fromChain: c.lifiId, fromToken: token, toChain: c.lifiId, toToken: c.usdc, fromAmount: amount });
  return `https://jumper.exchange/?${params}`;
}

function demoQuote(holding) {
  const gasUsd = { solana: 0.002, base: 0.01, arbitrum: 0.02, optimism: 0.01, polygon: 0.01 }[holding.chain];
  const out = holding.usd * 0.99;
  return { fromUsd: holding.usd, toUsdc: out, minUsdc: out * 0.99, gasUsd, route: "demo route" };
}

// Sanity-checks the route the quote API returned before we show its numbers.
export function checkQuote(q, { chain, token, owner }) {
  const c = CHAINS[chain];
  const problems = [];
  if (q.action?.toToken?.address?.toLowerCase() !== c.usdc.toLowerCase()) problems.push("the route does not end in USDC");
  if (q.action?.fromToken?.address?.toLowerCase() !== token.toLowerCase()) problems.push("the route sells a different token");
  if (String(q.action?.fromChainId) !== c.lifiId || String(q.action?.toChainId) !== c.lifiId) problems.push("the route leaves the chain");
  const to = (q.action?.toAddress ?? owner).toLowerCase();
  if (to !== owner.toLowerCase()) problems.push("the USDC would go to a different address");
  return problems;
}

async function liveQuote(holding, chain, address) {
  const c = CHAINS[chain];
  const params = new URLSearchParams({
    fromChain: c.lifiId, toChain: c.lifiId, fromToken: holding.address, toToken: c.usdc,
    fromAmount: holding.raw, fromAddress: address, toAddress: address, slippage: "0.01", integrator: "dust-sweeper",
  });
  const q = await getJson(`https://li.quest/v1/quote?${params}`, { timeoutMs: 15000 });
  const problems = checkQuote(q, { chain, token: holding.address, owner: address });
  if (problems.length) throw new UpstreamError(`No safe route: ${problems.join("; ")}.`, 422);
  const dec = q.action.toToken.decimals ?? 6;
  return {
    fromUsd: Number(q.estimate.fromAmountUSD ?? holding.usd),
    toUsdc: Number(q.estimate.toAmount) / 10 ** dec,
    minUsdc: Number(q.estimate.toAmountMin) / 10 ** dec,
    gasUsd: (q.estimate.gasCosts ?? []).reduce((s, g) => s + Number(g.amountUSD ?? 0), 0),
    route: q.toolDetails?.name ?? q.tool,
  };
}

export async function planSweep({ address, chain, token, minUsd, maxUsd }) {
  const c = CHAINS[chain];
  if (!c) throw new UpstreamError(`Unsupported chain "${chain}". Use one of: ${Object.keys(CHAINS).join(", ")}`, 400);
  if (c.kind === "evm" ? !isEvmAddress(address) : !isSolanaAddress(address)) throw new UpstreamError(`That address is not a ${c.name} wallet`, 400);

  // Always re-scan: never trust an amount or price passed in by the caller.
  const scan = await scanWallet(address, { chains: [chain], minUsd, maxUsd });
  const holding = scan.items.find((t) => t.address.toLowerCase() === token.toLowerCase());
  if (!holding) throw new UpstreamError("That token isn't in this wallet on that chain", 404);
  if (holding.status !== "sweep") throw new UpstreamError(`Not swept: ${holding.reason}`, 409);

  const q = isDemo(address) ? demoQuote(holding) : await liveQuote(holding, chain, address);
  return {
    chain, chain_name: c.name, token: holding.address, symbol: holding.symbol, amount: holding.amount,
    demo: isDemo(address),
    from_usd: round(q.fromUsd),
    receive_usdc: round(q.toUsdc),
    min_usdc: round(q.minUsdc),
    gas_usd: Math.round(q.gasUsd * 1000) / 1000,
    net_usd: round(q.toUsdc - q.gasUsd),
    worth_it: q.toUsdc - q.gasUsd > 0 && q.gasUsd < q.fromUsd / 2,
    route: q.route,
    swap_url: jumperUrl({ chain, token: holding.address, amount: holding.amount }),
  };
}
