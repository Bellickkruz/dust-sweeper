// Dust Sweeper page logic. Token names and symbols come from the chain and can be written by scammers,
// so they are only ever inserted with textContent, never as HTML.
const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const k of kids) node.append(k);
  return node;
};
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const cents = (usd) => Math.round(usd * 100);

let config;
let scan = null;
let hiddenChains = new Set();

const chainName = (key) => config.chains.find((c) => c.key === key)?.name ?? key;

function showError(message) {
  const box = $("#form-error");
  box.textContent = message;
  box.hidden = !message;
}

function setLoading(on, label = "") {
  $("#loading").hidden = !on;
  $("#loading-chains").textContent = label;
  $("#scan-btn").disabled = on;
  $("#scan-btn").textContent = on ? "Scanning…" : "Scan wallet";
}

function looksValid(address) {
  return /^0x[0-9a-fA-F]{40}$/.test(address) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
}

async function getJson(url) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({ error: "The server sent an unreadable answer." }));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

async function runScan(address) {
  showError("");
  $("#plan").hidden = true;
  if (!address) return showError("Enter a wallet address first.");
  if (!looksValid(address)) return showError("That isn't a wallet address. Use a 0x… EVM address or a Solana address.");
  const min = Number($("#min").value);
  const max = Number($("#max").value);
  if (!(min >= 0) || !(max > min)) return showError("The top of the dust range must be higher than the bottom.");

  const evm = address.startsWith("0x");
  setLoading(true, evm ? "Base, Arbitrum, Optimism and Polygon" : "Solana");
  $("#results").hidden = true;
  try {
    scan = await getJson(`/api/scan?address=${encodeURIComponent(address)}&min=${min}&max=${max}`);
    hiddenChains = new Set();
    render();
  } catch (e) {
    showError(e.message);
  } finally {
    setLoading(false);
  }
}

function render() {
  const visible = scan.items.filter((t) => !hiddenChains.has(t.chain));
  const sweep = visible.filter((t) => t.status === "sweep");
  const spam = visible.filter((t) => t.status === "spam");
  const other = visible.filter((t) => t.status !== "sweep" && t.status !== "spam");
  const totalCents = sweep.reduce((s, t) => s + cents(t.usd), 0);

  $("#results").hidden = false;
  $("#wallet-addr").textContent = scan.address;
  $("#source-note").textContent = scan.source === "demo" ? "Demo data, not a real wallet" : `Live data, checked ${new Date(scan.checked_at).toLocaleTimeString()}`;
  $("#total-usd").textContent = money(totalCents);
  $("#total-count").textContent = `${sweep.length} token${sweep.length === 1 ? "" : "s"}`;
  $("#spam-count").textContent = String(spam.length);
  $("#table-total").textContent = money(totalCents);

  const filter = $("#chain-filter");
  filter.replaceChildren(el("legend", { textContent: "Show chains" }));
  const scanned = scan.address.startsWith("0x") ? config.chains.filter((c) => c.kind === "evm") : config.chains.filter((c) => c.kind === "solana");
  for (const c of scanned) {
    const box = el("input", { type: "checkbox", checked: !hiddenChains.has(c.key) });
    box.addEventListener("change", () => {
      box.checked ? hiddenChains.delete(c.key) : hiddenChains.add(c.key);
      $("#plan").hidden = true;
      render();
    });
    filter.append(el("label", { className: "chip" }, box, c.name));
  }

  const errs = $("#chain-errors");
  errs.hidden = !scan.errors.length;
  errs.textContent = scan.errors.map((e) => `Couldn't read ${chainName(e.chain)}: ${e.error}.`).join(" ");

  const body = $("#sweep-table tbody");
  body.replaceChildren();
  for (const t of sweep) {
    const btn = el("button", { type: "button", className: "plan-btn", textContent: "Plan sweep" });
    btn.setAttribute("aria-label", `Plan sweep for ${t.symbol} on ${chainName(t.chain)}`);
    btn.addEventListener("click", () => plan(t));
    body.append(el("tr", {},
      el("td", {}, el("span", { className: "sym", textContent: t.symbol }), el("span", { className: "tname", textContent: t.name })),
      el("td", {}, el("span", { className: "tag", textContent: chainName(t.chain) })),
      el("td", { className: "num", textContent: Number(t.amount).toLocaleString("en-US", { maximumFractionDigits: 6 }) }),
      el("td", { className: "num", textContent: money(cents(t.usd)) }),
      el("td", {}, btn),
    ));
  }
  $("#sweep-table").hidden = !sweep.length;
  $("#empty-state").hidden = !!sweep.length;

  $("#spam-section").hidden = !spam.length;
  $("#spam-list").replaceChildren(...spam.map((t) => el("li", {}, el("strong", { textContent: t.symbol }), ` on ${chainName(t.chain)}: "`, el("span", { textContent: t.name }), `"`)));

  $("#other-count").textContent = String(other.length);
  $("#other-table tbody").replaceChildren(...other.map((t) => el("tr", {},
    el("td", {}, el("span", { className: "sym", textContent: t.symbol })),
    el("td", { textContent: chainName(t.chain) }),
    el("td", { className: "num", textContent: t.usd == null ? "No price" : money(cents(t.usd)) }),
    el("td", { textContent: t.reason }),
  )));
}

