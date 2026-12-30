<script setup lang="ts">
import { data } from "./data";

defineProps<{ modelValue: number; only?: number[] }>();
defineEmits<{ "update:modelValue": [value: number] }>();
</script>

<template>
  <div class="learn-picker" role="group" aria-label="Pick a question">
    <span class="learn-picker-label">Ask:</span>
    <template v-for="(q, i) in data.questions" :key="q.question">
      <button
        v-if="!only || only.includes(i)"
        type="button"
        class="learn-chip"
        :aria-pressed="modelValue === i"
        @click="$emit('update:modelValue', i)"
      >
        {{ q.question }}
      </button>
    </template>
  </div>
</template>
