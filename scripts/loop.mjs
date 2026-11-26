// The closed loop: Kane verifies → the coding agent reads Kane's report and fixes the app → Kane re-checks
// only what failed → repeat until everything passes or the round limit is hit. Every round is logged to kane/LOOP.md.
//
//   npm run loop                         uses Claude Code (`claude -p`)
//   AGENT_CMD="codex exec" npm run loop  any agent CLI that takes a prompt as its last argument
//   npm run loop -- --rounds 5
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const roundsArg = args.indexOf("--rounds");
const maxRounds = roundsArg >= 0 ? Number(args[roundsArg + 1]) : 3;
const passThrough = args.filter((a, i) => a !== "--rounds" && args[i - 1] !== "--rounds");
const agent = (process.env.AGENT_CMD ?? "claude -p --permission-mode acceptEdits").split(" ");
const log = resolve(root, "kane/LOOP.md");
const shell = process.platform === "win32";

if (!existsSync(log)) writeFileSync(log, "# Kane ↔ agent loop log\n\nEach round: Kane verifies, the agent fixes what Kane reported, Kane re-checks.\n");
const note = (s) => { appendFileSync(log, `${s}\n`); console.log(s); };

function verify(only) {
  const extra = only ? ["--only", only.join(",")] : [];
  const r = spawnSync(process.execPath, [resolve(root, "scripts/verify.mjs"), ...passThrough, ...extra], { cwd: root, stdio: "inherit" });
  const report = JSON.parse(readFileSync(resolve(root, "kane/report.json"), "utf8"));
  return { code: r.status, report };
}

note(`\n## Loop started ${new Date().toISOString()}`);
let { code, report } = verify();
let failing = report.results.filter((x) => x.status !== "passed").map((x) => x.id);
note(`- Round 0 (Kane): ${report.results.length - failing.length}/${report.results.length} passed${failing.length ? `; failing: ${failing.join(", ")}` : ""}`);
if (code === 2) process.exit(2);

for (let round = 1; failing.length && round <= maxRounds; round++) {
  const md = readFileSync(resolve(root, "kane/REPORT.md"), "utf8");
  const prompt = [
    "You are fixing the Dust Sweeper app (read CLAUDE.md first).",
    "Kane CLI just tested it in a real Chrome browser and these flows failed. The report is below.",
    "Fix the app code (web/, core/) so a real user would see what each objective expects.",
    "Do NOT edit kane/flows.json, fixtures/demo.json or the tests to make checks pass.",
    "Run `npm test` after your change and keep it green. Finish with a two-line summary of the root cause and the fix.",
    "",
    md,
  ].join("\n");
  // The full prompt goes in a file: multi-line arguments don't survive Windows shells.
  writeFileSync(resolve(root, "kane/FIX_PROMPT.md"), prompt);
  note(`- Round ${round} (agent): asking \`${agent[0]}\` to fix ${failing.join(", ")}`);
  const ask = "Read kane/FIX_PROMPT.md and do exactly what it says.";
  const fix = spawnSync(agent[0], [...agent.slice(1), shell ? `"${ask}"` : ask], { cwd: root, encoding: "utf8", shell, maxBuffer: 32 * 1024 * 1024 });
  if (fix.error) {
    note(`  Couldn't run the agent (${fix.error.message}). Install Claude Code or set AGENT_CMD.`);
    process.exit(2);
  }
  note(`  Agent: ${(fix.stdout || fix.stderr || "").trim().split("\n").slice(-4).join(" ").slice(0, 600)}`);
  ({ code, report } = verify(failing));
  const still = report.results.filter((x) => x.status !== "passed").map((x) => x.id);
  note(`- Round ${round} (Kane re-check): ${failing.length - still.length}/${failing.length} fixed${still.length ? `; still failing: ${still.join(", ")}` : ""}`);
  failing = still;
}

if (!failing.length) {
  note("- Final full run to make sure nothing else broke:");
  ({ code, report } = verify());
  const broke = report.results.filter((x) => x.status !== "passed").map((x) => x.id);
  note(broke.length ? `  Regressions: ${broke.join(", ")}` : `  ✅ All ${report.results.length} flows pass.`);
  process.exit(broke.length ? 1 : 0);
}
note(`- Stopped after ${maxRounds} rounds with ${failing.length} flow(s) still failing.`);
process.exit(1);
