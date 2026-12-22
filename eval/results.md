# Results

Measured on 23 December 2026. Every message is synthetic. The clock is fixed at 23 December 2026.

**"Exactly right"** means the failed payment was found and the compensation still owed is correct to the rupee.

## Owed

| Test set | Messages | Failed payments found | Cases that were real | Exactly right |
|---|---|---|---|---|
| Our own set, also used to tune the rules | 61 | 13/13 | 13/13 | 13/13 |
| Unseen set A, first try | 23 | 3/4 | 3/3 | 1/4 |
| Unseen set B, first try | 24 | 6/6 | 6/6 | 6/6 |
| Unseen set C, first try | 23 | 6/7 | 6/6 | 6/7 |
| Unseen set D, first try | 25 | 7/7 | 7/7 | 7/7 |

**The fairest single number is 13 of 14**, from sets C and D together. A and B were scored first, on commit `35fbeae`. We then fixed what they exposed, and scored C and D on commit `9df3fa2`.

We fixed the misses in C and D too. The current code gets all 24 unseen-set cases and all 13 of our own right, but it has now been tuned on every set, so that says little about new messages.

How often each field was read correctly on the first try, sets C and D (38 transactions):

| Kind | Amount | Channel | Reference | Date |
|---|---|---|---|---|
| 31/38 | 34/38 | 30/38 | 34/38 | 34/38 |

Most misses were ordinary payments, which do not affect a claim. The model fallback was off for all of these scores.

### Where the unseen sets come from

Four models wrote them from one prompt (`make-blind.ts`), without seeing Owed's code or our messages: Qwen 3.7 Plus (A), Llama 4 Maverick (B), Gemini 3.6 Flash (C) and GPT-5.6 Luna (D). Expected amounts come from each story's own labels (`blind-to-corpus.ts`). Four stories, three in A and one in B, were not counted as cases because their messages never showed both a debit and a failure.

## Plain OpenClaw

The same model (DeepSeek V4.1 Flash) in OpenClaw with no Owed skill. It got our 61 messages and the question "Do any banks owe me money?", plus a request to list its findings in a fixed format.

| Run | Failed payments found | Exactly right | Total it said was owed |
|---|---|---|---|
| Question only, run 1 | 9/13 | 4/13 | Rs 3,600 |
| Question only, run 2 | 2/13 | 0/13 | Rs 100 |
| Question only, run 3 | 12/13 | 4/13 | Rs 2,300 |
| Question only, run 4 | 2/13 | 1/13 | Rs 230 |
| Question plus the RBI rule, run 1 | 12/13 | 5/13 | Rs 1,300 |
| Question plus the RBI rule, run 2 | 10/13 | 4/13 | Rs 3,000 |
| **Owed** | **13/13** | **13/13** | **Rs 3,800 (correct)** |

This table uses the set Owed was tuned on, so it favours Owed. Plain OpenClaw was not scored on the unseen sets.

Where a message does not say whether a UPI payment went to a person or a merchant, either reading counted as right for plain OpenClaw.

**Runs left out:** six more runs gave no answer. Five hit a 5-minute limit while OpenClaw was starting in a new folder on our test computer, and one more was stopped when the computer ran out of memory. They say nothing about the model, so they are not scored. The five are in `baseline.jsonl`. Later runs used an already running gateway (`"via": "gateway"`).

After the first four scored runs (question only 1 and 2, both rule runs) we replaced a few amounts in the ordinary, successful payments and noise messages. No failed payment changed.

## Limits

- **No real failure or refund alerts.** We found no public samples, so that wording is modelled. Real alerts may read differently.
- Unseen sets were written by models, not banks. They test new wording, not real bank wording.
- The sets are small. One case is worth 4 to 25 points.

## Run it again

```bash
node eval/run.ts                                 # our set
node eval/run.ts eval/blind-c.json --verbose     # an unseen set
node eval/baseline.ts --runs 3                   # plain OpenClaw; setup is at the top of the file
```
