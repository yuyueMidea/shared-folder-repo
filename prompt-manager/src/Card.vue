<script setup>
import Badge from "./Badge.vue";
import {
  Star,
  Ellipsis,
  Copy,
  Clock3,
  RotateCcw,
  Trash2,
} from "lucide-vue-next";
defineProps({ d: Object, time: String });
defineEmits(["edit", "copy", "menu", "toggle", "restore", "remove"]);
</script>
<template>
  <div class="card" @click="!d.trash && $emit('edit')">
    <div class="flex items-center gap-1">
      <Badge :n="d.icon" />
      <div class="grow"></div>
      <button
        class="icon"
        :title="d.fav ? '取消收藏' : '收藏'"
        @click.stop="$emit('toggle')"
      >
        <Star :class="d.fav ? 'fill-amber-400 text-amber-400' : ''" />
      </button>
      <button class="icon" title="更多操作" @click.stop="$emit('menu', $event)">
        <Ellipsis />
      </button>
    </div>
    <div class="summary">
      <button
        class="block truncate font-semibold text-[17px] max-w-full"
        :disabled="d.trash"
      >
        {{ d.title || "无标题提示词" }}
      </button>
      <p class="line-clamp-2">
        {{
          d.body
            .trim()
            .split(/\n\s*\n/, 1)[0]
            .replace(/^#+\s*/, "") || "暂无内容"
        }}
      </p>
    </div>
    <div class="flex gap-1.5 overflow-hidden h-6 shrink-0">
      <span class="chip" v-for="t in d.tags.slice(0, 3)" :key="t">{{ t }}</span
      ><span v-if="d.tags.length > 3">+{{ d.tags.length - 3 }}</span>
    </div>
    <footer class="flex items-center justify-between">
      <span class="flex gap-1.5 items-center text-xs text-slate-400"
        ><Clock3 :size="14" />{{ time }}</span
      >
      <template v-if="d.trash"
        ><button @click.stop="$emit('restore')"><RotateCcw />还原</button
        ><button class="danger" @click.stop="$emit('remove')">
          <Trash2 />删除
        </button></template
      >
      <button v-else class="copy" @click.stop="$emit('copy')">
        <Copy :size="15" />复制
      </button>
    </footer>
  </div>
</template>
