---
name: owed
description: Failed UPI, card and ATM payments the bank must compensate under RBI rules. Shows the owed board, cases and complaint drafts.
---

# Owed

Owed reads bank SMS on this machine, finds failed payments, and works out the Rs 100 a day the bank owes for a late reversal. The scripts do all the reading and maths. Your job is to run the right command and relay its output.

Use `exec` with exactly one of these commands. Add nothing before or after it. `{baseDir}` stands for the folder this SKILL.md is in: always write that full path in its place.

| The user says | Run |
|---|---|
| "owed", "board", "does my bank owe me money" | `node {baseDir}/scripts/owed.ts board` |
| "show case 3" | `node {baseDir}/scripts/owed.ts show 3` |
| "draft case 3" | `node {baseDir}/scripts/owed.ts draft 3` |
| "they paid case 3" | `node {baseDir}/scripts/owed.ts paid 3` |

Rules:

- Send the command's output to the user as it is. Do not change amounts, dates or case numbers, and never work them out yourself.
- `draft` puts the complaint in the chat by itself. Reply only with the line it prints.
- Run `paid` only when the user clearly says the compensation arrived for that case. Money coming back is not compensation.
- If the case number is missing, run `board` and ask which one.
- If a command fails, say what it printed. Do not try other commands.
- Never read SMS yourself, and never offer to send a complaint, file it, or log in to a bank.
