# Owed

When a UPI, card or ATM payment fails after the money has left your account, RBI rules give the bank a deadline to return it. After that, the bank owes you Rs 100 for every day of delay, and it is meant to pay without being asked. Few people notice when it does not.

Owed is an [OpenClaw](https://github.com/openclaw/openclaw) skill that keeps count. It reads bank SMS from your own Android phone, finds failed payments, works out what the bank owes, and tells you on Telegram. When you ask, it drafts the complaint. You send it.

```
Money is back
#1 HDFC, UPI transfer to a person, Rs 500, 19 Dec 2026
Money back, but 3 days late. Rs 300 compensation still owed.
```

## What you can say

| In Telegram | What happens |
|---|---|
| `board` | Every open case and the total owed |
| `show case 1` | The rule, the deadline and the history |
| `draft case 1` | A complaint to the bank, or to the RBI Ombudsman once 30 days have passed |
| `they paid case 1` | Closes the case and adds to the recovered total |

Owed also scans every 30 minutes, posts the board at 9 AM, and pings you when a payment gets stuck, a deadline passes or the money returns.

## How it works

```
Android phone            your computer                                   Telegram
 bank SMS  -- sms.search --> OpenClaw gateway --> Owed scan --> ledger --> board, alerts, drafts
                                                 (no model)    (SQLite)
```

1. An OpenClaw automation runs the scan as a plain command. No model is involved.
2. Messages from anyone but six banks are dropped, and so is anything that looks like an OTP or a code.
3. Rules read the amount, date, reference and type. If they cannot read a message, a model may label its type from a redacted copy.
4. Debits, failures and refunds are matched into cases, by reference where there is one.
5. The deadline and the amount come from [`rules/rbi-tat-2019.yaml`](rules/rbi-tat-2019.yaml), which cites the paragraph for each row of [RBI/2019-20/67](https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=11693).

In chat, the model only picks which command to run and relays the output. It never does the maths.

| Payment | Money must be back by |
|---|---|
| UPI to a person, IMPS, card to card, wallet | T + 1 |
| UPI to a merchant, ATM, card at a shop, card online | T + 5 |

Banks supported: HDFC, SBI, ICICI, Axis, Kotak, PNB.

## Privacy

- **The phone can do two things.** The gateway allows `sms.search` and `notifications.list`, and denies 33 other phone commands by name, including `sms.send`. Owed uses only `sms.search`.
- **The agent cannot read your SMS.** It has two tools: reading files in its own workspace, and running this one script with `board`, `show`, `draft` or `paid`.
- **Filtering happens on your computer.** `sms.search` cannot filter by a sender such as HDFCBK, so each scan reads recent messages from the phone and drops everything that is not from a bank before storing or sending anything.
- **Message text is never stored.** The ledger holds amounts, dates, references and a masked payee such as `98***@ybl`.
- **The model sees little.** It gets the redacted text of messages the rules cannot read, and the masked output of the chat commands. A draft carries the full reference, so it goes straight to Telegram and skips the model.
- **Telegram sees** the board, alerts and drafts.
- **Owed never** sends SMS or email, logs in to a bank, or files anything.

## Setup

You need Node 24 or later, an Android phone or emulator, a Telegram account and an [OpenRouter](https://openrouter.ai) key (paid, a fraction of a cent per chat reply). Built and tested with OpenClaw 2026.11.6 on Windows 11, against an Android 12 emulator.

**1. Install**

```bash
npm install -g openclaw@2026.11.6
git clone https://github.com/isthatananya/owed && cd owed
npm install && npm test
openclaw onboard        # choose OpenRouter and Telegram; create the bot with @BotFather
```

**2. Lock it down before you pair a phone**

```bash
node setup/make-config.ts
```

This writes two settings files for your folder and prints the commands that apply them. Restart the gateway afterwards. Send your bot a message, then approve yourself with `openclaw pairing approve telegram <code>`.

**3. Pair the phone**

Use `OpenClaw-Android.apk` from an OpenClaw [GitHub release](https://github.com/openclaw/openclaw/releases) that also lists `OpenClaw-Android-SHA256SUMS.txt`, and check the hash. We used v2026.8.2.

```bash
adb install OpenClaw-Android.apk
adb reverse tcp:18789 tcp:18789    # the gateway stays on this computer
openclaw qr                        # enter the setup code in the app
openclaw devices list
openclaw devices approve <requestId>
openclaw nodes status              # copy the node id
```

Allow SMS reading in the app. Leave SMS sending off.

**4. Tell Owed which phone and chat to use**

Create `~/.openclaw/owed/config.json`:

```json
{ "node": "NODE_ID", "chat": "TELEGRAM_CHAT_ID", "model": "deepseek/deepseek-v4.1-flash-1214" }
```

Leave out `model` to turn the fallback off. Put `OPENROUTER_API_KEY=...` in `~/.openclaw/.env`.

**5. Scan, then schedule**

```bash
OWED_VERBOSE=1 node skill/owed/scripts/owed.ts scan
```

The first scan looks back 90 days. Then run the two `openclaw automations create` commands that step 2 printed.

To try it without real messages, use an emulator or a file of made-up messages: see [`demo/`](demo/README.md).

**About the demo video:** the SMS step is fed from a file, not read from a phone, because our PC could not run the emulator smoothly while recording. The gateway, the model and Telegram are real. Reading SMS through `sms.search` was tested separately on an Android emulator.

## Does it work?

Compensation exactly right, to the rupee, on synthetic messages:

| | Exactly right |
|---|---|
| Owed, first try on two unseen sets written by other models | 13/14, no false cases |
| Owed, on our own 61 messages, also used to tune it | 13/13 |
| Plain OpenClaw, same model, same 61 messages, 4 runs | 0 to 4 of 13 |
| Plain OpenClaw, also told the RBI rule, 2 runs | 4 and 5 of 13 |

An earlier version scored 7 of 10 on its first two unseen sets. We fixed what they exposed before the 13/14 test.

Full results and limits: [`eval/results.md`](eval/results.md).

## Limits

- All test messages are synthetic. Ordinary debit and credit alerts follow public formats. We found no public samples of failure and refund alerts, so that wording is our best guess and real ones may differ.
- If the SMS does not say whether a UPI payment went to a person or a merchant, Owed uses the longer deadline and says so. That can understate a claim.
- The circular does not say whether days are calendar or working days. Owed counts calendar days.
- A bank alert that contains an unexplained 4 to 8 digit number is dropped as a possible code, so a few real alerts are missed.
- Owed gives you a figure to raise with your bank. It is not legal advice.

## Development

```bash
npm test
npm run typecheck
node eval/run.ts eval/blind-d.json --verbose
```

## Licence

MIT. Built on OpenClaw, with one runtime dependency, `yaml`.
