import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { today } from "../lib/dates.ts";
import { Ledger, type LedgerCase } from "../lib/ledger.ts";
import { openRouter, searchFile, searchNode, sendToChat } from "../lib/openclaw.ts";
import { loadRules } from "../lib/rules.ts";
import { scan } from "../lib/scan.ts";
import { alerts, board, draft, rupees, showCase } from "../lib/text.ts";

const USAGE = "Usage: owed.ts board | scan | show N | draft N | paid N";

interface Config {
  /** Id of the one paired phone Owed may read. There is no default, so it never reads a phone by accident. */
  node: string;
  /** Telegram chat id for drafts. */
  chat: string;
  model?: string;
  /** Demo only: read messages from this JSON file and leave the phone alone. The board says so. */
  smsFile?: string;
  /** Demo clock. OWED_NOW wins over it. */
  now?: string;
}

function loadConfig(home: string): Config {
  let c: Partial<Config>;
  try { c = JSON.parse(readFileSync(join(home, "config.json"), "utf8")) as Partial<Config>; } catch { throw new Error(`Cannot read ${join(home, "config.json")}`); }
  if (!c.node || !c.chat) throw new Error("config.json needs node and chat");
  return c as Config;
}

function openRouterKey(): string | undefined {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  try { return /^OPENROUTER_API_KEY=(.+)$/m.exec(readFileSync(join(homedir(), ".openclaw", ".env"), "utf8"))?.[1]?.trim(); } catch { return undefined; }
}

async function main(argv: string[]): Promise<string> {
  const [command = "board", arg, ...extra] = argv;
  const needsId = ["show", "draft", "paid"].includes(command);
  if (extra.length || (!needsId && arg) || !(needsId || command === "board" || command === "scan") || (needsId && !/^\d{1,6}$/.test(arg ?? ""))) throw new Error(USAGE);

  const home = process.env.OWED_HOME ?? join(homedir(), ".openclaw", "owed");
  mkdirSync(home, { recursive: true });
  const config = loadConfig(home);
  const clock = process.env.OWED_NOW || config.now;
  const date = today({ OWED_NOW: clock });
  const book = loadRules();
  // One ledger per phone, and one for the demo file, so test messages never mix with real ones.
  const source = config.smsFile ? "demo-file" : config.node.replace(/\W/g, "").slice(0, 12);
  const ledger = new Ledger(join(home, `ledger-${source}.sqlite`), book);
  try {
    if (command === "scan") {
      const key = openRouterKey();
      const summary = await scan(ledger, config.smsFile ? searchFile(config.smsFile) : searchNode(config.node), Date.now(), key && config.model ? openRouter(key, config.model) : null);
      // Quiet by default: an automation would deliver anything on stderr to the chat.
      if (process.env.OWED_VERBOSE) console.error(JSON.stringify(summary));
      return alerts(ledger.refresh(date), ledger.changes) ?? "NO_REPLY";
    }
    const cases = ledger.refresh(date);
    if (command === "board") return board(cases, ledger.recoveredPaise(), date, Boolean(clock), Number(ledger.getMeta("last_scan")) || null, Boolean(config.smsFile));

    const found: LedgerCase | undefined = cases.find((c) => c.id === Number(arg));
    if (!found) throw new Error(`No case ${arg}`);
    if (command === "show") return showCase(found, ledger.events(found.id), book);
    if (command === "draft") {
      const d = draft(found, book, date);
      await sendToChat(config.chat, d.text);
      ledger.markDrafted(found.id, date);
      const check = found.claim?.assumed ? " Before sending, check that this was a merchant payment. If it went to a person, the deadline was earlier and more is owed." : "";
      return d.kind === "bank"
        ? `Complaint for case ${arg} is in this chat as its own message. Nothing was sent to the bank. Fill in the brackets and send it yourself.${check} If the bank has not fixed it 30 days after you send it, say "draft case ${arg}" again for the RBI Ombudsman version.`
        : `RBI Ombudsman complaint for case ${arg} is in this chat as its own message. Nothing was filed. File it yourself at https://cms.rbi.org.in, only if you complained to the bank at least 30 days ago.${check}`;
    }
    const owed = found.claim?.outstandingPaise ?? 0;
    if (found.state === "recovered") return `Case ${arg} is already closed.`;
    if (owed === 0) throw new Error(`Nothing is owed on case ${arg}`);
    ledger.markRecovered(found.id, (found.compensationPaise ?? 0) + owed, date);
    return `Case ${arg} closed. Recovered Rs ${rupees(owed)}. Total recovered: Rs ${rupees(ledger.recoveredPaise())}.`;
  } finally {
    ledger.close();
  }
}

main(process.argv.slice(2)).then(
  (out) => console.log(out),
  (e: unknown) => { console.error(`Owed: ${e instanceof Error ? e.message : "failed"}`); process.exitCode = 1; },
);
