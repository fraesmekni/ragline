<script setup lang="ts">
import { computed, ref } from "vue";

const ROWS = [
  {
    tenant: "alice",
    doc: "biology-notes.pdf",
    text: "Mitochondria make most of the cell's energy...",
  },
  {
    tenant: "alice",
    doc: "grandma-recipes.md",
    text: "Apple pie: 6 apples, 200 g flour, 1 hour at 180 °C...",
  },
  {
    tenant: "bob",
    doc: "thesis-draft.docx",
    text: "Chapter 2 compares three survey methods...",
  },
  {
    tenant: "bob",
    doc: "lab-report.pdf",
    text: "The sample was heated to 80 °C for 10 minutes...",
  },
  {
    tenant: "carol",
    doc: "contract.pdf",
    text: "The rent is due on the 1st of each month...",
  },
];

const user = ref<"alice" | "bob" | "carol">("bob");
const asked = ref(false);
const visible = computed(() => ROWS.filter((r) => r.tenant === user.value));
</script>

<template>
  <div class="learn-demo">
    <p class="learn-demo-title">One database, many users (an illustration)</p>
    <p class="learn-demo-hint">
      All passages live in one table, each tagged with its owner. Every search adds the
      owner as a condition, so a user only ever searches their own passages.
    </p>
    <div class="learn-picker" role="group" aria-label="Signed-in user">
      <span class="learn-picker-label">Signed in as:</span>
      <button
        v-for="u in ['alice', 'bob', 'carol'] as const"
        :key="u"
        type="button"
        class="learn-chip"
        :aria-pressed="user === u"
        @click="
          user = u;
          asked = false;
        "
      >
        {{ u[0].toUpperCase() + u.slice(1) }}
      </button>
    </div>

    <div class="tenant-table" role="table" aria-label="Passages table">
      <div class="tenant-row head" role="row">
        <span role="columnheader">tenant_id</span>
        <span role="columnheader">document</span>
        <span role="columnheader">text</span>
      </div>
      <div
        v-for="r in ROWS"
        :key="r.doc"
        class="tenant-row"
        role="row"
        :class="{ mine: r.tenant === user, hidden: r.tenant !== user }"
      >
        <span role="cell"
          ><code>{{ r.tenant }}</code></span
        >
        <span role="cell">{{ r.doc }}</span>
        <span role="cell">{{ r.tenant === user ? r.text : "🔒 not searched" }}</span>
      </div>
    </div>

    <pre class="tenant-sql">
… WHERE tenant_id = '{{ user }}' ORDER BY distance LIMIT 4</pre>

    <div class="learn-row">
      <button
        v-if="user === 'bob'"
        type="button"
        class="learn-button primary"
        @click="asked = true"
      >
        Bob asks: "What's in grandma's apple pie?"
      </button>
    </div>
    <div
      v-if="asked && user === 'bob'"
      class="learn-card tenant-answer"
      aria-live="polite"
    >
      <span class="learn-card-label">Answer</span>
      I don't know.
      <p class="learn-small">
        Alice's recipe is in the same table, but the search only looked at Bob's
        {{ visible.length }} passages, so it was never found. Bob can't name another
        tenant either: the tenant comes from his session on the server, never from his
        request.
      </p>
    </div>
  </div>
</template>

<style scoped>
.tenant-table {
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  overflow: hidden;
  background: var(--vp-c-bg);
  font-size: 13px;
}
.tenant-row {
  display: grid;
  grid-template-columns: 90px 160px 1fr;
  gap: 10px;
  padding: 8px 12px;
  border-top: 1px solid var(--vp-c-divider);
  transition:
    opacity 0.3s,
    background 0.3s;
}
.tenant-row.head {
  border-top: none;
  font-weight: 600;
  font-size: 12px;
  color: var(--vp-c-text-2);
}
.tenant-row.mine {
  background: var(--vp-c-brand-soft);
}
.tenant-row.hidden {
  opacity: 0.45;
}
.tenant-sql {
  margin: 10px 0;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  white-space: pre-wrap;
}
.tenant-answer {
  margin-top: 10px;
}
@media (max-width: 640px) {
  .tenant-row {
    grid-template-columns: 70px 1fr;
  }
  .tenant-row span:last-child {
    grid-column: 1 / -1;
  }
}
</style>
