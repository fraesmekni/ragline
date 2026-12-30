<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
// Ragline's real prompt builder, running in your browser.
import { buildMessages } from "../../../../src/prompt";
import QuestionPicker from "./QuestionPicker.vue";
import { chunkById, data, docColor, splitCitations } from "./data";

const index = ref(data.questions.findIndex((q) => q.question.includes("shipping")));
const q = computed(() => data.questions[index.value]);
const sources = computed(() =>
  q.value.answerSources.map((id) => {
    const c = chunkById.get(id)!;
    return {
      id: c.id,
      docId: c.docId,
      text: c.text,
      tenantId: "demo",
      score: q.value.scores[id],
    };
  }),
);
const messages = computed(() => buildMessages(q.value.question, sources.value));

const typed = ref("");
const sending = ref(false);
const highlighted = ref<number | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;

function stop() {
  if (timer) clearInterval(timer);
  timer = undefined;
  sending.value = false;
}

function send() {
  stop();
  typed.value = "";
  sending.value = true;
  const full = q.value.answer;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    typed.value = full;
    sending.value = false;
    return;
  }
  // Word by word, like a streamed answer.
  const words = full.split(/(\s+)/);
  let i = 0;
  timer = setInterval(() => {
    typed.value += words[i++] ?? "";
    if (i >= words.length) stop();
  }, 45);
}

watch(index, () => {
  stop();
  typed.value = "";
  highlighted.value = null;
});
onBeforeUnmount(stop);

/** Colors the <source> blocks of the user message. */
function parts(content: string): { text: string; source?: number }[] {
  const out: { text: string; source?: number }[] = [];
  let last = 0;
  for (const m of content.matchAll(/<source id="(\d+)"[\s\S]*?<\/source>/g)) {
    if (m.index! > last) out.push({ text: content.slice(last, m.index) });
    out.push({ text: m[0], source: Number(m[1]) });
    last = m.index! + m[0].length;
  }
  out.push({ text: content.slice(last) });
  return out;
}
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">What the model actually receives</p>
    <p class="learn-demo-hint">
      Ragline's real prompt builder puts the passages found by the search into the
      message, numbered, next to the question. Then the model writes the answer.
    </p>
    <QuestionPicker v-model="index" />

    <div class="prompt-msg">
      <span class="learn-card-label"
        >System message: the rules, the same for every question</span
      >
      <pre>{{ messages[0].content }}</pre>
    </div>
    <div class="prompt-msg">
      <span class="learn-card-label">User message: the passages, then the question</span>
      <pre><template v-for="(p, i) in parts(messages[messages.length - 1].content)" :key="i"><span
            v-if="p.source"
            class="prompt-source"
            :class="{ lit: highlighted === p.source }"
            :style="{ '--c': docColor(sources[p.source - 1]?.docId ?? '') }"
          >{{ p.text }}</span><template v-else>{{ p.text }}</template></template></pre>
    </div>

    <div class="learn-row">
      <button
        type="button"
        class="learn-button primary"
        :disabled="sending"
        @click="send"
      >
        {{ typed ? "Send again" : "Send to the model ▸" }}
      </button>
      <span class="learn-small"
        >The answer is streamed word by word, as in a chat app.</span
      >
    </div>

    <div v-if="typed" class="learn-card prompt-answer" aria-live="polite">
      <span class="learn-card-label">Assistant</span>
      <p>
        <template v-for="(part, i) in splitCitations(typed)" :key="i">
          <button
            v-if="part.cite"
            type="button"
            class="learn-cite"
            :aria-label="`Highlight source ${part.cite}`"
            @mouseenter="highlighted = part.cite!"
            @mouseleave="highlighted = null"
            @focus="highlighted = part.cite!"
            @blur="highlighted = null"
            @click="highlighted = part.cite!"
          >
            {{ part.cite }}
          </button>
          <template v-else>{{ part.text }}</template>
        </template>
        <span v-if="sending" class="prompt-caret">▍</span>
      </p>
      <p v-if="!sending && sources.length" class="learn-small">
        Point at a number to light up the passage it comes from.
      </p>
      <p v-if="!sending && !sources.length" class="learn-small">
        The context said "(no documents found)", and the rules say: if the documents don't
        contain the answer, say you don't know.
      </p>
    </div>
  </div>
</template>

<style scoped>
.prompt-msg {
  margin-bottom: 12px;
}
.prompt-msg pre {
  margin: 0;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
.prompt-source {
  display: inline;
  border-left: 3px solid var(--c);
  padding-left: 6px;
  background: rgba(127, 127, 127, 0.06);
  transition: background 0.2s;
}
.prompt-source.lit {
  background: rgba(219, 39, 119, 0.18);
}
.prompt-answer {
  margin-top: 12px;
}
.prompt-caret {
  animation: blink 1s steps(1) infinite;
  color: var(--vp-c-brand-1);
}
@keyframes blink {
  50% {
    opacity: 0;
  }
}
</style>
