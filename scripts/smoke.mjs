// Smoke test for the BUILT package (dist/), in both ESM and CommonJS form.
// Runs a full ingest + query with fake providers: no network, no API key.
// Used in CI on every supported Node version, including ones the test runner
// itself does not support.
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const fakeEmbedder = {
  async embed(texts) {
    return texts.map((t) => [t.includes("cat") ? 1 : 0, t.includes("dog") ? 1 : 0]);
  },
};

const fakeLLM = {
  async generate() {
    return "ok";
  },
  async *stream() {
    yield "o";
    yield "k";
  },
};

async function run(label, core, memory, providers) {
  for (const [name, factory] of Object.entries(providers)) {
    assert.equal(typeof factory.embedder, "function", `${name}.embedder`);
    assert.equal(typeof factory.chat, "function", `${name}.chat`);
  }
  const rag = core.createRAG({
    embedder: fakeEmbedder,
    store: memory.memoryStore(),
    llm: fakeLLM,
  });
  const ingested = await rag.ingest({ text: "the cat sat on the mat" });
  assert.equal(ingested.chunks, 1);
  const answer = await rag.query("cat?");
  assert.equal(answer.text, "ok");
  assert.equal(answer.sources.length, 1);
  console.log(`smoke ${label}: ok (node ${process.version})`);
}

await run("esm", await import("../dist/index.js"), await import("../dist/memory.js"), {
  openAI: (await import("../dist/openai.js")).openAI,
  ollama: (await import("../dist/ollama.js")).ollama,
  aiSdk: (await import("../dist/ai-sdk.js")).aiSdk,
});

const load = createRequire(import.meta.url);
await run("cjs", load("../dist/index.cjs"), load("../dist/memory.cjs"), {
  openAI: load("../dist/openai.cjs").openAI,
  ollama: load("../dist/ollama.cjs").ollama,
  aiSdk: load("../dist/ai-sdk.cjs").aiSdk,
});

// Store entries load without their optional drivers being imported up front.
assert.equal(typeof (await import("../dist/postgres.js")).postgresStore, "function");
assert.equal(typeof load("../dist/postgres.cjs").postgresStore, "function");
console.log("smoke stores: ok");

// Rerankers: built package entry points, in both forms, through a full query.
for (const [label, rerank, core, memory] of [
  [
    "esm",
    await import("../dist/rerank.js"),
    await import("../dist/index.js"),
    await import("../dist/memory.js"),
  ],
  [
    "cjs",
    load("../dist/rerank.cjs"),
    load("../dist/index.cjs"),
    load("../dist/memory.cjs"),
  ],
]) {
  for (const name of [
    "cohereReranker",
    "jinaReranker",
    "voyageReranker",
    "llmReranker",
  ]) {
    assert.equal(typeof rerank[name], "function", `${label} ${name}`);
  }
  const rag = core.createRAG({
    embedder: fakeEmbedder,
    store: memory.memoryStore(),
    llm: fakeLLM,
    reranker: rerank.llmReranker({
      generate: async (m) => (m[1].content.includes("dog") ? "9" : "3"),
      stream: fakeLLM.stream,
    }),
  });
  await rag.ingest([{ text: "the cat sat" }, { text: "a cat and a dog" }]);
  const { sources } = await rag.query("cat?");
  assert.equal(sources[0].text, "a cat and a dog");
  assert.equal(sources[0].rerankScore, 0.9);
}
console.log("smoke rerank: ok");

// Evaluations: built entry points, in both forms, through a full run.
for (const [label, evalMod, core, memory] of [
  [
    "esm",
    await import("../dist/eval.js"),
    await import("../dist/index.js"),
    await import("../dist/memory.js"),
  ],
  [
    "cjs",
    load("../dist/eval.cjs"),
    load("../dist/index.cjs"),
    load("../dist/memory.cjs"),
  ],
]) {
  const rag = core.createRAG({
    embedder: fakeEmbedder,
    store: memory.memoryStore(),
    llm: fakeLLM,
  });
  await rag.ingest([{ docId: "cat", text: "the cat sat" }]);
  const report = await evalMod.evaluate(rag, [
    { question: "cat?", expectedDocs: ["cat"], mustInclude: ["ok"] },
  ]);
  assert.equal(report.summary.hitRate, 1, `${label} hitRate`);
  assert.equal(report.summary.passRate, 1, `${label} passRate`);
  assert.match(evalMod.formatReport(report), /Every question passed/);
}
console.log("smoke eval: ok");
