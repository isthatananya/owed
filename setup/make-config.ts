// Writes the OpenClaw settings Owed needs into local/ (gitignored). It changes nothing in OpenClaw itself.
// Usage: node setup/make-config.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "");
const script = `${root}/skill/owed/scripts/owed.ts`;

// Only these two phone commands are allowed. The rest are denied by name, because "allow" adds to OpenClaw's defaults.
const allow = ["sms.search", "notifications.list"];
const deny = ["sms.send", "notifications.actions", "contacts.search", "contacts.add", "calendar.events", "calendar.add", "callLog.search",
  "photos.latest", "camera.list", "camera.snap", "camera.clip", "camera.ptz.status", "camera.ptz.control", "screen.record", "location.get",
  "reminders.list", "reminders.add", "motion.activity", "motion.pedometer", "health.summary", "mobile.ui.observe", "mobile.ui.act", "computer.act",
  "system.notify", "device.info", "device.status", "device.permissions", "device.health", "device.apps",
  "talk.ptt.start", "talk.ptt.stop", "talk.ptt.cancel", "talk.ptt.once"];

const patch = {
  gateway: { bind: "loopback", nodes: { commands: { allow, deny } } },
  // The agent gets two tools: read (workspace only) and exec (allowlist only). It cannot call the phone.
  tools: { allow: ["read", "exec"], fs: { workspaceOnly: true }, exec: { mode: "allowlist", host: "gateway" } },
  skills: { load: { extraDirs: [`${root}/skill`] } },
  agents: { defaults: { model: { primary: "openrouter/deepseek/deepseek-v4.1-flash-1214" }, thinkingDefault: "off" } },
};

// The exec allowlist: node, running this one script, with one of the four chat commands. Any slash style is accepted.
const parts = script.split("/").filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const argPattern = `^${script.startsWith("/") ? "/" : ""}${parts.join("[\\\\/]*")} (board|(show|draft|paid) \\d{1,6})$`;
const lock = { security: "allowlist", ask: "off", askFallback: "deny", autoAllowSkills: false };
const approvals = {
  version: 1,
  defaults: { ...lock, security: "deny" },
  agents: { main: { ...lock, allowlist: ["node", process.execPath.replaceAll("\\", "/")].map((pattern) => ({ pattern, argPattern })) } },
};

mkdirSync(`${root}/local`, { recursive: true });
writeFileSync(`${root}/local/openclaw.patch.json`, JSON.stringify(patch, null, 2) + "\n");
writeFileSync(`${root}/local/approvals.json`, JSON.stringify(approvals, null, 2) + "\n");
console.log(`Wrote local/openclaw.patch.json and local/approvals.json

Check the first one, then apply both:
  openclaw config patch --file local/openclaw.patch.json --dry-run
  openclaw config patch --file local/openclaw.patch.json
  openclaw approvals set --file local/approvals.json

"approvals set" replaces any exec approvals you already have.

Then create the two automations (replace CHAT_ID):
  openclaw automations create --name "Owed scan" --cron "*/30 * * * *" --tz Asia/Kolkata --exact --command-argv '["node","${script}","scan"]' --command-cwd "${root}" --timeout-seconds 240 --announce --channel telegram --to CHAT_ID
  openclaw automations create --name "Owed board" --cron "0 9 * * *" --tz Asia/Kolkata --exact --command-argv '["node","${script}","board"]' --command-cwd "${root}" --timeout-seconds 240 --announce --channel telegram --to CHAT_ID`);
