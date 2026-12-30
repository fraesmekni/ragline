<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

type NodeId =
  "browser" | "chat" | "documents" | "auth" | "chats" | "ragline" | "model" | "db";

interface ArchNode {
  id: NodeId;
  label: string;
  sub: string;
  files: string;
  layer: 0 | 1 | 2 | 3;
  loginOnly?: boolean;
}

const NODES: ArchNode[] = [
  {
    id: "browser",
    label: "Browser",
    sub: "chat, sidebar, upload",
    files: "components/ChatApp.tsx, Sidebar.tsx",
    layer: 0,
  },
  {
    id: "auth",
    label: "/api/auth",
    sub: "sign-in, sessions",
    files: "app/api/auth/[...all]/route.ts, lib/auth.ts",
    layer: 1,
    loginOnly: true,
  },
  {
    id: "chat",
    label: "/api/chat",
    sub: "answers a question",
    files: "app/api/chat/route.ts",
    layer: 1,
  },
  {
    id: "documents",
    label: "/api/documents",
    sub: "upload, list, delete",
    files: "app/api/documents/route.ts",
    layer: 1,
  },
  {
    id: "chats",
    label: "/api/chats",
    sub: "saved chats",
    files: "app/api/chats/, lib/chats.ts",
    layer: 1,
    loginOnly: true,
  },
  {
    id: "ragline",
    label: "Ragline",
    sub: "one pipeline per user",
    files: "lib/rag.ts (buildRag), lib/server.ts (ragFor)",
    layer: 2,
  },
  {
    id: "model",
    label: "AI model",
    sub: "embeddings + answers",
    files: "OpenAI, Claude, Gemini or Ollama",
    layer: 3,
  },
  {
    id: "db",
    label: "Database",
    sub: "passages, accounts, chats",
    files: "PostgreSQL or MongoDB (or memory)",
    layer: 3,
  },
];

interface Hop {
  from: NodeId;
  to: NodeId;
  text: string;
  login?: boolean;
  noLogin?: boolean;
}

const SCENARIOS: Record<string, { label: string; loginOnly?: boolean; hops: Hop[] }> = {
  ask: {
    label: "Ask a question",
    hops: [
      {
        from: "browser",
        to: "chat",
        text: "Sends the question and the recent messages of this chat.",
      },
      {
        from: "chat",
        to: "chat",
        text: "Checks the session cookie: the user's id becomes their tenantId.",
        login: true,
      },
      {
        from: "chat",
        to: "ragline",
        text: "Gets this user's pipeline and calls rag.query(question, { stream: true, history }).",
      },
      {
        from: "ragline",
        to: "model",
        text: "Rewrites a follow-up into a full question, then embeds it into a vector.",
      },
      {
        from: "ragline",
        to: "db",
        text: "Vector search and keyword search, only in this tenant's passages.",
      },
      {
        from: "ragline",
        to: "model",
        text: "Sends the rules, the best passages and the question. The answer streams back.",
      },
      {
        from: "chat",
        to: "browser",
        text: "Streams the sources first, then the answer word by word.",
      },
      {
        from: "browser",
        to: "browser",
        text: "Saves the chat in the browser (localStorage).",
        noLogin: true,
      },
      {
        from: "browser",
        to: "chats",
        text: "Saves the chat to the database, so it follows the user to any device.",
        login: true,
      },
    ],
  },
  upload: {
    label: "Upload a file",
    hops: [
      {
        from: "browser",
        to: "documents",
        text: "Sends the files as a form (up to 10 files, 20 MB each).",
      },
      {
        from: "documents",
        to: "documents",
        text: "Checks the size first, then who may add documents: the signed-in user, or the admin password without login.",
      },
      {
        from: "documents",
        to: "ragline",
        text: "rag.ingest({ bytes, filename }) for each file.",
      },
      {
        from: "ragline",
        to: "ragline",
        text: "Loads the file into text and cuts it into passages.",
      },
      {
        from: "ragline",
        to: "db",
        text: "Looks up vectors already stored for unchanged passages (the cache).",
      },
      { from: "ragline", to: "model", text: "Embeds only the new passages." },
      {
        from: "ragline",
        to: "db",
        text: "Replaces the old version of the document, under this tenant.",
      },
      {
        from: "documents",
        to: "browser",
        text: "Returns the result. The sidebar shows the new document.",
      },
    ],
  },
  signin: {
    label: "Sign in",
    loginOnly: true,
    hops: [
      {
        from: "browser",
        to: "auth",
        text: "Sends the email and password (never in the address bar).",
      },
      {
        from: "auth",
        to: "db",
        text: "Checks the password hash, and the limits: 3 tries per 10 s per IP, 10 wrong passwords lock the email.",
      },
      {
        from: "auth",
        to: "browser",
        text: "Sets a session cookie the page's scripts can't read (HttpOnly). Every request after this carries it.",
      },
      {
        from: "browser",
        to: "chats",
        text: "Loads this user's chats from the database.",
      },
    ],
  },
};

const login = ref(true);
const scenario = ref<keyof typeof SCENARIOS>("ask");
const step = ref(-1);
const selectedNode = ref<NodeId | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;

const nodes = computed(() => NODES.filter((n) => login.value || !n.loginOnly));
const hops = computed(() =>
  SCENARIOS[scenario.value].hops.filter(
    (h) => (login.value || !h.login) && (!login.value || !h.noLogin),
  ),
);
const hop = computed(() => hops.value[step.value]);
const layers = ["Your user", "Next.js server: API routes", "Ragline", "Services"];

