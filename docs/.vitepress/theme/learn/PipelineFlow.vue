<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

interface Step {
  id: string;
  label: string;
  sub: string;
  what: string;
  ragline: string;
  code: string;
  /** Shown only when this feature is on. */
  needs?: "history" | "hybrid" | "reranker";
  /** Drawn next to the previous step, as a parallel branch. */
  parallel?: boolean;
}

const INGEST: Step[] = [
  {
    id: "source",
    label: "Your data",
    sub: "files, text, records",
    what: "Anything with text: a folder of PDFs, Word or Markdown files, an upload, or rows from a database.",
    ragline:
      "rag.ingest() takes a path, raw text, a list of records, or a file in memory.",
    code: 'await rag.ingest("./docs");',
  },
  {
    id: "loader",
    label: "Load",
    sub: "file → text",
    what: "Each file is turned into plain text. Useful details are kept, like the page number of each PDF page, so answers can cite it.",
    ragline: "The Loader. The default one reads PDF, Word, HTML, CSV, Markdown and text.",
    code: "createFileLoader({ parsers: { ... } })",
  },
  {
    id: "chunk",
    label: "Chunk",
    sub: "text → passages",
    what: "The text is cut into passages of about 1,000 characters, at paragraph and sentence boundaries. Search works on passages, not whole documents.",
    ragline: "The Chunker: createChunker({ size, overlap }).",
    code: "createChunker({ size: 1000, overlap: 150 })",
  },
  {
    id: "embed-i",
    label: "Embed",
    sub: "passage → vector",
    what: "An embedding model turns each passage into a list of numbers (a vector) that captures its meaning. Unchanged passages reuse their stored vector, so re-ingesting is cheap.",
    ragline: "The Embedder, e.g. openAI.embedder() or ollama.embedder().",
    code: 'openAI.embedder("text-embedding-3-small")',
  },
  {
    id: "store-i",
    label: "Store",
    sub: "save vectors",
    what: "Passages and their vectors are saved in a vector store. A document ingested again replaces its old version.",
    ragline: "The VectorStore: memoryStore(), postgresStore() or mongoStore().",
    code: "postgresStore({ connectionString })",
  },
];

const QUERY: Step[] = [
  {
    id: "question",
    label: "Question",
    sub: "from the user",
    what: "A user asks something in plain words, maybe as a follow-up to earlier messages.",
    ragline: "rag.query(question, options)",
    code: 'await rag.query("How much is it?", { history })',
  },
  {
    id: "rewrite",
    label: "Rewrite",
    sub: "follow-up → full question",
    needs: "history",
    what: '"How much is it?" can\'t be searched on its own. The LLM rewrites it using the conversation: "How much is the Alpine 2 tent?"',
    ragline: "Automatic when you pass history. Turn it off with rewriteQuestion: false.",
    code: "{ history, rewriteQuestion: true }",
  },
  {
    id: "embed-q",
    label: "Embed",
    sub: "question → vector",
    what: "The question goes through the same embedding model as the passages, so they can be compared.",
    ragline: "The same Embedder as for ingest.",
    code: "embedder.embed([question])",
  },
  {
    id: "search",
    label: "Vector search",
    sub: "closest meaning",
    what: "The store finds the passages whose vectors are closest to the question's vector, with a score from 0 to 1.",
    ragline: "store.search(), scoped to the tenant, with your metadata filter.",
    code: "{ topK: 4, filter: { category: 'tents' } }",
  },
  {
    id: "keyword",
    label: "Keyword search",
    sub: "exact words",
    needs: "hybrid",
    parallel: true,
    what: "At the same time, a keyword search finds passages that contain every word of the question. Good for codes and names.",
    ragline:
      "store.keywordSearch(), then the two lists are merged (Reciprocal Rank Fusion).",
    code: "createRAG({ ..., hybrid: true })",
  },
  {
    id: "filter",
    label: "Filter",
    sub: "drop weak matches",
    what: "Passages that score too low, or far below the best one, are dropped, so the model isn't given unrelated text.",
    ragline: "minScore and maxScoreGap.",
    code: "{ minScore: 0.72, maxScoreGap: 0.08 }",
  },
  {
    id: "rerank",
    label: "Rerank",
    sub: "best answer first",
    needs: "reranker",
    what: "A reranker reads the question and each passage together, scores how well it answers, and keeps the best ones.",
    ragline: "A Reranker: cohereReranker(), llmReranker(llm)...",
    code: "createRAG({ ..., reranker: cohereReranker() })",
  },
  {
    id: "prompt",
    label: "Prompt",
    sub: "passages + question",
    what: "The passages are numbered and put next to the question, with rules: answer only from them, cite them, say you don't know otherwise.",
    ragline: "buildMessages(), with SYSTEM_PROMPT.",
    code: "buildMessages(question, sources, history)",
  },
  {
    id: "llm",
    label: "Generate",
    sub: "the LLM writes",
    what: "The chat model writes the answer from the passages, citing them as [1], [2]. It can be streamed word by word.",
    ragline: "The LLM, e.g. openAI.chat() or ollama.chat().",
    code: "{ stream: true } → for await (const token of textStream)",
  },
  {
    id: "answer",
    label: "Answer",
    sub: "text + sources",
    what: "The user gets the answer and the passages it came from, so they can check it.",
    ragline: "{ text, sources } or { textStream, sources }",
    code: "answer.sources[0].metadata.page",
  },
];

