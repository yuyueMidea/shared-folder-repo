<script setup>
import {
  CodeXml,
  Feather,
  ClipboardList,
  Languages,
  MessagesSquare,
  Image,
  Braces,
  BookOpen,
  Send,
  Mail,
  Database,
  GraduationCap,
} from "lucide-vue-next";
defineProps({ n: Number });
const icons = [
  CodeXml,
  Feather,
  ClipboardList,
  Languages,
  MessagesSquare,
  Image,
  Braces,
  BookOpen,
  Send,
  Mail,
  Database,
  GraduationCap,
];
const colors = [
  "#346bf1",
  "#8951df",
  "#e78429",
  "#109985",
  "#4773de",
  "#df579a",
  "#089c83",
  "#8055dc",
  "#ec7950",
  "#3865d5",
  "#377acf",
  "#a44fc7",
];
</script>
<template>
  <span class="badge" :style="{ color: colors[n] }"
    ><component :is="icons[n]" :size="22"
  /></span>
</template>
