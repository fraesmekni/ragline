// Builds docs/.vitepress/theme/learn/data.json, the data of the "Learn RAG" demos,
// with real Ragline output from local Ollama models (nomic-embed-text and llama3.2).
// Usage: pnpm build && node scripts/learn-data.mjs
import { writeFileSync } from "node:fs";
import { createRAG, createChunker } from "../dist/index.js";
import { ollama } from "../dist/ollama.js";
import { memoryStore } from "../dist/memory.js";
import { llmReranker } from "../dist/rerank.js";

const OUT = new URL("../docs/.vitepress/theme/learn/data.json", import.meta.url);

const DOCS = [
  {
    docId: "returns.md",
    title: "Returns and refunds",
    text: `Unused items can be returned within 45 days of delivery for a full refund. Items marked Final sale on the product page cannot be returned.

Used items can be returned within 30 days if they failed under normal use. These are handled as warranty claims.

Start a return from Account > Orders and print the prepaid label. Returns are free inside the country. We inspect the item within 3 business days of receiving it.

Refunds go back to the original payment method within 5 business days after inspection. Store credit is issued instantly and includes a 10% bonus.

There is no restocking fee, except for opened stoves and fuel canisters, which have a 15% fee for safety inspection.`,
  },
  {
    docId: "shipping.md",
    title: "Shipping FAQ",
    text: `Standard shipping is free on orders over $75. Below that, it costs $6.95. Express shipping (1 to 2 business days) costs $14.95 on any order.

Standard delivery takes 3 to 5 business days. International delivery takes 7 to 14 business days, and duties are paid by the customer.

You can edit or cancel an order for 1 hour after placing it, from Account > Orders. After that, the order is packed.`,
  },
  {
    docId: "tents.md",
    title: "Tent catalog",
    text: `Trailhead 3 (TNT-TRL3) is a three-person tent for spring to autumn. It weighs 2.4 kg and costs $289. The rain fly is waterproof to 3000 mm.

Alpine 2 (TNT-ALP2) is a two-person tent for winter camping. Its double wall and snow skirt keep out wind and snow. It weighs 3.1 kg and costs $449.

Breeze 1 (TNT-BRZ1) is an ultralight one-person tent for summer hiking. It weighs 0.9 kg and costs $199. The mesh walls keep you cool on hot nights.`,
  },
  {
    docId: "warranty.md",
    title: "Warranty guide",
    text: `All gear has a 2-year warranty against defects in materials and workmanship. Tents and backpacks have a lifetime warranty on zippers and seams.

The warranty does not cover normal wear, accidents, or damage from fire and sharp objects. Stoves are covered for 1 year.

To make a claim, send a photo of the defect and your order number from Account > Orders. We repair, replace or refund the item within 10 business days.`,
  },
];

const QUESTIONS = [
  "How long do refunds take?",
  "Is the TNT-TRL3 waterproof?",
  "Which tent is good for winter camping?",
  "When is shipping free?",
  "What is the TNT-BRZ1?",
  "What is the capital of France?",
];

const embedder = ollama.embedder("nomic-embed-text");
const llm = ollama.chat("llama3.2", { temperature: 0 });
const reranker = llmReranker(ollama.chat("llama3.2", { temperature: 0 }));
const chunker = createChunker({ size: 220, overlap: 0 });
const scope = { tenantId: "default" };

// 1. Chunk and embed, exactly as ingest() does, so we can keep the vectors.
const chunks = DOCS.flatMap((d) =>
  chunker.chunk(d.text).map((text, i) => ({
    id: `${d.docId}#${i}`,
    docId: d.docId,
    text,
    metadata: { title: d.title, chunkIndex: i },
    tenantId: "default",
  })),
);
const vectors = await embedder.embed(chunks.map((c) => c.text));
chunks.forEach((c, i) => (c.embedding = vectors[i]));
const store = memoryStore();
await store.add(chunks);
console.log(`${chunks.length} chunks, ${vectors[0].length} dimensions`);

// 2. A pipeline on the same store, for real answers.
const rag = createRAG({ embedder, store, llm, chunker, topK: 3, minScore: 0.72 });

// 3. A 2D map of the vectors (PCA by power iteration), questions included.
const qVectors = await embedder.embed(QUESTIONS);
const all = [...vectors, ...qVectors];
const dim = all[0].length;
const mean = Array.from(
  { length: dim },
  (_, j) => all.reduce((s, v) => s + v[j], 0) / all.length,
);
const centered = all.map((v) => v.map((x, j) => x - mean[j]));
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function component(data, avoid = []) {
  let w = Array.from({ length: dim }, (_, j) => Math.sin(j + 1 + avoid.length));
  for (let it = 0; it < 200; it++) {
    const next = new Array(dim).fill(0);
    for (const row of data) {
      const p = dot(row, w);
      for (let j = 0; j < dim; j++) next[j] += p * row[j];
    }
    for (const a of avoid) {
      const p = dot(next, a);
      for (let j = 0; j < dim; j++) next[j] -= p * a[j];
    }
    const n = Math.hypot(...next);
    w = next.map((x) => x / n);
  }
  return w;
}
const pc1 = component(centered);
const pc2 = component(centered, [pc1]);
const raw = centered.map((v) => [dot(v, pc1), dot(v, pc2)]);
const xs = raw.map((p) => p[0]);
const ys = raw.map((p) => p[1]);
const norm = (v, arr) => (v - Math.min(...arr)) / (Math.max(...arr) - Math.min(...arr));
const pos = raw.map(([x, y]) => [+norm(x, xs).toFixed(3), +norm(y, ys).toFixed(3)]);

// 4. For each question: every score, keyword matches, reranker scores, answers.
const questions = [];
for (const [qi, q] of QUESTIONS.entries()) {
  const qv = qVectors[qi];
  const ranked = await store.search(qv, chunks.length, scope);
  const keyword = await store.keywordSearch(q, qv, chunks.length, scope);
  const top = ranked.slice(0, 6);
  const rr = await reranker.rerank(
    q,
    top.map((s) => s.text),
  );
  const answer = await rag.query(q);
  const noRag = await llm.generate([{ role: "user", content: q }]);
  questions.push({
    question: q,
    pos: pos[chunks.length + qi],
    scores: Object.fromEntries(ranked.map((s) => [s.id, +s.score.toFixed(4)])),
    keyword: keyword.map((s) => s.id),
    rerank: Object.fromEntries(top.map((s, i) => [s.id, +(rr[i] ?? 0).toFixed(3)])),
    answer: answer.text,
    answerSources: answer.sources.map((s) => s.id),
    noRagAnswer: noRag,
  });
  console.log(
    `- ${q}: top ${ranked[0].id} ${ranked[0].score.toFixed(3)}, keyword ${keyword.length}, answer from ${answer.sources.length} sources`,
  );
}

const out = {
  note: "Generated by Ragline 0.5 with Ollama: nomic-embed-text embeddings and llama3.2 answers (temperature 0). Chunk size 220, no overlap, topK 3, minScore 0.72.",
  dimensions: vectors[0].length,
  docs: DOCS.map(({ docId, title, text }) => ({ docId, title, text })),
  chunks: chunks.map((c, i) => ({
    id: c.id,
    docId: c.docId,
    title: c.metadata.title,
    text: c.text,
    pos: pos[i],
    preview: c.embedding.slice(0, 8).map((x) => +x.toFixed(3)),
  })),
  questions,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log("wrote data.json");
