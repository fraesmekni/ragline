# Evaluations

Is hybrid search worth it on your data? Does reranking help? Is `minScore` too strict? Write a few test questions with what a good result looks like, and measure instead of guessing.

```ts
import { evaluate, formatReport } from "@faresmekni/ragline/eval";

const cases = [
  {
    question: "How much is the TNT-TRL3?",
    expectedDocs: ["tents.md"],
    mustInclude: ["$289"],
  },
  {
    question: "When is shipping free?",
    expectedDocs: ["shipping.md"],
    mustInclude: ["$75"],
  },
  {
    question: "Can I return a used stove?",
    expectedAnswer: "Only within 30 days, as a warranty claim.",
  },
];

console.log(formatReport(await evaluate(rag, cases)));
```

```text
Evaluation: 3 questions

  Right document found        100%
  Ranked first (MRR)          0.75
  Expected documents found    100%
  Answers with must-include   50%
  Average time                1.4 s

Needs a look (1):
  - "When is shipping free?": answer misses "$75"
```

## What to check

| Check            | Measures                                                                                          | Costs                   |
| ---------------- | ------------------------------------------------------------------------------------------------- | ----------------------- |
| `expectedDocs`   | the search: was one of these documents found, and how high (`"tents.md"` matches `docs/tents.md`) | nothing extra           |
| `mustInclude`    | the answer contains these words or numbers, ignoring case                                         | nothing extra           |
| `expectedAnswer` | with a `judge`: is the answer correct compared with this one                                      | one judge call          |
| `judge`          | is every answer supported by its sources (`groundedness`), from 0 to 1                            | one judge call per case |

A case can also carry its own `options`, such as a `filter` or a `history`, to test follow-up questions.

## Grading answers with a judge

```ts
import { openAI } from "@faresmekni/ragline/openai";

const report = await evaluate(rag, cases, { judge: openAI.chat("gpt-4o") });
```

Use a strong model as the judge: small local models grade too generously.

## Test only the search

`{ retrievalOnly: true }` skips the answers: no LLM calls, nearly free. Use it while you tune chunk size, `minScore`, hybrid search or reranking.

## Compare setups

Run the same cases on each setup and put them side by side:

```ts
import { evaluate, formatComparison } from "@faresmekni/ragline/eval";

console.log(
  formatComparison({
    vector: await evaluate(rag, cases, { retrievalOnly: true, query: { hybrid: false } }),
    hybrid: await evaluate(rag, cases, { retrievalOnly: true, query: { hybrid: true } }),
  }),
);
```

```text
                           vector   hybrid
Right document found       75%      100%
Ranked first (MRR)         0.63     0.88
Expected documents found   75%      100%
Average time               0.1 s    0.1 s
```

## Reading the report

`evaluate()` returns every result, so you can check it in code:

| `report.summary` | Meaning                                                 |
| ---------------- | ------------------------------------------------------- |
| `hitRate`        | share of questions where an expected document was found |
| `mrr`            | 1 means the expected document always came first         |
| `recall`         | average share of expected documents found               |
| `passRate`       | share of answers that contain every `mustInclude` item  |
| `correctness`    | average judge grade against `expectedAnswer`            |
| `groundedness`   | average judge grade for "supported by the sources"      |
| `errors`         | questions that failed                                   |

A question that fails (a provider error, a limit) is reported in `report.results` and the others go on. To fail a build when quality drops, see [Check answer quality in CI](/recipes/ci).
