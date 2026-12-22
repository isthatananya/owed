import { DatabaseSync } from "node:sqlite";
import { claimFor, type Claim } from "./calc.ts";
import { allFlags, matchTxns } from "./match.ts";
import type { Rulebook } from "./rules.ts";
import type { CaseState, Flag, MatchedCase, Txn } from "./types.ts";

export interface LedgerCase extends MatchedCase { id: number; state: CaseState; claim: Claim | null; allFlags: Flag[]; draftedOn: string | null; recoveredPaise: number | null }
export interface Change { id: number; event: string }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS txns (raw_id TEXT PRIMARY KEY, received_at INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('open','owed','drafted','recovered','closed_on_time')),
  drafted_on TEXT, back_on TEXT, recovered_on TEXT, recovered_paise INTEGER);
CREATE TABLE IF NOT EXISTS handled (raw_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS case_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL REFERENCES cases(id), on_date TEXT NOT NULL, event TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`;

interface CaseRow { id: number; key: string; state: CaseState; drafted_on: string | null; back_on: string | null; recovered_on: string | null; recovered_paise: number | null }

/** Parsed fields only. There is no column for message text. */
export class Ledger {
  private db: DatabaseSync;
  private book: Rulebook;
  /** What the last refresh() changed, for alerts. */
  changes: Change[] = [];

  constructor(path: string, book: Rulebook) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(SCHEMA);
    this.book = book;
  }

  close(): void { this.db.close(); }

  /** Returns how many were new. Scanning the same message twice changes nothing. */
  addTxns(txns: Txn[]): number {
    const put = this.db.prepare("INSERT OR IGNORE INTO txns (raw_id, received_at, data) VALUES (?, ?, ?)");
    return this.tx(() => txns.reduce((n, t) => n + Number(put.run(t.rawId, t.receivedAt, JSON.stringify(t)).changes), 0));
  }

  /** Message ids already dealt with, so the overlap between scans costs nothing. */
  isHandled(rawId: string): boolean { return this.db.prepare("SELECT 1 FROM handled WHERE raw_id = ?").get(rawId) !== undefined; }
  markHandled(rawId: string): void { this.db.prepare("INSERT OR IGNORE INTO handled VALUES (?)").run(rawId); }

  getMeta(key: string): string | null {
    return (this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  /** Rebuilds cases from all transactions. Case numbers and the user's own actions are kept. */
  refresh(today: string): LedgerCase[] {
    const txns = (this.db.prepare("SELECT data FROM txns").all() as { data: string }[]).map((r) => JSON.parse(r.data) as Txn);
    const { cases } = matchTxns(txns);
    this.changes = [];
    return this.tx(() => cases.map((c) => this.sync(c, today)).sort((a, b) => a.id - b.id));
  }

  markDrafted(id: number, today: string): void {
    const row = this.row(id);
    if (row.state === "recovered" || row.state === "closed_on_time") throw new Error(`Case ${id} is closed`);
    this.db.prepare("UPDATE cases SET state = 'drafted', drafted_on = COALESCE(drafted_on, ?) WHERE id = ?").run(today, id);
    this.log(id, today, "drafted");
  }

  /** The user says the bank paid. */
  markRecovered(id: number, paise: number, today: string): void {
    this.row(id);
    this.db.prepare("UPDATE cases SET state = 'recovered', recovered_on = ?, recovered_paise = ? WHERE id = ?").run(today, paise, id);
    this.log(id, today, "recovered");
  }

  events(id: number): { on_date: string; event: string }[] {
    return this.db.prepare("SELECT on_date, event FROM case_events WHERE case_id = ? ORDER BY id").all(id) as { on_date: string; event: string }[];
  }

  recoveredPaise(): number {
    return Number((this.db.prepare("SELECT COALESCE(SUM(recovered_paise), 0) AS s FROM cases").get() as { s: number }).s);
  }

  private sync(c: MatchedCase, today: string): LedgerCase {
    const claim = claimFor(c, this.book, today);
    let row = this.db.prepare("SELECT * FROM cases WHERE key = ?").get(c.key) as CaseRow | undefined;
    if (!row) {
      this.db.prepare("INSERT INTO cases (key, state) VALUES (?, 'open')").run(c.key);
      row = this.db.prepare("SELECT * FROM cases WHERE key = ?").get(c.key) as unknown as CaseRow;
      this.log(row.id, today, "opened");
    }
    if (c.reversalDate && c.reversalDate <= today && !row.back_on) {
      this.db.prepare("UPDATE cases SET back_on = ? WHERE id = ?").run(c.reversalDate, row.id);
      this.log(row.id, today, "money_back");
    }
    const state = nextState(row, c, claim);
    if (state !== row.state) {
      const paid = state === "recovered" ? c.compensationPaise : null;
      this.db.prepare("UPDATE cases SET state = ?, recovered_paise = COALESCE(?, recovered_paise), recovered_on = COALESCE(recovered_on, ?) WHERE id = ?")
        .run(state, paid, state === "recovered" ? today : null, row.id);
      this.log(row.id, today, state);
    }
    return { ...c, id: row.id, state, claim, allFlags: allFlags(c, claim?.daysLate ?? 0),
      draftedOn: row.drafted_on, recoveredPaise: state === "recovered" ? (row.recovered_paise ?? c.compensationPaise) : null };
  }

  private row(id: number): CaseRow {
    const row = this.db.prepare("SELECT * FROM cases WHERE id = ?").get(id) as CaseRow | undefined;
    if (!row) throw new Error(`No case ${id}`);
    return row;
  }

  private log(id: number, on: string, event: string): void {
    this.changes.push({ id, event });
    this.db.prepare("INSERT INTO case_events (case_id, on_date, event) VALUES (?, ?, ?)").run(id, on, event);
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const out = fn(); this.db.exec("COMMIT"); return out; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
}

function nextState(row: CaseRow, c: MatchedCase, claim: Claim | null): CaseState {
  if (row.state === "recovered") return "recovered";
  if (!claim) return row.state;
  if (!claim.running && claim.owedPaise === 0) return "closed_on_time";
  if (!claim.running && claim.outstandingPaise === 0) return "recovered";
  if (row.drafted_on) return "drafted";
  return claim.owedPaise > 0 ? "owed" : "open";
}
