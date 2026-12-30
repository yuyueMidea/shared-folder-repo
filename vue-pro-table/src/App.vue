<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import ClientDemo from './demo/ClientDemo.vue'
import ServerDemo from './demo/ServerDemo.vue'
import PerfDemo from './demo/PerfDemo.vue'
import BigDataDemo from './demo/BigDataDemo.vue'
import AdvancedDemo from './demo/AdvancedDemo.vue'
import TreeDemo from './demo/TreeDemo.vue'
import PersistDemo from './demo/PersistDemo.vue'
import './demo/demo.css'

const tab = ref<'client' | 'server' | 'advanced' | 'tree' | 'persist' | 'big' | 'perf'>('client')
const dark = ref(false)
watchEffect(() => {
  document.documentElement.dataset.theme = dark.value ? 'dark' : 'light'
})
</script>

<template>
  <div class="app">
    <header class="app__bar">
      <h1>ProTable</h1>
      <nav class="app__tabs" aria-label="示例">
        <button :class="{ on: tab === 'client' }" @click="tab = 'client'">客户端 · 10 万行</button>
        <button :class="{ on: tab === 'server' }" @click="tab = 'server'">服务端分页 / 排序</button>
        <button :class="{ on: tab === 'advanced' }" @click="tab = 'advanced'">多级表头 · 合计 · 分组 · 合并</button>
        <button :class="{ on: tab === 'tree' }" @click="tab = 'tree'">树形表格</button>
        <button :class="{ on: tab === 'persist' }" @click="tab = 'persist'">持久化 · 视图</button>
        <button :class="{ on: tab === 'big' }" @click="tab = 'big'">超大数据</button>
        <button :class="{ on: tab === 'perf' }" @click="tab = 'perf'">性能测试</button>
      </nav>
      <span class="grow" />
      <button class="theme" @click="dark = !dark">{{ dark ? '浅色' : '深色' }}</button>
    </header>

    <ClientDemo v-if="tab === 'client'" />
    <ServerDemo v-else-if="tab === 'server'" />
    <AdvancedDemo v-else-if="tab === 'advanced'" />
    <TreeDemo v-else-if="tab === 'tree'" />
    <PersistDemo v-else-if="tab === 'persist'" />
    <BigDataDemo v-else-if="tab === 'big'" />
    <PerfDemo v-else />
  </div>
</template>
