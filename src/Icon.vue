<script setup lang="ts">
// A lucide icon (`import { X } from "lucide"`), rendered by Vue instead of lucide's DOM-replacing createIcons.
import type { IconNode } from "lucide";
defineProps<{ icon: IconNode }>();
</script>

<template>
  <svg
    class="lucide"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <component :is="tag" v-for="([tag, attrs], i) in icon" :key="i" v-bind="attrs" />
  </svg>
</template>
