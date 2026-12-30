<script setup lang="ts">
import { computed, ref } from "vue";
import QuestionPicker from "./QuestionPicker.vue";
import { MIN_SCORE, data, docColor, ranked, type DemoChunk } from "./data";

const W = 640;
const H = 400;
const PAD = 36;
const x = (p: [number, number]) => PAD + p[0] * (W - 2 * PAD);
const y = (p: [number, number]) => PAD + (1 - p[1]) * (H - 2 * PAD);

const index = ref(0);
const topK = ref(3);
const minScore = ref(MIN_SCORE);
const focused = ref<DemoChunk | null>(null);

const q = computed(() => data.questions[index.value]);
const results = computed(() => ranked(q.value));
const kept = computed(() =>
  results.value.filter((r) => r.score >= minScore.value).slice(0, topK.value),
);
const keptIds = computed(() => new Set(kept.value.map((r) => r.chunk.id)));
const shown = computed(() => focused.value ?? kept.value[0]?.chunk ?? null);

/** Bars stretch the 0.6 to 0.9 range, where all the scores here fall. */
const barWidth = (score: number) =>
  `${Math.max(0, Math.min(1, (score - 0.6) / 0.3)) * 100}%`;
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">A map of meaning</p>
    <p class="learn-demo-hint">
      Each dot is one passage from the shop's documents, placed by its embedding. Passages
      about the same topic sit close together. Pick a question: it lands on the map too,
      and the search keeps the closest passages.
    </p>
    <QuestionPicker v-model="index" />

    <div class="map-layout">
      <svg
        :viewBox="`0 0 ${W} ${H}`"
        class="map"
        role="img"
        :aria-label="`Map of ${data.chunks.length} passages and the question: ${q.question}`"
      >
        <!-- lines from the question to the passages it keeps -->
        <line
          v-for="r in kept"
          :key="'l' + r.chunk.id"
          :x1="x(q.pos)"
          :y1="y(q.pos)"
          :x2="x(r.chunk.pos)"
          :y2="y(r.chunk.pos)"
          class="map-line"
        />
        <g
          v-for="c in data.chunks"
          :key="c.id"
          class="map-point learn-focus"
          tabindex="0"
          role="button"
          :aria-label="`${c.title}: ${c.text}`"
          :class="{ dim: !keptIds.has(c.id), active: shown?.id === c.id }"
          @mouseenter="focused = c"
          @focus="focused = c"
          @click="focused = c"
          @mouseleave="focused = null"
        >
          <circle :cx="x(c.pos)" :cy="y(c.pos)" r="9" :fill="docColor(c.docId)" />
        </g>
        <!-- the question -->
        <g class="map-question">
          <circle :cx="x(q.pos)" :cy="y(q.pos)" r="14" class="map-question-halo" />
          <text :x="x(q.pos)" :y="y(q.pos) + 6" text-anchor="middle" class="map-star">
            ★
          </text>
        </g>
      </svg>

      <div class="map-side">
        <div class="learn-row">
          <label class="learn-slider">
            <span
              >Keep the best <strong>{{ topK }}</strong> (topK)</span
            >
            <input v-model.number="topK" type="range" min="1" max="6" />
          </label>
          <label class="learn-slider">
            <span
              >Minimum score <strong>{{ minScore.toFixed(2) }}</strong> (minScore)</span
            >
            <input
              v-model.number="minScore"
              type="range"
              min="0.6"
              max="0.9"
              step="0.01"
            />
          </label>
        </div>
        <ol class="map-results" aria-live="polite">
          <li
            v-for="(r, i) in results.slice(0, 6)"
            :key="r.chunk.id"
            :class="{ dim: !keptIds.has(r.chunk.id) }"
            @mouseenter="focused = r.chunk"
            @mouseleave="focused = null"
          >
            <span
              class="learn-dot"
              :style="{ background: docColor(r.chunk.docId) }"
            ></span>
            <span class="map-result-text">{{ r.chunk.text.slice(0, 54) }}…</span>
            <span class="map-score">{{ r.score.toFixed(3) }}</span>
            <span class="learn-bar map-result-bar">
              <span
                :style="{ width: barWidth(r.score), background: docColor(r.chunk.docId) }"
              ></span>
            </span>
            <span v-if="i === 0 && r.score < minScore" class="learn-small map-note">
              Even the best passage is below the minimum score.
            </span>
          </li>
        </ol>
        <p class="learn-small">
          Kept: <strong>{{ kept.length }}</strong> of {{ data.chunks.length }} passages.
          <template v-if="kept.length === 0"
            >The model will be told it found nothing.</template
          >
        </p>
      </div>
    </div>

    <div v-if="shown" class="learn-card map-detail">
      <span class="learn-tag" :style="{ background: docColor(shown.docId) }">{{
        shown.title
      }}</span>
      <p>{{ shown.text }}</p>
      <p class="learn-small">
        Its embedding: <code>[{{ shown.preview.join(", ") }}, …]</code>,
        {{ data.dimensions }}
        numbers in all. Score for this question:
        <strong>{{ q.scores[shown.id]?.toFixed(3) }}</strong>
      </p>
    </div>

    <div class="learn-legend">
      <span v-for="d in data.docs" :key="d.docId">
        <span class="learn-dot" :style="{ background: docColor(d.docId) }"></span
        >{{ d.title }}
      </span>
      <span><span class="map-legend-star">★</span> the question</span>
    </div>
  </div>
</template>

<style scoped>
.map-layout {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.map {
  width: 100%;
  height: auto;
  border-radius: 10px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
}
.map-point {
  cursor: pointer;
  outline: none;
}
.map-point circle {
  stroke: var(--vp-c-bg);
  stroke-width: 2;
  transition:
    opacity 0.3s,
    r 0.2s;
}
.map-point.dim circle {
  opacity: 0.3;
}
.map-point.active circle,
.map-point:focus-visible circle {
  stroke: var(--vp-c-text-1);
  stroke-width: 3;
  opacity: 1;
}
.map-line {
  stroke: var(--learn-question);
  stroke-width: 2;
  stroke-dasharray: 5 4;
  opacity: 0.8;
}
.map-question circle,
.map-question text {
  transition: all 0.5s ease;
}
.map-question-halo {
  fill: var(--learn-question);
  opacity: 0.18;
}
.map-star {
  fill: var(--learn-question);
  font-size: 20px;
}
.map-legend-star {
  color: var(--learn-question);
  margin-right: 4px;
}
.map-results {
  list-style: none;
  padding: 0;
  margin: 12px 0 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.map-results li {
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-areas: "dot text score" "bar bar bar" "note note note";
  gap: 2px 6px;
  align-items: center;
  margin: 0;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--vp-c-bg);
  font-size: 12px;
  transition: opacity 0.3s;
}
.map-results li.dim {
  opacity: 0.45;
}
.map-results .learn-dot {
  grid-area: dot;
}
.map-result-text {
  grid-area: text;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.map-score {
  grid-area: score;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.map-result-bar {
  grid-area: bar;
}
.map-note {
  grid-area: note;
}
.map-detail {
  margin-top: 12px;
}
.map-detail p {
  margin: 6px 0;
}
.map-detail code {
  font-size: 11px;
}
</style>
