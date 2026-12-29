<script setup>
import MarkdownIt from "markdown-it";
import { computed } from "vue";
const props = defineProps({ body: String });
const md = new MarkdownIt({ html: false, breaks: true }).disable("image");
md.renderer.rules.link_open = () => '<span class="text-blue-600 underline">';
md.renderer.rules.link_close = () => "</span>";
const html = computed(() => md.render(props.body));
</script>
<template><article class="prose" v-html="html"></article></template>
