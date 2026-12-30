# Check answer quality in CI

A change to your prompts, chunk size, documents or models can quietly make answers worse. Run [evaluations](/guide/evaluations) on every pull request, and fail the build when the search gets worse.

## The test questions

Write 10 to 50 questions your users really ask, with the document that holds the answer, and words the answer must contain:

```js
// eval/cases.js
export const cases = [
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
  { question: "Can I return a used stove?", expectedDocs: ["returns.md"] },
];
```

## The script

It builds the pipeline on a fresh in-memory store, so it never touches your production data:

```js
// eval/run.js
import { createRAG } from "@faresmekni/ragline";
import { openAI } from "@faresmekni/ragline/openai";
import { memoryStore } from "@faresmekni/ragline/memory";
import { evaluate, formatReport } from "@faresmekni/ragline/eval";
import { cases } from "./cases.js";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: memoryStore(),
  llm: openAI.chat("gpt-4o-mini"),
  hybrid: true, // the same settings as production
});
await rag.ingest("./docs");

// Search only: no answers, so it's fast and costs almost nothing.
const report = await evaluate(rag, cases, { retrievalOnly: true });
console.log(formatReport(report));

const { hitRate = 0, mrr = 0, errors } = report.summary;
if (errors > 0 || hitRate < 0.9 || mrr < 0.7) {
  console.error("Search quality dropped below the target.");
  process.exit(1);
}
```

Start with targets a little below today's scores, and raise them as you improve.

## The workflow

```yaml
# .github/workflows/eval.yml
name: Answer quality

on:
  pull_request:

permissions:
  contents: read

jobs:
  eval:
    # Pull requests from forks don't get your secrets: skip them.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: node eval/run.js
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

Add `OPENAI_API_KEY` in **Settings > Secrets and variables > Actions**. The check runs for pull requests from branches of your own repository.

## Check the answers too

Remove `retrievalOnly` to also generate the answers and check `mustInclude`, and add a `judge` to grade correctness and groundedness. It costs one answer per question, plus the judge calls:

```js
const report = await evaluate(rag, cases, { judge: openAI.chat("gpt-4o") });
if ((report.summary.passRate ?? 0) < 0.9) process.exit(1);
```
