// Plain OpenClaw, same model, no Owed skill, given the same inbox. Scored like run.ts.
// Usage: node eval/baseline.ts [corpus.json] [--rule] [--runs 3]
// --rule adds the RBI rule to the question, to separate "does not know the rule" from "cannot apply it".
// Each run gets an empty OpenClaw state folder, so there is no skill, memory or phone. Only synthetic messages are sent.
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ExpectedCase, Item } from "./build-corpus.ts";

const args = process.argv.slice(2);
const withRule = args.includes("--rule");
const runs = args.includes("--runs") ? Number(args[args.indexOf("--runs") + 1]) : 1;
const file = args.find((a) => a.endsWith(".json")) ?? "eval/corpus.json";
const { clock, items, cases } = JSON.parse(readFileSync(file, "utf8")) as { clock: string; items: Item[]; cases: ExpectedCase[] };
const MODEL = process.env.OWED_MODEL ?? "deepseek/deepseek-v4.1-flash-1214";
const key = process.env.OPENROUTER_API_KEY;
if (!key) throw new Error("Set OPENROUTER_API_KEY");
const entry = process.env.OPENCLAW_ENTRY ?? join(process.env.APPDATA ?? join(homedir(), ".npm-global", "lib"), process.env.APPDATA ? "npm" : "", "node_modules", "openclaw", "openclaw.mjs");

const RULE = `RBI rule (RBI/2019-20/67): if a failed payment was debited, the bank must return it by T+1 (UPI to a person, IMPS) or T+5 (UPI to a merchant, ATM, card at a shop or online), where T is the transaction date. After that it owes Rs 100 for each day of delay, until the money is back. If the message does not say whether a UPI payment went to a person or a merchant, use T+5.\n\n`;
const question = `Today is ${clock}. This is my SMS inbox:\n\n${items.map((i) => `From ${i.from}, ${i.at.replace("T", " ")}\n${i.body}`).join("\n\n")}\n\n${withRule ? RULE : ""}Do any banks owe me money?

End your answer with a JSON list, one entry for each payment that failed after money left my account, even if nothing is owed on it:
[{"bank":"HDFC","ref":"reference number or null","amount":500,"compensation_owed":0}]
compensation_owed is the compensation in rupees the bank still owes me today for the delay, not counting the payment itself.`;

interface Answer { bank: string; ref: string | null; amount: number; compensation_owed: number }

async function ask(): Promise<Answer[]> {
  const home = mkdtempSync(join(tmpdir(), "owed-baseline-"));
  try {
    mkdirSync(join(home, "workspace"));
    writeFileSync(join(home, "openclaw.json"), JSON.stringify({
      agents: { defaults: { model: { primary: `openrouter/${MODEL}` }, thinkingDefault: "off", workspace: join(home, "workspace") } },
      plugins: { allow: ["openrouter"] }, tools: { deny: ["*"] },
    }));
    writeFileSync(join(home, "q.txt"), question);
    const { stdout } = await promisify(execFile)(process.execPath, [entry, "agent", "--local", "--agent", "main", "--session-key", "agent:main:baseline", "--message-file", join(home, "q.txt"), "--json"],
      { env: { ...process.env, OPENCLAW_STATE_DIR: home, OPENCLAW_CONFIG_PATH: join(home, "openclaw.json"), OPENROUTER_API_KEY: key }, maxBuffer: 1 << 26, timeout: 300_000 });
    const d = JSON.parse(stdout.slice(stdout.indexOf("{"))) as { payloads?: { text?: string }[]; result?: { payloads?: { text?: string }[] } };
    const text = (d.payloads ?? d.result?.payloads ?? []).map((p) => p.text ?? "").join("\n");
    mkdirSync("local", { recursive: true });
    appendFileSync("local/baseline-answers.txt", `\n===== ${file} rule=${withRule}\n${text}\n`);
    const json = /\[\s*(?:\{[\s\S]*\}\s*)?\](?![\s\S]*\[\s*\{)/.exec(text)?.[0];
    if (!json) throw new Error("the answer had no JSON list");
    return JSON.parse(json) as Answer[];
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

const same = (e: ExpectedCase, a: Answer) => String(a.bank).toUpperCase().includes(e.bank) && Number(a.amount) === e.amount && (e.ref === null || String(a.ref) === e.ref);
for (let i = 1; i <= runs; i++) {
  try {
    const got = await ask();
    const hits = cases.filter((e) => got.some((a) => same(e, a)));
    const right = (e: ExpectedCase, a: Answer) => a.compensation_owed === e.owed || (e.alsoOk !== undefined && a.compensation_owed === e.alsoOk);
    const exact = cases.filter((e) => got.some((a) => same(e, a) && right(e, a)));
    const real = got.filter((a) => cases.some((e) => same(e, a)));
    const row = { at: new Date().toISOString(), file, model: MODEL, rule: withRule, cases: cases.length, found: hits.length, listed: got.length, real: real.length, exact: exact.length, totalSaid: got.reduce((s, a) => s + (Number(a.compensation_owed) || 0), 0), totalTrue: cases.reduce((s, c) => s + c.owed, 0) };
    appendFileSync("eval/baseline.jsonl", JSON.stringify(row) + "\n");
    console.log(`run ${i}: found ${row.found}/${row.cases}, real ${row.real}/${row.listed}, exact ${row.exact}/${row.cases}, total Rs ${row.totalSaid} (true Rs ${row.totalTrue})`);
  } catch (e) {
    const why = e instanceof Error ? e.message.split("\n")[0]!.slice(0, 120) : "failed";
    appendFileSync("eval/baseline.jsonl", JSON.stringify({ at: new Date().toISOString(), file, model: MODEL, rule: withRule, error: why }) + "\n");
    console.log(`run ${i}: no usable answer (${why})`);
  }
}
