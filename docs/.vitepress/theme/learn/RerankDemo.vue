<script setup lang="ts">
import { computed, ref } from "vue";
import QuestionPicker from "./QuestionPicker.vue";
import { chunkById, data, docColor } from "./data";

const index = ref(data.questions.findIndex((q) => q.question.includes("winter")));
const reranked = ref(false);
const q = computed(() => data.questions[index.value]);

const rows = computed(() => {
  const list = Object.entries(q.value.rerank).map(([id, rerankScore]) => ({
    chunk: chunkById.get(id)!,
    score: q.value.scores[id] ?? 0,
    rerankScore,
  }));
  return reranked.value
    ? [...list].sort((a, b) => b.rerankScore - a.rerankScore || b.score - a.score)
    : [...list].sort((a, b) => b.score - a.score);
});

/** The best passage by meaning, to say whether the reranker moved it. */
const firstByMeaning = computed(
  () => Object.entries(q.value.scores).sort((a, b) => b[1] - a[1])[0]?.[0],
);
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">A second opinion on the order</p>
    <p class="learn-demo-hint">
      The six best passages by meaning, then the same six after a reranker read each one
      with the question. Real scores from a small local model (llama3.2) used as the
      reranker.
    </p>
    <QuestionPicker v-model="index" @update:model-value="reranked = false" />
    <div class="learn-row rerank-toggle">
      <button
        type="button"
        class="learn-button"
        :aria-pressed="!reranked"
        @click="reranked = false"
      >
        Order by meaning
      </button>
      <button
        type="button"
        class="learn-button primary"
        :aria-pressed="reranked"
        @click="reranked = true"
      >
        Rerank ↯
      </button>
    </div>
    <TransitionGroup tag="ol" name="rerank" class="rerank-list">
      <li v-for="(r, i) in rows" :key="r.chunk.id">
        <span class="rerank-pos">{{ i + 1 }}</span>
        <span class="learn-dot" :style="{ background: docColor(r.chunk.docId) }"></span>
        <span class="rerank-text">{{ r.chunk.text }}</span>
        <span class="rerank-scores">
          <span :class="{ strong: !reranked }">meaning {{ r.score.toFixed(3) }}</span>
          <span :class="{ strong: reranked }">rerank {{ r.rerankScore.toFixed(1) }}</span>
        </span>
      </li>
    </TransitionGroup>
    <p v-if="reranked" class="learn-small" aria-live="polite">
      <template
        v-if="
          rows[0].chunk.id === firstByMeaning &&
          rows[0].rerankScore > (rows[1]?.rerankScore ?? 0)
        "
      >
        The reranker agrees on the best passage, and is much more certain: the others
        score far lower, so a <code>minRerankScore</code> could drop them.
      </template>
      <template v-else-if="rows[0].chunk.id !== firstByMeaning">
        The reranker moved a different passage to the top. Is it better? Read both: a
        small reranker can be wrong too. That's why you measure with evaluations before
        trusting a setting.
      </template>
      <template v-else>
        The reranker gives several passages the same score: it can't tell them apart.
      </template>
    </p>
  </div>
</template>

<style scoped>
.rerank-toggle {
  gap: 8px;
  margin-bottom: 12px;
}
.rerank-toggle .learn-button[aria-pressed="false"].primary {
  opacity: 0.85;
}
.rerank-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rerank-list li {
  display: grid;
  grid-template-columns: 22px auto 1fr auto;
  gap: 8px;
  align-items: center;
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--vp-c-bg);
  font-size: 13px;
  line-height: 1.45;
}
.rerank-pos {
  font-weight: 700;
  color: var(--vp-c-text-2);
}
.rerank-text {
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.rerank-scores {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: 11px;
  color: var(--vp-c-text-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.rerank-scores .strong {
  color: var(--vp-c-text-1);
  font-weight: 600;
}
.rerank-move {
  transition: transform 0.6s ease;
}
</style>
