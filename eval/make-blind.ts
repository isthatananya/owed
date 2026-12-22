// Asks a different model to write bank SMS and labels without seeing Owed's code or corpus.
// Usage: OPENROUTER_API_KEY=... node eval/make-blind.ts <model> <out.json>
import { writeFileSync } from "node:fs";
const [model, out] = process.argv.slice(2);
const prompt = `Write realistic SMS alerts that Indian banks send, for testing a parser. Invent all names, accounts and references.
Banks: HDFC, SBI, ICICI, Axis, Kotak, PNB. Vary the wording, order, date format and abbreviations between messages as real banks do. Do not reuse one template.
Write 10 stories. Each story is one payment attempt between 2026-12-01 and 2026-12-18:
- 7 stories: money was debited and the payment failed. Vary: UPI to a person (the text shows a mobile-number UPI ID), UPI to a merchant (the text says merchant or shows a merchant QR ID), IMPS, ATM cash not dispensed, card at a shop, card online. In 4 of them add a later message that the money was reversed, on a later date. In 3 the money never comes back.
- 3 stories: ordinary successful payments, one message each.
A failed story has either one message (failure that says the account was debited) or two (a debit alert, then a failure notice), plus the reversal if any. Messages in one story share the same 12-digit reference.
Also write 5 noise messages: an OTP, a loan offer, a mandate notice, a merchant refund, a balance alert.
Reply with JSON only:
{"stories":[{"bank":"HDFC","channel":"upi_p2p|upi_merchant|imps|atm|card_pos|card_online|upi_unknown|unknown","failed":true,"amount":500,"ref":"12 digits","date":"YYYY-MM-DD","reversed_on":"YYYY-MM-DD or null","messages":[{"at":"YYYY-MM-DDTHH:MM","kind":"debit|failed|pending|reversal","body":"..."}]}],"noise":[{"bank":"SBI","at":"YYYY-MM-DDTHH:MM","body":"..."}]}`;
const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
  method: "POST", signal: AbortSignal.timeout(100_000),
  headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ model, temperature: 1, max_tokens: 14000, ...(process.env.THINK ? {} : { reasoning: { enabled: false } }), messages: [{ role: "user", content: prompt }] }),
});
if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
const text = ((await res.json()) as { choices: { message: { content: string } }[] }).choices[0]!.message.content;
writeFileSync(out!, JSON.stringify(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)), null, 1) + "\n");
