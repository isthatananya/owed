// Scores Owed's rules (no model) on a labelled corpus. Usage: node eval/run.ts [corpus.json] [--verbose]
import { readFileSync } from "node:fs";
import { claimFor } from "../skill/owed/lib/calc.ts";
import { parseWithFallback } from "../skill/owed/lib/fallback.ts";
import { admit } from "../skill/owed/lib/intake.ts";
import { matchTxns } from "../skill/owed/lib/match.ts";
import { openRouter } from "../skill/owed/lib/openclaw.ts";
import { parseSms } from "../skill/owed/lib/parse.ts";
import { loadRules } from "../skill/owed/lib/rules.ts";
import type { Txn } from "../skill/owed/lib/types.ts";
import type { ExpectedCase, Item } from "./build-corpus.ts";

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const file = args.find((a) => !a.startsWith("--")) ?? "eval/corpus.json";
const { clock, items, cases } = JSON.parse(readFileSync(file, "utf8")) as { clock: string; items: Item[]; cases: ExpectedCase[] };
const model = process.env.OWED_MODEL;
const complete = model && process.env.OPENROUTER_API_KEY ? openRouter(process.env.OPENROUTER_API_KEY, model) : null;

const got = new Map<string, Txn | null>();
let fallbackCalls = 0;
for (const it of items) {
  const [a] = admit([{ id: it.id, address: it.from, body: it.body, date: Date.parse(`${it.at}:00+05:30`) }]).admitted;
  let r = a ? parseSms(a.sms, a.bank) : null;
  if (a && r?.status === "unparsed" && complete) { fallbackCalls++; r = await parseWithFallback(a.sms, a.bank, complete); }
  got.set(it.id, r?.status === "parsed" ? r.txn : null);
}

const pct = (n: number, d: number) => `${n}/${d} (${d ? ((100 * n) / d).toFixed(1) : "0"}%)`;
const real = items.filter((i) => i.label.kind !== "ignore");
const field = (name: string, ok: (t: Txn, l: Item["label"]) => boolean) => {
  const bad = real.filter((i) => { const t = got.get(i.id); return !t || !ok(t, i.label); });
  if (verbose) for (const i of bad) console.error(`  ${name} wrong on ${i.id}: ${JSON.stringify(got.get(i.id) ?? null)}\n    ${i.body.replaceAll("\n", " | ")}`);
  return `| ${name} | ${pct(real.length - bad.length, real.length)} |`;
};

const book = loadRules();
const found = matchTxns([...got.values()].filter((t) => t !== null)).cases.filter((c) => c.failed)
  .map((c) => ({ ...c, owed: (claimFor(c, book, clock)?.outstandingPaise ?? 0) / 100 }));
const pair = (e: ExpectedCase) => found.find((c) => c.bank === e.bank && c.amountPaise === e.amount * 100 && c.ref === e.ref);
const hits = cases.filter(pair);
const exact = cases.filter((e) => pair(e)?.owed === e.owed);
if (verbose) for (const e of cases) if (pair(e)?.owed !== e.owed) console.error(`  case "${e.name}": want ${e.owed}, got ${pair(e)?.owed ?? "nothing"}`);
const falseCases = found.filter((c) => !cases.some((e) => pair(e) === c));
if (verbose) for (const c of falseCases) console.error(`  false case: ${JSON.stringify(c)}`);
const noise = items.filter((i) => i.label.kind === "ignore");

console.log([
  `${items.length} messages (${real.length} transactions, ${noise.length} noise), ${cases.length} failed payments, clock ${clock}`,
  "", "| Field | Correct |", "|---|---|",
  field("kind", (t, l) => t.kind === l.kind), field("amount", (t, l) => t.amountPaise === (l.amount === undefined ? null : Math.round(l.amount * 100))),
  field("channel", (t, l) => t.channel === l.channel), field("reference", (t, l) => t.ref === l.ref), field("date", (t, l) => t.txnDate === l.date),
  "", "| Outcome | Result |", "|---|---|",
  `| noise ignored | ${pct(noise.filter((i) => !got.get(i.id)).length, noise.length)} |`,
  `| failed payments found (recall) | ${pct(hits.length, cases.length)} |`,
  `| cases that are real (precision) | ${pct(hits.length, found.length)} |`,
  `| compensation exactly right | ${pct(exact.length, cases.length)} |`,
  `| total owed | Rs ${found.reduce((s, c) => s + c.owed, 0)} of Rs ${cases.reduce((s, c) => s + c.owed, 0)} |`,
  `| model fallback calls | ${complete ? fallbackCalls : "off"} |`,
].join("\n"));
