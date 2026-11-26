export class UpstreamError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function getJson(url, { timeoutMs = 8000, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
  } catch {
    throw new UpstreamError(`${new URL(url).host} did not answer in time`, 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new UpstreamError(body?.message || body?.error || `${new URL(url).host} returned HTTP ${res.status}`, res.status);
  return body;
}

export async function rpc(url, method, params, { timeoutMs = 8000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch {
    throw new UpstreamError(`${new URL(url).host} did not answer in time`, 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.error) throw new UpstreamError(body?.error?.message || `${new URL(url).host} RPC error`, res.status);
  return body.result;
}

// Run async jobs with a small concurrency cap so public APIs don't rate-limit us.
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
