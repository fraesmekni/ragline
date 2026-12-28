/**
 * Minimal Ragline example: ingest some text, then ask a question.
 *
 *   export OPENAI_API_KEY=sk-...
 *   npx tsx examples/chat-basic/index.ts
 */
import { createRAG } from "@faresmekni/ragline";
import { openAI } from "@faresmekni/ragline/openai";
import { memoryStore } from "@faresmekni/ragline/memory";

async function main() {
  const rag = createRAG({
    embedder: openAI.embedder("text-embedding-3-small"),
    store: memoryStore(),
    llm: openAI.chat("gpt-4o-mini"),
  });

  await rag.ingest({
    docId: "about-ragline",
    text: `
    Ragline is an open-source TypeScript library for retrieval-augmented
    generation. It supports pluggable embedders, vector stores and LLMs.
    The in-memory store needs no setup. The MongoDB store scales to millions
    of vectors using Atlas Vector Search.
  `,
  });

  const answer = await rag.query("What vector stores does Ragline support?");
  console.log("\nAnswer:\n" + answer.text);
  console.log("\nSources:");
  for (const s of answer.sources) {
    console.log(`  - ${s.docId} (score ${s.score.toFixed(3)})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
