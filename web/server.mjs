// Dust Sweeper web app: a tiny zero-dependency server for the page and its JSON API.
//   GET /api/scan?address=…&chains=base,arbitrum&min=0.1&max=10
//   GET /api/plan?address=…&chain=base&token=0x…
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { scanWallet, DEMO_EVM, DEMO_SOLANA, DEMO_EMPTY } from "../core/scan.mjs";
import { planSweep } from "../core/sweep.mjs";
import { CHAINS } from "../core/chains.mjs";

const PUBLIC = fileURLToPath(new URL("./public/", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function api(url, res) {
  const q = url.searchParams;
  try {
    if (url.pathname === "/api/config") {
      return send(res, 200, { demo: { evm: DEMO_EVM, solana: DEMO_SOLANA, empty: DEMO_EMPTY }, chains: Object.values(CHAINS).map(({ key, name, kind }) => ({ key, name, kind })) });
    }
    if (url.pathname === "/api/scan") {
      const chains = q.get("chains") ? q.get("chains").split(",").filter(Boolean) : undefined;
      return send(res, 200, await scanWallet((q.get("address") ?? "").trim(), { chains, minUsd: q.get("min") ?? undefined, maxUsd: q.get("max") ?? undefined }));
    }
    if (url.pathname === "/api/plan") {
      return send(res, 200, await planSweep({ address: (q.get("address") ?? "").trim(), chain: q.get("chain"), token: q.get("token") ?? "", minUsd: q.get("min") ?? undefined, maxUsd: q.get("max") ?? undefined }));
    }
    return send(res, 404, { error: "Not found" });
  } catch (e) {
    const status = e.status >= 400 && e.status < 600 ? e.status : 502;
    return send(res, status, { error: e.message || "Something went wrong" });
  }
}

export function startServer(port = Number(process.env.PORT ?? 3000)) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (req.method !== "GET") return send(res, 405, { error: "GET only" });
    if (url.pathname.startsWith("/api/")) return api(url, res);
    const rel = url.pathname === "/" ? "index.html" : normalize(url.pathname).replace(/^([/\\])+/, "");
    const file = join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC)) return send(res, 403, "Forbidden", "text/plain");
    try {
      send(res, 200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
    } catch {
      send(res, 404, "Not found", "text/plain");
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startServer();
  console.log(`Dust Sweeper running at http://localhost:${server.address().port}`);
}
