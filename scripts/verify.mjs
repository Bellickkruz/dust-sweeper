// Runs every Kane CLI flow in kane/flows.json against the Dust Sweeper web app and writes a report
// that people and coding agents can both read: kane/REPORT.md (+ kane/report.json, raw NDJSON in kane/runs/).
//
//   npm run verify                       all demo flows (starts the app on :3000 if it isn't running)
//   npm run verify -- --only sweep-plan,chain-filter
//   LIVE_WALLET=0x… npm run verify -- --live   also scan a real wallet
//   npm run verify -- --headed           watch Chrome while it runs (good for the demo video)
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const URL_BASE = process.env.KANE_URL ?? "http://localhost:3000";
const KANE = process.env.KANE_BIN ?? "kane-cli";
const only = opt("only")?.split(",").map((s) => s.trim()).filter(Boolean);
const live = flag("live");

const { flows } = JSON.parse(readFileSync(resolve(root, "kane/flows.json"), "utf8"));
let selected = flows.filter((f) => (only ? only.includes(f.id) : !f.live || live));
if (live && !process.env.LIVE_WALLET) {
  console.error("--live needs LIVE_WALLET=<a real wallet address>. Skipping the live flow.");
  selected = selected.filter((f) => !f.live);
}
if (!selected.length) {
  console.error("No flows selected.");
  process.exit(2);
}

// On Windows npm installs kane-cli as a .cmd shim, which needs a shell, so quote every argument ourselves.
const isWin = process.platform === "win32";
const q = (a) => (isWin ? `"${String(a).replace(/"/g, '\\"')}"` : a);

function kaneInstalled() {
  const r = spawnSync(KANE, ["--version"], { encoding: "utf8", shell: isWin });
  return r.status === 0 ? r.stdout.trim() : null;
}

async function appUp() {
  try {
    const r = await fetch(`${URL_BASE}/api/config`, { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch {
    return false;
  }
}

async function ensureApp() {
  if (await appUp()) return null;
  const port = new URL(URL_BASE).port || "3000";
  const child = spawn(process.execPath, [resolve(root, "web/server.mjs")], { env: { ...process.env, PORT: port }, stdio: "ignore" });
  for (let i = 0; i < 40; i++) {
    if (await appUp()) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`The app didn't start on ${URL_BASE}`);
}

function runFlow(flow) {
  const objective = flow.objective.replaceAll("{LIVE_WALLET}", process.env.LIVE_WALLET ?? "");
  const cmd = ["run", objective, "--url", URL_BASE, "--agent", ...(flag("headed") ? [] : ["--headless"])];
  return new Promise((resolveRun) => {
    const started = Date.now();
    const child = spawn(KANE, isWin ? cmd.map(q) : cmd, { cwd: root, shell: isWin });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
      for (const line of String(d).split("\n")) {
        try {
          const ev = JSON.parse(line);
          if (ev.step != null && ev.status && ev.status !== "running") process.stdout.write(`    ${ev.status === "done" ? "✓" : "✗"} ${ev.remark ?? ""}\n`);
        } catch { /* not JSON */ }
      }
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      const events = out.split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const end = events.filter((e) => e.type === "run_end").at(-1) ?? null;
      const failedSteps = events.filter((e) => e.step != null && e.status === "failed").map((e) => e.remark);
      resolveRun({
        id: flow.id,
        objective,
        exit_code: code,
        status: code === 0 && (!end || end.status === "passed") ? "passed" : code === 2 ? "did_not_start" : code === 3 ? "timed_out" : "failed",
        reason: end?.reason ?? (code === 2 ? err.trim().split("\n").slice(-3).join(" ") || "Kane didn't start (check `kane-cli login`)" : null),
        summary: end?.summary ?? null,
        one_liner: end?.one_liner ?? null,
        failed_steps: failedSteps,
        final_state: end?.final_state ?? null,
        test_url: end?.test_url ?? null,
        session_dir: end?.session_dir ?? null,
        credits: end?.credits_consumed ?? null,
        seconds: end?.duration ?? Math.round((Date.now() - started) / 1000),
        raw: out,
      });
    });
  });
}

function report(results, version) {
  const passed = results.filter((r) => r.status === "passed").length;
  const credits = results.reduce((s, r) => s + (Number(r.credits) || 0), 0);
  const lines = [
    "# Kane CLI verification report",
    "",
    `- When: ${new Date().toISOString()}`,
    `- App: ${URL_BASE}`,
    `- Kane CLI: ${version}`,
    `- Result: **${passed}/${results.length} flows passed**${credits ? `, ${credits} credits used` : ""}`,
    "",
    "| Flow | Result | Kane says | Report |",
    "|---|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.status === "passed" ? "✅ passed" : `❌ ${r.status}`} | ${(r.one_liner ?? r.reason ?? "").replace(/\|/g, "/")} | ${r.test_url ? `[open](${r.test_url})` : ""} |`),
  ];
  const failed = results.filter((r) => r.status !== "passed");
  if (failed.length) {
    lines.push("", "## Failures to fix", "", "Fix the app, not the flow. Each objective below is what a real user expects to see.");
    for (const r of failed) {
      lines.push("", `### ${r.id}`, "", `**Objective:** ${r.objective}`, "", `**Kane's verdict:** ${r.status}${r.reason ? `: ${r.reason}` : ""}`);
      if (r.summary) lines.push("", `**What Kane did:** ${r.summary}`);
      if (r.failed_steps.length) lines.push("", "**Failed steps:**", ...r.failed_steps.map((s) => `- ${s}`));
      if (r.session_dir) lines.push("", `**Evidence:** ${r.session_dir}/evidence`);
    }
  }
  return lines.join("\n") + "\n";
}

const version = kaneInstalled();
if (!version) {
  console.error("Kane CLI isn't installed. Run:\n  npm install -g @testmuai/kane-cli\n  kane-cli login\nthen try again.");
  process.exit(2);
}

const server = await ensureApp();
const results = [];
console.log(`Kane CLI ${version}: running ${selected.length} flow${selected.length === 1 ? "" : "s"} against ${URL_BASE}\n`);
for (const flow of selected) {
  console.log(`▶ ${flow.id}`);
  const r = await runFlow(flow);
  results.push(r);
  console.log(`  ${r.status === "passed" ? "✅ passed" : `❌ ${r.status}`}${r.one_liner || r.reason ? `: ${r.one_liner ?? r.reason}` : ""}\n`);
  if (r.status === "did_not_start" && results.length === 1) {
    console.error("Kane couldn't start a run. Check `kane-cli login` and your credits, then try again.");
    break;
  }
}
server?.kill();

mkdirSync(resolve(root, "kane/runs"), { recursive: true });
for (const r of results) writeFileSync(resolve(root, `kane/runs/${r.id}.ndjson`), r.raw);
writeFileSync(resolve(root, "kane/report.json"), JSON.stringify({ at: new Date().toISOString(), url: URL_BASE, kane: version, results: results.map(({ raw, ...r }) => r) }, null, 2));
writeFileSync(resolve(root, "kane/REPORT.md"), report(results, version));

const failed = results.filter((r) => r.status !== "passed");
console.log(failed.length ? `${failed.length} flow(s) failed. Details: kane/REPORT.md` : `All ${results.length} flows passed. Report: kane/REPORT.md`);
process.exit(failed.length ? 1 : 0);