function stop() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
function play() {
  stop();
  step.value = 0;
  timer = setInterval(() => {
    if (step.value >= hops.value.length - 1) return stop();
    step.value++;
  }, 2200);
}
watch([login, scenario], () => {
  stop();
  step.value = -1;
  if (!login.value && SCENARIOS[scenario.value].loginOnly) scenario.value = "ask";
});
onBeforeUnmount(stop);

const isFrom = (id: NodeId) => hop.value?.from === id;
const isTo = (id: NodeId) => hop.value?.to === id;
const info = computed(() => NODES.find((n) => n.id === selectedNode.value));
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">Inside an app made with create-ragline-app</p>
    <p class="learn-demo-hint">
      Pick what the user does and press play to follow the request. Click a box to see
      which file does that job.
    </p>

    <div class="learn-row arch-controls">
      <div class="learn-picker" role="group" aria-label="Scenario">
        <template v-for="(s, key) in SCENARIOS" :key="key">
          <button
            v-if="login || !s.loginOnly"
            type="button"
            class="learn-chip"
            :aria-pressed="scenario === key"
            @click="scenario = key"
          >
            {{ s.label }}
          </button>
        </template>
      </div>
      <label class="arch-login"
        ><input v-model="login" type="checkbox" /> With login (--auth)</label
      >
    </div>

    <div class="arch">
      <div v-for="(name, li) in layers" :key="name" class="arch-layer">
        <span class="arch-layer-name">{{ name }}</span>
        <div class="arch-nodes">
          <button
            v-for="n in nodes.filter((n) => n.layer === li)"
            :key="n.id"
            type="button"
            class="arch-node"
            :class="{
              from: isFrom(n.id),
              to: isTo(n.id) && !isFrom(n.id),
              picked: selectedNode === n.id,
            }"
            @click="selectedNode = selectedNode === n.id ? null : n.id"
          >
            <strong>{{ n.label }}</strong>
            <span>{{ n.sub }}</span>
          </button>
        </div>
      </div>
    </div>

    <div v-if="info" class="learn-card arch-info">
      <strong>{{ info.label }}</strong>: <code>{{ info.files }}</code>
    </div>

    <div class="learn-row arch-steps-controls">
      <button type="button" class="learn-button primary" @click="play">▶ Play</button>
      <button
        type="button"
        class="learn-button"
        :disabled="step <= 0"
        @click="
          stop();
          step--;
        "
      >
        ← Back
      </button>
      <button
        type="button"
        class="learn-button"
        :disabled="step >= hops.length - 1"
        @click="
          stop();
          step++;
        "
      >
        Next →
      </button>
    </div>
    <ol class="arch-steps" aria-live="polite">
      <li
        v-for="(h, i) in hops"
        :key="i"
        :class="{ now: i === step, past: i < step }"
        @click="
          stop();
          step = i;
        "
      >
        <span class="arch-route">
          {{ NODES.find((n) => n.id === h.from)?.label }}
          <template v-if="h.to !== h.from">
            → {{ NODES.find((n) => n.id === h.to)?.label }}</template
          >
        </span>
        {{ h.text }}
      </li>
    </ol>
  </div>
</template>

<style scoped>
.arch-controls {
  justify-content: space-between;
}
.arch-controls .learn-picker {
  margin-bottom: 0;
}
.arch-login {
  font-size: 13px;
}
.arch-login input {
  accent-color: var(--vp-c-brand-1);
  margin-right: 4px;
}
.arch {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 16px 0 12px;
}
.arch-layer {
  display: grid;
  grid-template-columns: 130px 1fr;
  gap: 10px;
  align-items: center;
  padding: 8px;
  border-radius: 10px;
  background: var(--learn-muted-bg);
}
.arch-layer-name {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--vp-c-text-2);
}
.arch-nodes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.arch-node {
  flex: 1 1 120px;
  display: flex;
  flex-direction: column;
  padding: 8px 10px;
  border: 2px solid var(--vp-c-divider);
  border-radius: 9px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.3s,
    background 0.3s,
    box-shadow 0.3s;
}
.arch-node strong {
  font-size: 13px;
}
.arch-node span {
  font-size: 11px;
  color: var(--vp-c-text-2);
}
.arch-node.from {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.arch-node.to {
  border-color: var(--learn-question);
  box-shadow: 0 0 0 4px rgba(219, 39, 119, 0.15);
}
.arch-node.picked {
  outline: 2px dashed var(--vp-c-text-3);
  outline-offset: 2px;
}
.arch-node:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.arch-info {
  margin-bottom: 12px;
}
.arch-info code {
  font-size: 12px;
}
.arch-steps-controls {
  gap: 8px;
}
.arch-steps {
  margin: 12px 0 0;
  padding-left: 22px;
  font-size: 13px;
}
.arch-steps li {
  margin: 6px 0;
  padding: 6px 8px;
  border-radius: 8px;
  color: var(--vp-c-text-2);
  cursor: pointer;
  transition: background 0.3s;
}
.arch-steps li.past {
  color: var(--vp-c-text-1);
}
.arch-steps li.now {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-text-1);
}
.arch-route {
  display: block;
  font-size: 11px;
  font-weight: 600;
  color: var(--vp-c-brand-1);
}
@media (max-width: 640px) {
  .arch-layer {
    grid-template-columns: 1fr;
  }
}
</style>