const features = ref({ history: true, hybrid: true, reranker: true });
const lane = ref<"ingest" | "query">("query");
const selected = ref<string>("search");
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | undefined;

const steps = computed(() =>
  (lane.value === "ingest" ? INGEST : QUERY).filter(
    (s) => !s.needs || features.value[s.needs],
  ),
);

/** Steps grouped into columns: a parallel step shares its column with the one before. */
const columns = computed(() => {
  const cols: Step[][] = [];
  for (const s of steps.value) {
    if (s.parallel && cols.length) cols[cols.length - 1].push(s);
    else cols.push([s]);
  }
  return cols;
});

const current = computed(
  () => steps.value.find((s) => s.id === selected.value) ?? steps.value[0],
);

function stop() {
  if (timer) clearInterval(timer);
  timer = undefined;
  playing.value = false;
}

function play() {
  stop();
  playing.value = true;
  let i = 0;
  selected.value = columns.value[0][0].id;
  timer = setInterval(() => {
    i++;
    if (i >= columns.value.length) return stop();
    selected.value = columns.value[i][0].id;
  }, 1300);
}

watch(
  [lane, features],
  () => {
    stop();
    if (!steps.value.some((s) => s.id === selected.value))
      selected.value = steps.value[0].id;
  },
  { deep: true },
);
onBeforeUnmount(stop);

