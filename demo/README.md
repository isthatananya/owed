# Demo

Every message in the demo is invented. There are two ways to run it:

- **From a file.** The messages go into `local/demo-sms.json` and Owed reads them from there. No phone or emulator is involved. **The video was made this way.** The OpenClaw gateway, the model and Telegram are real; only the SMS step is replaced.
- **On an Android emulator.** Owed reads the messages through OpenClaw's `sms.search`. `inject.ts` refuses to talk to a real phone.

## From a file

1. Add `"smsFile": "/full/path/to/owed/local/demo-sms.json"` to `~/.openclaw/owed/config.json`. Remove the line to go back to the phone.
2. Start the gateway with `openclaw gateway`.
3. Follow the clip below, adding `--file` to each `inject.ts` command, such as `node demo/inject.ts fail --file`.

The board then ends with "Demo: made-up SMS from a file, not a phone." Demo cases have their own ledger, so they never mix with a phone's.

## On an emulator

1. Start the gateway and the emulator, then run `adb -s emulator-5554 reverse tcp:18789 tcp:18789`.
2. `openclaw nodes status` should show the emulator as connected.
3. Open the bot's chat in Telegram.
4. Send `board` once. The first bot reply after a start is the slowest.
5. For a rehearsal or a retake, add a take number from 2 to 9, such as `node demo/inject.ts fail 2` and `node demo/inject.ts refund 2`. Each take opens a new case. Close the old one with `they paid case N`.

## The clip

| Step | Do | What appears |
|---|---|---|
| 1 | `node demo/inject.ts noise` | An OTP, a personal text and an ad arrive |
| 2 | `node demo/inject.ts fail` | A Rs 500 UPI payment to a person, made 4 days ago, fails |
| 3 | `openclaw automations run <scan id>` | Telegram: the bank is 3 days late and owes Rs 300 |
| 4 | Send `board` | The board, with that case and the total |
| 5 | `node demo/inject.ts refund`, then step 3 again | Telegram: the money is back, but Rs 300 is still owed |
| 6 | Send `draft case N` | The complaint, ready to copy. Nothing is sent to the bank |

`openclaw automations list` prints the scan id. Without step 3, the scan runs by itself every 30 minutes.

## Moving the clock

To show days passing, add `"now": "2026-12-28"` to `~/.openclaw/owed/config.json`. The board then says it is using a demo clock. Remove the line afterwards. Say so in the video if you use it.
