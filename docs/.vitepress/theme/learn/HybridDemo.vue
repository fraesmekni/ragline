<script setup lang="ts">
import { computed, ref } from "vue";
// Ragline's real keyword rules and result fusion, running in your browser.
import { fuseResults, keywordTerms } from "../../../../src/hybrid";
import type { SearchResult } from "../../../../src/types";
import QuestionPicker from "./QuestionPicker.vue";
import { chunkById, data, docColor, ranked, type DemoChunk } from "./data";

const index = ref(data.questions.findIndex((q) => q.question.includes("BRZ1")));
const q = computed(() => data.questions[index.value]);
const custom = ref("");
const text = computed(() => custom.value.trim() || q.value.question);

const terms = computed(() => [...new Set(keywordTerms(text.value))]);

/** Same rule as Ragline's stores: a passage must contain every word. */
const keywordHits = computed(() =>
  terms.value.length === 0
    ? []
    : data.chunks.filter((c) => {
        const words = new Set(keywordTerms(c.text));
        return terms.value.every((t) => words.has(t));
      }),
);

const vector = computed(() => ranked(q.value).slice(0, 5));

const asResult = (c: DemoChunk, score: number): SearchResult => ({
  id: c.id,
  docId: c.docId,
  text: c.text,
  tenantId: "demo",
  score,
});
const fused = computed(() =>
  fuseResults(
    vector.value.map((r) => asResult(r.chunk, r.score)),
    keywordHits.value.map((c) => asResult(c, q.value.scores[c.id] ?? 0)),
    5,
  ),
);

const margin = computed(() => {
  const [a, b] = vector.value;
  return a && b ? a.score - b.score : 0;
});

/** Words of a passage, with the searched ones highlighted. */
function highlight(passage: string): { text: string; hit: boolean }[] {
  return passage.split(/([\p{L}\p{N}]+)/u).map((part) => ({
    text: part,
    hit: terms.value.includes(keywordTerms(part)[0] ?? ""),
  }));
}
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">Meaning search, keyword search, and both together</p>
    <p class="learn-demo-hint">
      The keyword search and the merge below are Ragline's real code, running in your
      browser. Try a question, or type your own words.
    </p>
    <QuestionPicker v-model="index" @update:model-value="custom = ''" />
    <input
      v-model="custom"
      class="hybrid-input"
      type="search"
      placeholder="Or type words to search for, e.g. mesh walls"
      aria-label="Words to search for"
    />
    <p class="learn-small">
      Words the keyword search looks for:
      <span v-for="t in terms" :key="t" class="hybrid-term">{{ t }}</span>
      <em v-if="terms.length === 0">none (only common words like "the" or "is")</em>
    </p>

    <div class="hybrid-cols">
      <div class="learn-card" :class="{ faded: custom }">
        <span class="learn-card-label">1. Meaning (vector)</span>
        <p v-if="custom" class="learn-small">
          Pick a question above: meaning scores need the real model.
        </p>
        <ol v-else>
          <li v-for="r in vector" :key="r.chunk.id">
            <span
              class="learn-dot"
              :style="{ background: docColor(r.chunk.docId) }"
            ></span>
            {{ r.chunk.text.slice(0, 70) }}…
            <span class="hybrid-score">{{ r.score.toFixed(3) }}</span>
          </li>
        </ol>
        <p v-if="!custom && margin < 0.03" class="learn-small hybrid-warn">
          The top two are only {{ margin.toFixed(3) }} apart: to the model, these passages
          look almost the same.
        </p>
      </div>

      <div class="learn-card">
        <span class="learn-card-label">2. Keywords</span>
        <p v-if="keywordHits.length === 0" class="learn-small">
          No passage contains every word. That's normal for long questions: meaning search
          does the work there.
        </p>
        <ul v-else class="hybrid-hits">
          <li v-for="c in keywordHits" :key="c.id">
            <span class="learn-dot" :style="{ background: docColor(c.docId) }"></span>
            <template v-for="(w, i) in highlight(c.text)" :key="i">
              <mark v-if="w.hit">{{ w.text }}</mark>
              <template v-else>{{ w.text }}</template>
            </template>
          </li>
        </ul>
      </div>

      <div class="learn-card" :class="{ faded: custom }">
        <span class="learn-card-label">3. Both, merged</span>
        <ol v-if="!custom">
          <li v-for="r in fused" :key="r.id">
            <span class="learn-dot" :style="{ background: docColor(r.docId) }"></span>
            {{ chunkById.get(r.id)?.text.slice(0, 70) }}…
            <span v-if="r.keywordMatch" class="learn-tag hybrid-exact">exact match</span>
          </li>
        </ol>
        <p v-else class="learn-small">Pick a question above to see the merge.</p>
      </div>
    </div>
    <p class="learn-small">
      The merge uses Reciprocal Rank Fusion: a passage gets points for its rank in each
      list (1 ÷ (60 + rank)), so one found by both searches rises to the top.
    </p>
  </div>
</template>

<style scoped>
.hybrid-input {
  width: 100%;
  padding: 8px 12px;
  margin-bottom: 8px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  font-size: 14px;
}
.hybrid-input:focus {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 1px;
}
.hybrid-term {
  display: inline-block;
  margin: 0 3px;
  padding: 0 7px;
  border-radius: 5px;
  background: rgba(219, 39, 119, 0.15);
  color: var(--learn-question);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
}
.hybrid-cols {
  display: grid;
  grid-template-columns: 1fr;
  gap: 10px;
  margin-top: 12px;
}
.hybrid-cols ol,
.hybrid-cols ul {
  padding-left: 18px;
  margin: 0;
  font-size: 13px;
}
.hybrid-cols li {
  margin: 4px 0;
}
.hybrid-hits {
  list-style: none;
  padding-left: 0 !important;
}
.hybrid-score {
  float: right;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.hybrid-warn {
  color: var(--vp-c-warning-1);
}
.hybrid-exact {
  background: var(--learn-question);
  margin-left: 4px;
}
.faded {
  opacity: 0.55;
}
mark {
  background: rgba(219, 39, 119, 0.2);
  color: inherit;
  border-radius: 3px;
}
</style>
