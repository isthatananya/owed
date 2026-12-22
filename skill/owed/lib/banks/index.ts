import type { Bank, Kind } from "../types.ts";
import { AMOUNT_SOURCE } from "../extract.ts";

/** A known success format. Named groups: amt, and optionally cp. */
export interface Template { kind: Extract<Kind, "debit" | "credit">; re: RegExp }
export interface BankFormat { bank: Bank; templates: Template[] }

const A = `(?<amt>${AMOUNT_SOURCE})`;
const t = (kind: Template["kind"], source: string): Template => ({ kind, re: new RegExp(source, "is") });

export const BANKS: BankFormat[] = [
  {
    bank: "HDFC",
    templates: [
      t("debit", `^sent ${A}\\s+from hdfc bank a/?c \\S+\\s+to (?<cp>[^\\n]+?)\\s+on `),
      t("debit", `${A} (?:is |has been )?debited from (?:hdfc bank )?a/?c \\S+.*?to (?:vpa )?(?<cp>\\S+)`),
      t("debit", `${A} (?:spent|withdrawn).*?hdfc bank.*?card \\S+ at (?<cp>.+?) on `),
      t("credit", `${A} (?:is |has been )?(?:credited|deposited)(?: to| in)? (?:your )?hdfc bank a/?c`),
    ],
  },
  {
    bank: "SBI",
    templates: [
      t("debit", `a/?c \\S+ debited by (?<amt>(?:rs\\.?|inr)?\\s*[\\d,]+(?:\\.\\d{1,2})?) on date \\S+ trf to (?<cp>.+?) ref ?no`),
      t("debit", `transaction number \\d+ for ${A} by sbi debit card \\S+ (?:done )?at (?<cp>\\S+)`),
      t("credit", `a/?c \\S+?-?\\s?credited by ${A} on \\S+ transfer from (?<cp>.+?) ref ?no`),
    ],
  },
  {
    bank: "ICICI",
    templates: [
      t("debit", `icici bank ac(?:c)?t \\S+ (?:is )?debited (?:for|with) ${A} on \\S+?[;.,]\\s*(?<cp>.+?) credited`),
      t("debit", `${A} (?:spent|withdrawn).*?icici bank card \\S+ on \\S+ (?:at|on) (?<cp>[^.]+)`),
      t("credit", `ac(?:c)?t \\S+ (?:is )?credited (?:with|by) ${A} on \\S+ (?:from|by) (?<cp>[^.]+)`),
    ],
  },
  {
    bank: "AXIS",
    templates: [
      t("debit", `${A} debited\\s+(?:from )?a/?c no\\. \\S+.*?(?:upi/p2[am]|imps/p2a)/\\d+/(?<cp>[^\\n]+)`),
      t("debit", `spent ${A}\\s.*?axis bank card.*?\\n(?<cp>[^\\n]+)\\s+avl`),
      t("credit", `${A} credited\\s+(?:to )?a/?c no\\. \\S+`),
    ],
  },
  {
    bank: "KOTAK",
    templates: [
      t("debit", `^sent ${A} from kotak bank ac \\S+ to (?<cp>\\S+) on `),
      t("credit", `^received ${A} in your kotak bank ac \\S+ from (?<cp>\\S+) on `),
    ],
  },
  {
    bank: "PNB",
    templates: [
      t("debit", `a/?c \\S+ (?:is )?debited (?:with |for |by )?${A}\\s+dt `),
      t("credit", `a/?c \\S+ (?:is )?credited (?:with |for |by )?${A}\\s+dt `),
    ],
  },
];
