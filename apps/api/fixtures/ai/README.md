# AI accuracy fixtures

Sample inputs with expected answers for the AI accuracy targets (#11).

| File          | Task                                            | Source                                                                                                   |
| ------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `orders.json` | OR-02 order generation (#12): 5 chats, 20 cases | Written by Claude in the style of a group chat. Not collected from real people. Prices are illustrative. |

Menu (MN-03) and bill (BL-02) photos are not collected yet, so those checks have not been run.

## Running the OR-02 check

```sh
# Mock AI (free, only checks the harness)
pnpm --filter api eval:orders

# OpenAI, as configured in the API (the key is read from the environment, never from a file in the repo)
AI_PROVIDER=openai OPENAI_API_KEY=... pnpm --filter api eval:orders -- --out fixtures/ai/results/orders-openai.json

# Re-score a saved run without calling the AI again
pnpm --filter api eval:orders -- --rescore fixtures/ai/results/orders-openai-run1.json
```

A case is one expected order line (member, item, quantity, option set) or one expected question to a
member (`needsChoice`). A chat is correct without edits when every case matches, there are no extra
lines and the AI asked no question that was not expected. Targets: at least 4 of 5 chats correct and
at least 90% of cases matched.

## Results

| Run                                     | Model        | Chats correct | Cases matched | Target met          |
| --------------------------------------- | ------------ | ------------- | ------------- | ------------------- |
| `results/orders-openai-run1.json`       | gpt-4.1-mini | 0/5           | 15/20 (75%)   | No                  |
| `results/orders-openai-run2.json`       | gpt-4.1-mini | 0/5           | 15/20 (75%)   | No                  |
| `results/orders-openai-gpt41-run1.json` | gpt-4.1      | 3/5           | 19/20 (95%)   | Cases yes, chats no |

All runs are from 2026-11-30, scored against the current `orders.json`. Run 1 was first scored against an
earlier expectation for "trà vải" (a question). The product rule is to pick the only free base size, so the
expected answer is now size M, and run 1 was re-scored with `--rescore`.
