import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import type { Complete } from "./fallback.ts";
import type { Search } from "./scan.ts";
import type { RawSms } from "./types.ts";

const run = promisify(execFile);

/** Finds openclaw.mjs so it can be started without a shell. Windows cannot exec the .cmd shim directly. */
function openclawEntry(): string {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const p of [join(dir, "node_modules/openclaw/openclaw.mjs"), join(dir, "../lib/node_modules/openclaw/openclaw.mjs")]) {
      if (existsSync(p)) return p;
    }
  }
  throw new Error("OpenClaw is not on PATH");
}

/** Errors carry only the failing step. OpenClaw's own output could contain message text. */
async function openclaw(step: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run(process.execPath, [openclawEntry(), ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 120_000, windowsHide: true });
    return stdout;
  } catch (e) {
    const code = /\b(SMS_PERMISSION_REQUIRED|SMS_QUERY_FAILED|INVALID_REQUEST|NOT_CONNECTED|UNAVAILABLE|TIMEOUT)\b/.exec(String((e as { stderr?: string }).stderr))?.[1];
    throw new Error(`${step} failed${code ? `: ${code}` : ""}`);
  }
}

function findMessages(value: unknown): unknown[] | null {
  if (typeof value === "string" && value.trimStart().startsWith("{")) {
    try { return findMessages(JSON.parse(value)); } catch { return null; }
  }
  if (!value || typeof value !== "object") return null;
  const messages = (value as { messages?: unknown }).messages;
  if (Array.isArray(messages)) return messages;
  for (const v of Object.values(value)) { const found = findMessages(v); if (found) return found; }
  return null;
}

export function readMessages(stdout: string): RawSms[] {
  const start = stdout.indexOf("{");
  let parsed: unknown = null;
  try { parsed = JSON.parse(stdout.slice(start)); } catch { /* handled below, without echoing the output */ }
  const found = findMessages(parsed);
  if (!found) throw new Error("sms.search returned no message list");
  return (found as { id: number; address: string | null; body: string | null; date: number; type?: number }[])
    // type 1 is the inbox; sent messages are not from a bank.
    .filter((m) => m.type === undefined || m.type === 1)
    .map((m) => ({ id: `${m.id}:${m.date}`, address: m.address ?? "", body: m.body ?? "", date: m.date }));
}

export const searchNode = (node: string): Search => async (params) =>
  readMessages(await openclaw("Reading SMS", ["nodes", "invoke", "--node", node, "--command", "sms.search", "--params", JSON.stringify({ ...params, type: 1 }), "--invoke-timeout", "60000", "--timeout", "90000", "--json"]));

/** Demo only: reads made-up messages from a JSON file, newest first, the way sms.search returns them. */
export const searchFile = (path: string): Search => async ({ startTime, limit, offset }) => {
  let all: RawSms[];
  try { all = JSON.parse(readFileSync(path, "utf8")) as RawSms[]; } catch { throw new Error("Reading the demo SMS file failed"); }
  if (!Array.isArray(all)) throw new Error("The demo SMS file must hold a list");
  return all.filter((m) => m.date >= startTime).sort((a, b) => b.date - a.date).slice(offset, offset + limit);
};

/** The bot token OpenClaw already holds: a file, a plain setting, or the environment. */
function botToken(): string {
  const state = process.env.OPENCLAW_STATE_DIR ?? join(homedir(), ".openclaw");
  let t: { tokenFile?: unknown; botToken?: unknown } = {};
  try { t = (JSON.parse(readFileSync(process.env.OPENCLAW_CONFIG_PATH ?? join(state, "openclaw.json"), "utf8")) as { channels?: { telegram?: typeof t } }).channels?.telegram ?? {}; } catch { /* fall through to the environment */ }
  if (typeof t.tokenFile === "string") return readFileSync(t.tokenFile.replace(/^~(?=[\\/])/, homedir()), "utf8").trim();
  if (typeof t.botToken === "string" && /^\d+:[\w-]+$/.test(t.botToken)) return t.botToken;
  if (process.env.TELEGRAM_BOT_TOKEN) return process.env.TELEGRAM_BOT_TOKEN;
  throw new Error("No Telegram bot token found in the OpenClaw settings");
}

/** Calls Telegram directly. Starting a second OpenClaw process to send one message can take minutes on a small PC. */
export async function sendToChat(chat: string, text: string): Promise<void> {
  const token = botToken();
  // Node gives each address 250 ms by default, which is too short on a slow line.
  setDefaultAutoSelectFamilyAttemptTimeout(3000);
  let status = "no answer";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST", signal: AbortSignal.timeout(20_000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text, link_preview_options: { is_disabled: true } }),
      });
      if (res.ok) return;
      status = `HTTP ${res.status}`;
      break;
    } catch (e) {
      // Only the code is kept: the error could carry the URL, which holds the token.
      const code = (e as { cause?: { code?: string } }).cause?.code;
      status = code ?? "no answer";
      // Try again only if the connection never opened, so a draft is never sent twice.
      if (!code || !["UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENOTFOUND", "EAI_AGAIN"].includes(code)) break;
    }
  }
  throw new Error(`Sending to Telegram failed: ${status}`);
}

export function openRouter(key: string, model: string): Complete {
  return async (prompt) => {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST", signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 200, reasoning: { enabled: false }, messages: [{ role: "user", content: prompt }] }),
    });
    if (!res.ok) throw new Error(`Model call failed: HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content ?? "";
  };
}