const activeColumn = computed(() =>
  columns.value.findIndex((col) => col.some((s) => s.id === current.value.id)),
);
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">The two pipelines inside Ragline</p>
    <p class="learn-demo-hint">
      Ingest runs once per document. Query runs for every question. Press play, or click
      any step to see what it does and which part of Ragline does it.
    </p>

    <div class="learn-row flow-controls">
      <div class="learn-picker" role="group" aria-label="Pipeline">
        <button
          type="button"
          class="learn-chip"
          :aria-pressed="lane === 'ingest'"
          @click="lane = 'ingest'"
        >
          1. Ingest (once)
        </button>
        <button
          type="button"
          class="learn-chip"
          :aria-pressed="lane === 'query'"
          @click="lane = 'query'"
        >
          2. Query (every question)
        </button>
      </div>
      <button
        type="button"
        class="learn-button primary"
        @click="playing ? stop() : play()"
      >
        {{ playing ? "■ Stop" : "▶ Play" }}
      </button>
    </div>
    <div
      v-if="lane === 'query'"
      class="learn-row flow-features"
      role="group"
      aria-label="Options"
    >
      <label
        ><input v-model="features.history" type="checkbox" /> Follow-up question
        (history)</label
      >
      <label><input v-model="features.hybrid" type="checkbox" /> Hybrid search</label>
      <label><input v-model="features.reranker" type="checkbox" /> Reranker</label>
    </div>

    <div class="flow" role="list">
      <template v-for="(col, ci) in columns" :key="col[0].id">
        <div class="flow-col" role="listitem">
          <button
            v-for="s in col"
            :key="s.id"
            type="button"
            class="flow-step"
            :class="{
              active: current.id === s.id || (ci === activeColumn && playing),
              done: ci < activeColumn,
              optional: s.needs,
            }"
            :aria-pressed="current.id === s.id"
            @click="
              stop();
              selected = s.id;
            "
          >
            <strong>{{ s.label }}</strong>
            <span>{{ s.sub }}</span>
          </button>
        </div>
        <div
          v-if="ci < columns.length - 1"
          class="flow-arrow"
          :class="{ lit: ci < activeColumn }"
          aria-hidden="true"
        >
          <span class="flow-pulse" v-if="playing && ci === activeColumn - 1"></span>→
        </div>
      </template>
    </div>

    <div class="learn-card flow-detail" aria-live="polite">
      <span class="learn-card-label">{{ current.label }}</span>
      <p>{{ current.what }}</p>
      <p class="learn-small"><strong>In Ragline:</strong> {{ current.ragline }}</p>
      <code>{{ current.code }}</code>
    </div>
    <p class="learn-small">Dashed steps are optional: switch them on and off above.</p>
  </div>
</template>

<style scoped>
.flow-controls {
  justify-content: space-between;
}
.flow-controls .learn-picker {
  margin-bottom: 0;
}
.flow-features {
  gap: 18px;
  margin: 12px 0 0;
  font-size: 13px;
}
.flow-features input {
  accent-color: var(--vp-c-brand-1);
  margin-right: 4px;
}
.flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 4px;
  margin: 18px 0 14px;
  padding: 6px 2px 10px;
}
.flow-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 0 0 auto;
}
.flow-step {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 96px;
  padding: 10px 8px;
  border: 2px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  cursor: pointer;
  text-align: center;
  transition:
    border-color 0.3s,
    background 0.3s,
    transform 0.3s;
}
.flow-step strong {
  font-size: 13px;
}
.flow-step span {
  font-size: 11px;
  color: var(--vp-c-text-2);
}
.flow-step.optional {
  border-style: dashed;
}
.flow-step.done {
  border-color: var(--vp-c-brand-soft);
}
.flow-step.active {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  transform: translateY(-2px);
}
.flow-step:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.flow-arrow {
  position: relative;
  flex: 0 0 auto;
  color: var(--vp-c-text-3);
  font-size: 18px;
  transition: color 0.3s;
}
.flow-arrow.lit {
  color: var(--vp-c-brand-1);
}
.flow-pulse {
  position: absolute;
  top: 50%;
  left: -4px;
  width: 8px;
  height: 8px;
  margin-top: -4px;
  border-radius: 50%;
  background: var(--learn-question);
  animation: pulse-move 1.3s ease-in-out;
}
@keyframes pulse-move {
  from {
    transform: translateX(0);
    opacity: 1;
  }
  to {
    transform: translateX(18px);
    opacity: 0;
  }
}
.flow-detail p {
  margin: 4px 0 8px;
}
.flow-detail code {
  font-size: 12px;
}
@media (max-width: 640px) {
  .flow {
    flex-direction: column;
    align-items: stretch;
  }
  .flow-col {
    flex-direction: row;
  }
  .flow-step {
    flex: 1;
  }
  .flow-arrow {
    transform: rotate(90deg);
    align-self: center;
  }
}
</style>
