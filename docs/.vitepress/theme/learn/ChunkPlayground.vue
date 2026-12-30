<script setup lang="ts">
import { computed, ref } from "vue";
// Ragline's real chunker, running in your browser.
import { createChunker } from "../../../../src/chunker";
import { data } from "./data";

const text = ref(data.docs[0].text);
const size = ref(220);
const overlap = ref(0);

const chunks = computed(() => {
  const safeOverlap = Math.min(overlap.value, size.value - 10);
  try {
    return createChunker({ size: size.value, overlap: safeOverlap }).chunk(text.value);
  } catch {
    return [];
  }
});

/** How much of a chunk repeats the end of the previous one. */
function repeated(i: number): number {
  if (i === 0) return 0;
  const prev = chunks.value[i - 1];
  const cur = chunks.value[i];
  for (let n = Math.min(prev.length, cur.length); n > 0; n--) {
    if (prev.endsWith(cur.slice(0, n))) return n;
  }
  return 0;
}

const colors = ["--learn-doc-0", "--learn-doc-1", "--learn-doc-2", "--learn-doc-3"];
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">Cut a document into passages</p>
    <p class="learn-demo-hint">
      Move the sliders, or type your own text. This is Ragline's real chunker running in
      your browser: it cuts at paragraphs first, then sentences, then words.
    </p>
    <div class="learn-row">
      <label class="learn-slider">
        <span
          >Passage size: <strong>{{ size }}</strong> characters</span
        >
        <input v-model.number="size" type="range" min="80" max="800" step="10" />
      </label>
      <label class="learn-slider">
        <span
          >Overlap: <strong>{{ Math.min(overlap, size - 10) }}</strong> characters</span
        >
        <input v-model.number="overlap" type="range" min="0" max="200" step="10" />
      </label>
    </div>
    <details class="chunk-source">
      <summary>Edit the text</summary>
      <textarea v-model="text" rows="7" aria-label="Text to cut into passages"></textarea>
    </details>
    <p class="learn-small" aria-live="polite">
      {{ chunks.length }} passages from {{ text.length }} characters
    </p>
    <ol class="chunk-list">
      <li
        v-for="(chunk, i) in chunks"
        :key="i + chunk.slice(0, 20)"
        :style="{ '--c': `var(${colors[i % colors.length]})` }"
      >
        <span class="chunk-n">{{ i + 1 }}</span>
        <span>
          <mark v-if="repeated(i)" title="Repeated from the previous passage">{{
            chunk.slice(0, repeated(i))
          }}</mark>{{ chunk.slice(repeated(i)) }}
        </span>
        <span class="chunk-len">{{ chunk.length }}</span>
      </li>
    </ol>
    <div class="learn-legend">
      <span
        ><mark class="chunk-mark-sample">highlighted</mark> text is repeated from the
        previous passage (the overlap)</span
      >
    </div>
  </div>
</template>

<style scoped>
.chunk-source {
  margin: 12px 0 4px;
  font-size: 13px;
}
.chunk-source summary {
  cursor: pointer;
  color: var(--vp-c-brand-1);
}
.chunk-source textarea {
  width: 100%;
  margin-top: 8px;
  padding: 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  font-size: 13px;
  font-family: inherit;
  resize: vertical;
}
.chunk-list {
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.chunk-list li {
  display: grid;
  grid-template-columns: 26px 1fr auto;
  gap: 10px;
  align-items: start;
  padding: 8px 10px;
  margin: 0;
  border-radius: 8px;
  border-left: 4px solid var(--c);
  background: var(--vp-c-bg);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
}
.chunk-n {
  font-weight: 700;
  color: var(--c);
}
.chunk-len {
  font-size: 11px;
  color: var(--vp-c-text-3);
  font-variant-numeric: tabular-nums;
}
mark,
.chunk-mark-sample {
  background: rgba(219, 39, 119, 0.18);
  color: inherit;
  border-radius: 3px;
}
</style>
