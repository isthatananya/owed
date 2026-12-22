import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { Channel } from "./types.ts";

export interface Rule { id: Channel; label: string; tat_days: number; per_day_inr: number; para: string }
export interface Rulebook {
  circular: { id: string; number: string; title: string; date: string; effective: string; url: string; suo_moto_para: string };
  rules: Rule[];
  fallbacks: Partial<Record<Channel, Channel>>;
}

const DEFAULT_PATH = new URL("../../../rules/rbi-tat-2019.yaml", import.meta.url);

export function loadRules(path: string | URL = DEFAULT_PATH): Rulebook {
  const book = parse(readFileSync(path, "utf8")) as Rulebook;
  for (const r of book.rules) {
    if (!Number.isInteger(r.tat_days) || r.tat_days < 0 || !(r.per_day_inr > 0) || !r.para) {
      throw new Error(`Bad rule row: ${r.id}`);
    }
  }
  return book;
}

/** The rule for a channel, or null when the circular does not cover it. `assumed` marks a fallback. */
export function ruleFor(book: Rulebook, channel: Channel): { rule: Rule; assumed: boolean } | null {
  const direct = book.rules.find((r) => r.id === channel);
  if (direct) return { rule: direct, assumed: false };
  const target = book.fallbacks[channel];
  const rule = target && book.rules.find((r) => r.id === target);
  return rule ? { rule, assumed: true } : null;
}