async function plan(t) {
  const box = $("#plan");
  box.hidden = false;
  box.replaceChildren(el("p", { className: "muted", textContent: `Getting a USDC quote for ${t.symbol} on ${chainName(t.chain)}…` }));
  try {
    const p = await getJson(`/api/plan?address=${encodeURIComponent(scan.address)}&chain=${t.chain}&token=${encodeURIComponent(t.address)}&min=${scan.thresholds.minUsd}&max=${scan.thresholds.maxUsd}`);
    const go = el("a", { className: "go", href: p.swap_url, target: "_blank", rel: "noopener noreferrer", textContent: `Sweep on Jumper ↗` });
    go.setAttribute("aria-label", `Sweep ${p.symbol} on ${p.chain_name} into USDC on Jumper (opens in a new tab)`);
    box.replaceChildren(
      el("h2", { textContent: `Sweep plan: ${p.amount} ${p.symbol} on ${p.chain_name}` }),
      el("dl", {},
        el("dt", { textContent: "Selling" }), el("dd", { textContent: `${p.amount} ${p.symbol} (${money(cents(p.from_usd))})` }),
        el("dt", { textContent: "You receive about" }), el("dd", { textContent: `${p.receive_usdc.toFixed(2)} USDC` }),
        el("dt", { textContent: "At least" }), el("dd", { textContent: `${p.min_usdc.toFixed(2)} USDC` }),
        el("dt", { textContent: "Network fee" }), el("dd", { textContent: `$${p.gas_usd.toFixed(3)}` }),
        el("dt", { textContent: "You keep" }), el("dd", { textContent: money(cents(p.net_usd)) }),
      ),
      el("p", { className: `verdict ${p.worth_it ? "good" : "bad"}`, textContent: p.worth_it ? "Worth sweeping: the fee is tiny next to what you get back." : "Not worth it: the network fee would eat most of it." }),
      go,
      el("p", { className: "muted", textContent: `Jumper (by LI.FI) opens with ${p.amount} ${p.symbol} → USDC on ${p.chain_name} filled in. Check the numbers there, then approve in your own wallet. Dust Sweeper never signs anything.` }),
      el("p", { className: "muted", textContent: p.demo ? "Demo quote. Real wallets get a live LI.FI quote." : `Live quote via ${p.route}.` }),
    );
  } catch (e) {
    box.replaceChildren(el("p", { className: "error", role: "alert", textContent: e.message }));
  }
}

async function init() {
  config = await getJson("/api/config");
  $("#scan-form").addEventListener("submit", (e) => {
    e.preventDefault();
    runScan($("#address").value.trim());
  });
  for (const b of document.querySelectorAll("[data-demo]")) {
    b.addEventListener("click", () => {
      $("#address").value = config.demo[b.dataset.demo];
      runScan(config.demo[b.dataset.demo]);
    });
  }
  const preset = new URLSearchParams(location.search).get("address");
  if (preset) {
    $("#address").value = preset;
    runScan(preset);
  }
}

init().catch(() => showError("Couldn't start. Is the Dust Sweeper server running?"));
