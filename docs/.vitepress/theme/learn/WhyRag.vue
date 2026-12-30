<script setup lang="ts">
import { computed, ref } from "vue";
import QuestionPicker from "./QuestionPicker.vue";
import { chunkById, data, docColor, splitCitations } from "./data";

const index = ref(0);
const q = computed(() => data.questions[index.value]);
const sources = computed(() => q.value.answerSources.map((id) => chunkById.get(id)!));
const open = ref<number | null>(null);

/** Long model answers are cut, so both cards stay readable. */
function short(text: string, max = 420): string {
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, "") + " …" : text;
}
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">
      Same model, same question: without and with your documents
    </p>
    <p class="learn-demo-hint">
      These are real answers from the same small model (llama3.2). Pick a question and
      compare.
    </p>
    <QuestionPicker v-model="index" @update:model-value="open = null" />
    <div class="learn-grid-2">
      <div class="learn-card">
        <span class="learn-card-label">The model alone</span>
        <p>{{ short(q.noRagAnswer) }}</p>
        <p class="learn-small">
          It only knows what it learned in training. It has never seen this shop's
          documents.
        </p>
      </div>
      <div class="learn-card why-rag-card">
        <span class="learn-card-label">With RAG</span>
        <p>
          <template v-for="(part, i) in splitCitations(q.answer)" :key="i">
            <button
              v-if="part.cite && sources[part.cite - 1]"
              type="button"
              class="learn-cite"
              :aria-label="`Show source ${part.cite}`"
              @click="open = open === part.cite ? null : part.cite!"
            >
              {{ part.cite }}
            </button>
            <template v-else>{{ part.text }}</template>
          </template>
        </p>
        <div v-if="open && sources[open - 1]" class="why-rag-source">
          <span
            class="learn-tag"
            :style="{ background: docColor(sources[open - 1].docId) }"
          >
            {{ sources[open - 1].title }}
          </span>
          {{ sources[open - 1].text }}
        </div>
        <p v-if="sources.length" class="learn-small">
          Written from {{ sources.length }} passages of the shop's documents. Click a
          number to read the passage.
        </p>
        <p v-else class="learn-small">
          No passage was close enough to the question, so the model was told to say it
          doesn't know, instead of answering from memory.
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.why-rag-source {
  margin: 8px 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--learn-muted-bg);
  font-size: 13px;
}
.why-rag-source .learn-tag {
  margin-right: 6px;
}
</style>
