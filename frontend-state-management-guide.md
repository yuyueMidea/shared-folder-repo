# 前端状态管理系统指南：Vue、React 与主流状态管理方案

> 适用范围：Vue 3、React 及其常见状态管理生态。  
> 内容涵盖：状态分类、组件通信、Pinia、Vuex、Context、useReducer、Redux Toolkit、Zustand、Jotai、MobX、Valtio、XState、TanStack Query、RTK Query，以及项目架构与底层原理。

---

## 目录

- [一、状态管理到底解决什么问题](#一状态管理到底解决什么问题)
  - [1. State 是什么](#1-state-是什么)
  - [2. 为什么需要状态管理](#2-为什么需要状态管理)
  - [3. 数据驱动视图](#3-数据驱动视图)
- [二、先把前端状态分清楚](#二先把前端状态分清楚)
  - [1. Local State](#1-local-state组件局部状态)
  - [2. Shared State](#2-shared-state组件共享状态)
  - [3. Server State](#3-server-state服务端状态)
  - [4. URL State](#4-url-state路由状态)
  - [5. Persistent State](#5-persistent-state持久化状态)
  - [6. Derived State](#6-derived-state派生状态)
  - [7. 状态应该放在哪里](#7-状态应该放在哪里)
- [三、Vue 生态的状态管理](#三vue-生态的状态管理)
  - [1. Vue 响应式系统](#1-vue-响应式系统)
  - [2. Props / Emits](#2-props--emits)
  - [3. Provide / Inject](#3-provide--inject)
  - [4. Composables](#4-composables组合式函数)
  - [5. Vuex](#5-vuex经典集中式状态管理)
  - [6. Pinia](#6-piniavue-3-主流状态管理方案)
- [四、React 生态的状态管理](#四react-生态的状态管理)
  - [1. useState](#1-usestate)
  - [2. useReducer](#2-usereducer)
  - [3. Context](#3-context)
  - [4. Context + useReducer](#4-context--usereducer)
  - [5. Redux 与 Redux Toolkit](#5-redux-与-redux-toolkit)
  - [6. Zustand](#6-zustand)
- [五、其他状态管理方案](#五其他状态管理方案)
  - [1. Jotai](#1-jotai原子化状态)
  - [2. MobX](#2-mobx响应式状态)
  - [3. Valtio](#3-valtio基于-proxy-的状态管理)
  - [4. XState](#4-xstate有限状态机与-actor-模型)
  - [5. Recoil](#5-recoil)
  - [6. RxJS 等相关技术](#6-rxjs-等相关技术)
- [六、服务端状态管理](#六服务端状态管理)
  - [1. 为什么 API 数据需要单独管理](#1-为什么-api-数据需要单独管理)
  - [2. TanStack Query](#2-tanstack-query)
  - [3. RTK Query、SWR、Apollo Client](#3-rtk-queryswrapollo-client)
  - [4. 客户端状态与服务端状态如何分工](#4-客户端状态与服务端状态如何分工)
- [七、主流方案横向对比](#七主流方案横向对比)
- [八、真实项目中的状态管理架构](#八真实项目中的状态管理架构)
- [九、常见设计错误与注意事项](#九常见设计错误与注意事项)
- [十、底层原理：真正值得掌握的知识](#十底层原理真正值得掌握的知识)
- [十一、技术选型建议](#十一技术选型建议)
- [十二、学习路线](#十二学习路线)
- [十三、术语速查表](#十三术语速查表)
- [十四、官方文档与参考资料](#十四官方文档与参考资料)

---

# 一、状态管理到底解决什么问题

## 1. State 是什么

State（状态）就是应用运行过程中，需要被记录、读取或改变的数据。数据变化后，通常会影响页面显示、业务逻辑或用户交互。

常见状态包括：

- 当前登录用户、用户角色和权限。
- 当前选中的菜单、标签页、主题。
- 表格数据、搜索条件、分页参数。
- 弹窗是否打开、下拉框是否展开。
- 表单输入值、表单验证结果。
- 购物车商品和数量。
- API 请求的 loading、error、data。

状态不一定都应该放进全局 Store。状态管理首先要解决的是数据归属、共享范围、更新规则和生命周期，而不是把所有数据集中到一个对象里。

## 2. 为什么需要状态管理

假设一个管理系统有这样的组件树：

```text
App
├── Header
│   ├── UserInfo
│   └── Notification
├── Sidebar
│   ├── MenuList
│   └── MenuItem
└── Main
    ├── EmployeeList
    ├── EmployeeDetail
    └── EmployeeDialog
```

用户退出登录时，可能需要同时完成：

- Header 清空用户信息；
- Sidebar 清空权限菜单；
- Main 清理业务数据；
- EmployeeDialog 关闭；
- Router 跳转到登录页。

如果各组件各自保存一份用户状态，可能出现数据不一致；如果依赖层层传递 Props，中间组件会承担大量无关的数据传递；如果组件互相直接调用方法，又容易形成紧耦合。

状态管理方案的价值在于建立清楚的数据共享和更新机制，让组件之间不必彼此直接依赖。

## 3. 数据驱动视图

现代前端框架普遍遵循数据驱动视图的基本思路：

```mermaid
flowchart TD
    A[State 状态数据] --> B[View 根据状态渲染页面]
    B --> C[用户操作：点击、输入、提交]
    C --> D[Action / 更新逻辑]
    D --> A
```

- **State**：应用当前保存的数据。
- **View**：根据状态生成的用户界面。
- **Action**：用户操作或业务事件。
- **Update**：根据操作更新状态，再驱动视图变化。

Vue 和 React 都遵循数据驱动视图，但响应式追踪、组件更新和外部 Store 订阅机制有所不同。

---

# 二、先把前端状态分清楚

实际项目中，很多复杂度来自把不同生命周期、不同来源的数据混在一起。建议至少区分以下六类。

## 1. Local State（组件局部状态）

只属于一个组件，其他组件通常不需要知道。例如：

- 某个弹窗的开关；
- 下拉菜单是否展开；
- 当前组件的临时输入值；
- 鼠标悬停状态；
- 一个小组件内部的计数器。

Vue 示例：

```javascript
import { ref } from 'vue'

const visible = ref(false)
const count = ref(0)

function openDialog() {
  visible.value = true
}
```

React 示例：

```jsx
import { useState } from 'react'

function Counter() {
  const [count, setCount] = useState(0)

  return (
    <button onClick={() => setCount(count + 1)}>
      {count}
    </button>
  )
}
```

通常没有必要为了一个组件内部的开关专门创建全局 Store。

## 2. Shared State（组件共享状态）

多个组件需要访问或修改同一份数据，例如：

- 登录用户信息；
- 权限、角色；
- 购物车；
- 全局主题；
- 当前业务流程步骤；
- 多个组件共享的筛选条件。

常见方案：

- Vue：Props / Emits、Provide / Inject、Composables、Pinia。
- React：Props、Context、useReducer、Zustand、Redux、Jotai。

## 3. Server State（服务端状态）

数据的权威来源在后端，前端只是获取、展示和临时缓存。例如：员工列表、考勤记录、审批数据、订单明细。

这类数据通常具有以下特征：

- 通过异步网络请求获取；
- 可能被其他用户或系统修改；
- 需要缓存和过期管理；
- 需要处理 loading、error、重试；
- 需要请求去重和重新验证；
- 修改数据后需要重新同步或更新缓存。

因此，服务端数据通常适合由 TanStack Query、RTK Query、SWR 或 Apollo Client 等工具管理，而不是简单地把请求逻辑全塞进普通 Store。

## 4. URL State（路由状态）

适合放进 URL 的状态，例如：

```text
/employees?page=2&department=engineering&keyword=Tom
```

可以包括：

- 页码；
- 排序方式；
- 搜索关键词；
- 筛选条件；
- 当前选中的资源 ID。

放进 URL 的好处：

- 刷新页面仍可恢复；
- 可以复制链接给其他人；
- 浏览器前进、后退可以恢复筛选状态；
- 可以收藏当前查询结果。

不是所有筛选项都必须写进 URL，但只要某状态需要被分享、收藏或通过浏览器历史恢复，就值得考虑 URL。

## 5. Persistent State（持久化状态）

需要跨刷新或会话保存的数据，例如：

- 主题偏好；
- 用户界面布局；
- 某些草稿；
- 购物车；
- 用户自定义设置。

常见介质：

| 存储介质 | 特点 | 常见用途 |
|---|---|---|
| `localStorage` | 浏览器本地持久保存 | 主题、偏好设置 |
| `sessionStorage` | 当前标签页会话 | 临时页面状态 |
| IndexedDB | 适合较大量结构化数据 | 离线数据、缓存 |
| Cookie | 可由服务端读取，可设置安全属性 | 会话标识、认证相关场景 |
| 后端数据库 | 多设备、多用户共享 | 正式业务数据 |

状态管理库不等于持久化机制。Pinia、Redux、Zustand 本身不会自动替你决定哪些数据该保存、保存多久、何时清除。

**安全提醒：** 不要不加区分地把整个 Store 写进 `localStorage`。访问令牌、敏感信息和用户私有数据需要根据认证架构评估存储位置与 XSS 风险。HttpOnly Cookie 等方案也有自身的 CSRF、防护和部署要求。

## 6. Derived State（派生状态）

派生状态是由已有状态计算出来的结果，不一定需要单独保存。

```javascript
const cartItems = [
  { price: 100, quantity: 2 },
  { price: 200, quantity: 1 }
]

const totalPrice = cartItems.reduce(
  (sum, item) => sum + item.price * item.quantity,
  0
)
```

如果同时保存 `cartItems` 和 `totalPrice`，就必须保证每次商品变化都同步更新总价，否则容易产生不一致。

常见方式：

- Vue：`computed()`；
- React：直接计算，必要时使用 `useMemo()`；
- Redux：Selector，复杂计算可配合记忆化；
- Zustand：Selector 或独立派生逻辑；
- Jotai：派生 Atom。

## 7. 状态应该放在哪里

| 状态类型 | 常见存放位置 |
|---|---|
| Local State | 组件内部 `ref` / `useState` |
| Shared State | Pinia / Zustand / Redux / Context 等 |
| Server State | TanStack Query / RTK Query / SWR 等 |
| URL State | Router / URL Search Params |
| Persistent State | Store + Storage，或后端数据库 |
| Derived State | `computed` / Selector / 直接计算 |

> 核心原则：先判断数据的来源、共享范围和生命周期，再决定放在哪里。不要因为“多个组件都用到”就一律塞进全局 Store。

---

# 三、Vue 生态的状态管理

Vue 的响应式系统本身就提供了状态追踪能力。Vue 项目可以从原生 API 开始，随着共享范围和业务复杂度增加，再引入 Composables、Provide / Inject、Pinia 等机制。

```mermaid
flowchart TD
    A[组件本地状态：ref / reactive] --> B[父子通信：Props / Emits]
    B --> C[组件树共享：Provide / Inject]
    C --> D[复用逻辑：Composables]
    D --> E[集中式共享状态：Pinia]
    F[旧项目：Vuex] -.维护和渐进迁移.-> E
```

这些机制并非严格的替代关系，实际项目中可以并存。

## 1. Vue 响应式系统

三个常用 API：

| API | 作用 | 常见场景 |
|---|---|---|
| `ref()` | 创建响应式引用 | 基本类型、对象、可替换的引用 |
| `reactive()` | 创建响应式对象 | 多字段对象 |
| `computed()` | 创建派生状态 | 总数、筛选结果、格式化结果 |

```javascript
import { ref, reactive, computed } from 'vue'

const count = ref(0)

const user = reactive({
  name: 'Tom',
  age: 25
})

const doubleCount = computed(() => count.value * 2)

function increment() {
  count.value++
}
```

在 JavaScript 中读取 `ref` 通常需要 `.value`；在 Vue 模板中会自动解包。

## 2. Props / Emits

Vue 最基础的父子组件通信方式：

- Props：父组件向子组件传递数据；
- Emits：子组件向父组件发出事件，通知父组件更新。

```text
Parent
  ├── 通过 Props 向下传数据
  └── 通过事件接收子组件通知
```

父组件：

```vue
<script setup>
import { ref } from 'vue'
import Child from './Child.vue'

const count = ref(0)

function updateCount(value) {
  count.value = value
}
</script>

<template>
  <Child :count="count" @update-count="updateCount" />
</template>
```

子组件：

```vue
<script setup>
defineProps({
  count: Number
})

const emit = defineEmits(['update-count'])
</script>

<template>
  <div>{{ count }}</div>
  <button @click="emit('update-count', count + 1)">增加</button>
</template>
```

优点是数据流明确、易于理解；缺点是组件层级很深时，容易出现 Props Drilling（属性逐层传递）。适合父子组件和局部业务组件通信。

## 3. Provide / Inject

Provide / Inject 是 Vue 的依赖注入机制。祖先组件提供数据，任意后代组件可以注入，不必经过中间组件逐层传递。

```vue
<!-- App.vue -->
<script setup>
import { provide, ref, readonly } from 'vue'

const userInfo = ref({
  name: 'Tom',
  role: 'admin'
})

function updateUser(name) {
  userInfo.value.name = name
}

provide('userContext', {
  userInfo: readonly(userInfo),
  updateUser
})
</script>
```

后代组件：

```vue
<script setup>
import { inject } from 'vue'

const userContext = inject('userContext')
</script>

<template>
  <div>{{ userContext.userInfo.name }}</div>
</template>
```

特点：

- 不需要层层传 Props；
- 可以提供响应式数据；
- 适合组件树范围内的依赖共享；
- 不自带完整的全局 Store 规范、DevTools 工作流或持久化方案。

建议使用 Symbol 或集中定义的 Injection Key，避免字符串 Key 冲突。共享可变状态时，可以只提供只读数据和明确的修改方法。

## 4. Composables（组合式函数）

Composable 是用于复用组合式逻辑的函数，通常以 `use` 开头。它可以封装响应式状态、计算属性和方法。

```javascript
// composables/useCounter.js
import { ref, computed } from 'vue'

export function useCounter() {
  const count = ref(0)

  const doubleCount = computed(() => count.value * 2)

  function increment() {
    count.value++
  }

  return { count, doubleCount, increment }
}
```

组件使用：

```vue
<script setup>
import { useCounter } from '@/composables/useCounter'

const { count, doubleCount, increment } = useCounter()
</script>

<template>
  <div>{{ count }}</div>
  <div>{{ doubleCount }}</div>
  <button @click="increment">增加</button>
</template>
```

### Composable 是否一定共享状态？

不是。关键在于响应式状态在哪里创建。

**每次调用都创建独立状态：**

```javascript
import { ref } from 'vue'

export function useCounter() {
  const count = ref(0)
  return { count }
}
```

A、B 组件分别调用 `useCounter()`，会得到各自的 `count`。

**模块级共享状态：**

```javascript
import { ref } from 'vue'

const count = ref(0)

export function useCounter() {
  function increment() {
    count.value++
  }

  return { count, increment }
}
```

同一个模块实例中的调用者会共享这份 `count`。

**注意 SSR：** 模块级可变状态在服务端渲染中可能被多个请求共享，造成不同用户数据串扰。SSR 应根据请求创建隔离的应用和状态实例。

## 5. Vuex：经典集中式状态管理

Vuex 是 Vue 生态中经典的集中式状态管理库。其传统结构包含 State、Getters、Mutations、Actions 和 Modules。

| 概念 | 作用 |
|---|---|
| State | 保存状态 |
| Getters | 从 State 派生计算结果 |
| Mutations | 同步修改 State |
| Actions | 处理业务逻辑和异步操作，再提交 Mutation |
| Modules | 按业务模块拆分 Store |

典型数据流：

```mermaid
flowchart TD
    A[Component] -->|dispatch| B[Action]
    B -->|commit| C[Mutation]
    C --> D[State]
    D --> E[视图响应更新]
    D --> F[Getters]
    F --> E
```

示例：

```javascript
import { createStore } from 'vuex'

export default createStore({
  state: {
    count: 0
  },

  getters: {
    doubleCount(state) {
      return state.count * 2
    }
  },

  mutations: {
    increment(state) {
      state.count++
    }
  },

  actions: {
    asyncIncrement({ commit }) {
      setTimeout(() => commit('increment'), 1000)
    }
  }
})
```

组件中：

```javascript
this.$store.state.count
this.$store.getters.doubleCount
this.$store.commit('increment')
this.$store.dispatch('asyncIncrement')
```

Vuex 的优点是数据流和修改入口明确，适合维护已有 Vuex 项目。传统写法的不足是简单操作也可能需要 Action、Mutation 等多层样板代码。

Vue 官方目前推荐 Vue 3 新项目优先使用 Pinia；Vuex 4 进入维护模式。已有 Vuex 项目不必为了迁移而仓促重写，可以按业务逐步调整。

## 6. Pinia：Vue 3 主流状态管理方案

Pinia 是 Vue 3 项目优先考虑的集中式客户端状态管理库。它保留 Store 的组织方式，同时简化了 Vuex 的部分概念。

三个核心概念：

| Pinia | 对应概念 | 作用 |
|---|---|---|
| State | 数据状态 | 保存状态 |
| Getters | 计算属性 | 派生状态 |
| Actions | 方法 | 修改状态、执行业务逻辑和异步操作 |

### 6.1 Option Store

```javascript
// stores/counter.js
import { defineStore } from 'pinia'

export const useCounterStore = defineStore('counter', {
  state: () => ({
    count: 0,
    userName: 'Tom'
  }),

  getters: {
    doubleCount: (state) => state.count * 2
  },

  actions: {
    increment() {
      this.count++
    },

    asyncIncrement() {
      setTimeout(() => this.increment(), 1000)
    }
  }
})
```

组件中：

```vue
<script setup>
import { useCounterStore } from '@/stores/counter'

const counter = useCounterStore()
</script>

<template>
  <div>{{ counter.count }}</div>
  <div>{{ counter.doubleCount }}</div>
  <button @click="counter.increment">增加</button>
</template>
```

### 6.2 Setup Store

```javascript
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

export const useUserStore = defineStore('user', () => {
  const name = ref('Tom')

  const upperName = computed(() => name.value.toUpperCase())

  function updateName(value) {
    name.value = value
  }

  return { name, upperName, updateName }
})
```

两种写法的对应关系：

| Option Store | Setup Store |
|---|---|
| `state` | `ref()` / `reactive()` |
| `getters` | `computed()` |
| `actions` | 函数 |

Setup Store 更接近 Composition API，复杂业务逻辑和组合其他 Composable 时比较灵活；Option Store 的结构更直观。

### 6.3 解构状态时使用 storeToRefs

不建议直接解构 Store 中的响应式状态：

```javascript
const store = useCounterStore()
const { count } = store // 不推荐：可能丢失响应式连接
```

应该使用：

```javascript
import { storeToRefs } from 'pinia'

const store = useCounterStore()
const { count, doubleCount } = storeToRefs(store)
const { increment } = store // 方法可以直接解构
```

### 6.4 Pinia 的常用能力

- 多 Store 拆分；
- Store 之间互相调用；
- 异步 Actions；
- TypeScript 类型推导；
- Vue DevTools 调试；
- 插件扩展；
- 持久化插件；
- SSR 支持。

一个 CRM 项目可以按业务划分：

```text
stores/
├── auth.js          # 登录状态、当前用户
├── permission.js    # 角色、权限、菜单访问规则
├── app.js           # 主题、布局、侧边栏
├── tabs.js          # 多标签页
├── settings.js      # 全局配置
└── workflow.js      # 必要的跨页面流程状态
```

不要把所有业务都塞进一个 Store，也不要把每一份局部状态都提升到全局。

---

# 四、React 生态的状态管理

React 的状态更新会触发组件重新渲染。React 提供 `useState`、`useReducer`、`useContext` 等基础能力，但没有规定所有项目必须采用同一个全局 Store。

## 1. useState

最基础的组件局部状态 Hook：

```jsx
import { useState } from 'react'

function Counter() {
  const [count, setCount] = useState(0)

  return (
    <div>
      <p>{count}</p>
      <button onClick={() => setCount(count + 1)}>增加</button>
    </div>
  )
}
```

Vue 与 React 的简单对照：

| Vue | React |
|---|---|
| `ref(0)` | `useState(0)` |
| `count.value++` | `setCount(count + 1)` |
| `computed()` | 直接派生计算 / 必要时 `useMemo()` |
| 依赖追踪后更新相关视图 | 状态更新触发组件重新渲染 |

React 状态应遵循不可变更新原则。对于对象，不要先直接修改原对象再传回同一引用：

```jsx
// 不推荐
user.name = 'Tom'
setUser(user)

// 推荐
setUser({
  ...user,
  name: 'Tom'
})
```

## 2. useReducer

当一个组件有多个相关状态、不同操作之间存在关联时，可以使用 `useReducer` 集中管理更新逻辑。

核心模型：

```text
当前 State + Action
        ↓
      Reducer
        ↓
     New State
```

示例：

```jsx
import { useReducer } from 'react'

const initialState = {
  count: 0,
  userName: 'Tom'
}

function reducer(state, action) {
  switch (action.type) {
    case 'increment':
      return { ...state, count: state.count + 1 }

    case 'decrement':
      return { ...state, count: state.count - 1 }

    case 'updateName':
      return { ...state, userName: action.payload }

    default:
      return state
  }
}

function Counter() {
  const [state, dispatch] = useReducer(reducer, initialState)

  return (
    <div>
      <p>{state.count}</p>
      <p>{state.userName}</p>
      <button onClick={() => dispatch({ type: 'increment' })}>
        增加
      </button>
    </div>
  )
}
```

- `dispatch`：发送操作描述（Action）。
- `reducer`：根据当前状态和 Action，返回新的状态。
- Reducer 应是纯函数，不应在其中直接发网络请求、修改外部变量或执行其他副作用。

适合复杂表单、购物车、弹窗流程和状态关联较多的组件。`useReducer` 本身不自动实现全局共享。

## 3. Context

Context 是 React 的跨层级数据传递机制，主要用于减少 Props Drilling。它不是 Redux，也不是一个完整的状态管理库。

先创建 Context：

```jsx
import { createContext } from 'react'

export const UserContext = createContext(null)
```

父组件提供数据：

```jsx
import { useState } from 'react'
import { UserContext } from './UserContext'

function App() {
  const [user, setUser] = useState({
    name: 'Tom',
    role: 'admin'
  })

  return (
    <UserContext.Provider value={{ user, setUser }}>
      <Header />
      <Main />
    </UserContext.Provider>
  )
}
```

任意后代组件读取：

```jsx
import { useContext } from 'react'
import { UserContext } from './UserContext'

function UserInfo() {
  const { user } = useContext(UserContext)
  return <div>{user.name}</div>
}
```

### Context 的更新与性能注意事项

Provider 的 `value` 发生变化时，读取这个 Context 的组件会接收到新值并重新渲染。若把高频变化、低频变化和大量无关数据全部塞进同一个 Context，可能造成不必要的更新。

常见优化方式：

1. 按业务拆分 Context；
2. 对适合的 Provider value 使用 `useMemo`，避免每次渲染都创建新的对象；
3. 将稳定的 dispatch 与频繁变化的 state 分开；
4. 更新频繁且需要细粒度订阅时，考虑 Zustand、Redux 或 Jotai。

`useMemo` 不能改变 Context 的订阅模型，只能减少不必要的新引用。Context 适合应用主题、语言、低频配置、依赖注入等场景。

## 4. Context + useReducer

二者可以组合：

- `useReducer` 负责状态和更新规则；
- Context 负责把状态和 dispatch 传递给组件树中的后代。

```jsx
import {
  createContext,
  useContext,
  useReducer
} from 'react'

const CartContext = createContext(null)

function reducer(state, action) {
  switch (action.type) {
    case 'add':
      return {
        ...state,
        items: [...state.items, action.payload]
      }

    case 'clear':
      return { ...state, items: [] }

    default:
      return state
  }
}

export function CartProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, { items: [] })

  return (
    <CartContext.Provider value={{ state, dispatch }}>
      {children}
    </CartContext.Provider>
  )
}

export function useCart() {
  return useContext(CartContext)
}
```

这已经可以构成一套中小型的共享状态方案，但当数据更新频繁、订阅组件很多或需要复杂调试能力时，外部 Store 通常更合适。

## 5. Redux 与 Redux Toolkit

Redux 是独立于 React 的 JavaScript 状态管理库，也可以与其他框架集成。

核心思想：共享状态集中存储，通过 Action 描述发生的事情，由 Reducer 根据旧状态和 Action 计算新状态。

```mermaid
flowchart TD
    A[React Component] -->|dispatch(action)| B[Action]
    B --> C[Reducer]
    C --> D[Redux Store]
    D -->|Selector 读取 / 订阅| A
```

核心概念：

| 概念 | 说明 |
|---|---|
| Store | 全局状态仓库 |
| State | 当前状态 |
| Action | 描述发生了什么 |
| Reducer | 根据 State 和 Action 计算新状态 |
| Dispatch | 发送 Action |
| Middleware | 扩展 Dispatch 流程 |
| Selector | 选择或计算需要的状态 |

### 5.1 传统 Redux 与 Redux Toolkit

传统 Redux 需要手动维护 Action Types、Action Creators 和 Reducer，样板代码较多。现代 Redux 项目推荐使用 Redux Toolkit（RTK）。

```javascript
// counterSlice.js
import { createSlice } from '@reduxjs/toolkit'

const counterSlice = createSlice({
  name: 'counter',
  initialState: { count: 0 },
  reducers: {
    increment(state) {
      state.count++
    },
    decrement(state) {
      state.count--
    },
    setCount(state, action) {
      state.count = action.payload
    }
  }
})

export const { increment, decrement, setCount } = counterSlice.actions
export default counterSlice.reducer
```

这里看起来直接修改了 `state.count`，但 RTK 使用 Immer 处理更新，最终会生成符合 Redux 不可变数据原则的新状态。

创建 Store：

```javascript
// store.js
import { configureStore } from '@reduxjs/toolkit'
import counterReducer from './counterSlice'

export const store = configureStore({
  reducer: {
    counter: counterReducer
  }
})
```

React 入口使用 Provider：

```jsx
import { Provider } from 'react-redux'
import { store } from './store'

root.render(
  <Provider store={store}>
    <App />
  </Provider>
)
```

组件读取和更新：

```jsx
import { useSelector, useDispatch } from 'react-redux'
import { increment } from './counterSlice'

function Counter() {
  const count = useSelector(state => state.counter.count)
  const dispatch = useDispatch()

  return (
    <button onClick={() => dispatch(increment())}>
      {count}
    </button>
  )
}
```

### 5.2 Redux Toolkit 常用 API

| API | 作用 |
|---|---|
| `configureStore` | 创建 Store，配置常用默认中间件和 DevTools |
| `createSlice` | 定义初始状态、Reducer 和 Action |
| `createAsyncThunk` | 处理常见异步任务生命周期 |
| `createEntityAdapter` | 管理规范化实体数据 |
| `createListenerMiddleware` | 监听 Action 或状态变化，执行副作用 |
| RTK Query | API 请求、缓存和数据同步 |

Redux 的优势是更新路径显式、可追踪，生态成熟，适合复杂状态流、严格团队规范和需要集中调试的系统。它不是大型项目的唯一选择，项目规模本身也不意味着必须使用 Redux。

## 6. Zustand

Zustand 是 React 生态中轻量、直接的外部 Store 方案。典型用法是创建 Store，再通过 Hook 读取和修改状态。

```javascript
// stores/cartStore.js
import { create } from 'zustand'

export const useCartStore = create((set) => ({
  items: [],

  addItem: (item) => set((state) => ({
    items: [...state.items, item]
  })),

  clearCart: () => set({ items: [] })
}))
```

组件使用：

```jsx
import { useCartStore } from './stores/cartStore'

function Cart() {
  const items = useCartStore(state => state.items)
  const addItem = useCartStore(state => state.addItem)

  return (
    <div>
      <p>商品数量：{items.length}</p>
      <button onClick={() => addItem({ id: Date.now(), name: '商品A' })}>
        加入购物车
      </button>
    </div>
  )
}
```

### 6.1 Zustand 的主要特点

- 默认不需要 Provider；
- 不强制使用 Action / Reducer 样板结构；
- 可以通过 Selector 只订阅需要的状态片段；
- 可以按业务创建多个 Store；
- 支持 Middleware；
- 可以接入 Redux DevTools；
- 支持持久化；
- 也可以创建不依赖 React 的原生 Store。

Selector 示例：

```javascript
const itemCount = useCartStore(state => state.items.length)
```

持久化示例：

```javascript
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const useAppStore = create(
  persist(
    (set) => ({
      theme: 'light',
      setTheme: (theme) => set({ theme })
    }),
    { name: 'app-storage' }
  )
)
```

默认存储通常是 `localStorage`，也可以配置其他存储介质。持久化时应只保存确实需要跨刷新保留的数据。

### 6.2 Zustand 与 Redux 的差异

- Redux Toolkit 更强调统一的数据流、Action 描述、Reducer 更新和中间件生态。
- Zustand 更强调低样板代码、直接更新和灵活组合。
- Zustand 也可以使用 DevTools、Middleware、Selector，甚至组织成 Reducer 风格；它并非没有规范化能力。

一般业务的客户端共享状态可以优先考虑 Zustand；当复杂状态流、团队规范、审计追踪和中间件治理更重要时，可以考虑 Redux Toolkit。

---

# 五、其他状态管理方案

## 1. Jotai：原子化状态

Jotai 的核心理念是把状态拆成独立的 Atom（原子），组件可以订阅自己需要的 Atom，多个 Atom 还可以组成派生状态。

例如：

```text
Atoms
├── userAtom
├── themeAtom
├── cartAtom
├── notificationAtom
└── countAtom
```

示例：

```jsx
import { atom, useAtom } from 'jotai'

const countAtom = atom(0)
const doubleAtom = atom((get) => get(countAtom) * 2)

function Counter() {
  const [count, setCount] = useAtom(countAtom)

  return (
    <div>
      <p>{count}</p>
      <button onClick={() => setCount(count + 1)}>增加</button>
    </div>
  )
}
```

另一个组件可以读取派生 Atom：

```jsx
import { useAtomValue } from 'jotai'

function DoubleCounter() {
  const double = useAtomValue(doubleAtom)
  return <div>{double}</div>
}
```

适合状态粒度较细、组件间有复杂依赖关系、希望将状态拆分成可组合单元的场景。

与 Zustand 的区别可以粗略理解为：

- Zustand：以 Store 为中心，Store 中包含多个字段和方法；
- Jotai：以 Atom 为中心，多个原子状态可以组合成依赖网络。

Jotai 提供持久化 Atom、异步 Atom，以及可选 Provider 等能力。

## 2. MobX：响应式状态

MobX 采用 Observable（可观察状态）模型，通过追踪数据读取关系，在相关状态变化时通知观察者。

基本概念：

| 概念 | 作用 |
|---|---|
| Observable | 可观察状态 |
| Action | 状态修改操作 |
| Computed | 派生计算 |
| Reaction | 对状态变化作出反应 |
| Observer | 观察状态的组件或对象 |

示例：

```javascript
import { makeAutoObservable } from 'mobx'

class CounterStore {
  count = 0

  constructor() {
    makeAutoObservable(this)
  }

  increment() {
    this.count++
  }

  get doubleCount() {
    return this.count * 2
  }
}

export const counterStore = new CounterStore()
```

React 组件：

```jsx
import { observer } from 'mobx-react-lite'
import { counterStore } from './store'

const Counter = observer(() => (
  <div>
    <p>{counterStore.count}</p>
    <p>{counterStore.doubleCount}</p>
    <button onClick={() => counterStore.increment()}>增加</button>
  </div>
))
```

优点：响应式依赖追踪自然，业务模型和派生状态较好组织；不足：自动追踪机制需要理解 Observable、Action、Reaction 等概念，依赖关系有时不如显式 Action 流程直观。

## 3. Valtio：基于 Proxy 的状态管理

Valtio 将普通 JavaScript 对象包装成 Proxy，追踪状态变化，并通过快照供组件读取。

```jsx
import { proxy, useSnapshot } from 'valtio'

const state = proxy({
  count: 0,
  user: { name: 'Tom' }
})

function Counter() {
  const snap = useSnapshot(state)

  return (
    <div>
      <p>{snap.count}</p>
      <p>{snap.user.name}</p>
      <button onClick={() => { state.count++ }}>增加</button>
    </div>
  )
}
```

- `state`：可修改的 Proxy 状态；
- `snap`：供组件读取的快照。

Valtio 的写法接近直接操作普通对象，适合喜欢 Proxy 模型的开发者。它与 MobX、Vue 响应式系统一样属于响应式路线，但内部实现和更新机制并不相同。

## 4. XState：有限状态机与 Actor 模型

XState 不只是普通的全局状态管理库，更适合管理复杂业务流程中的状态转换。

例如审批流程：

```text
待提交
  └─ SUBMIT → 审核中
                ├─ APPROVE → 已通过
                ├─ REJECT  → 已拒绝
                └─ CANCEL  → 已撤回
```

若使用多个 Boolean：

```javascript
const isPending = true
const isApproved = false
const isRejected = false
const isCancelled = false
```

容易出现多个互斥状态同时为真的不合理情况。状态机则明确规定当前状态和允许发生的转换。

示例：

```javascript
import { createMachine } from 'xstate'

const approvalMachine = createMachine({
  id: 'approval',
  initial: 'pending',
  states: {
    pending: {
      on: { SUBMIT: 'reviewing' }
    },
    reviewing: {
      on: {
        APPROVE: 'approved',
        REJECT: 'rejected',
        CANCEL: 'cancelled'
      }
    },
    approved: { type: 'final' },
    rejected: { type: 'final' },
    cancelled: { type: 'final' }
  }
})
```

适用场景：

- 多步骤注册和向导；
- 多角色、多阶段审批；
- 支付流程；
- 文件上传和处理流程；
- 任务编排、重试和取消；
- 状态转换规则复杂、需要避免非法组合的业务。

普通用户资料、主题、简单购物车等通常没有必要使用状态机。

## 5. Recoil

Recoil 是曾经受到关注的 React 原子化状态管理方案，设计思想与 Jotai 有相似之处。不过 Recoil 的 GitHub 仓库已于 2025 年 1 月归档并转为只读，因此不建议新项目采用。若要学习原子化状态管理，可以优先研究 Jotai。

## 6. RxJS 等相关技术

| 技术 | 主要定位 | 说明 |
|---|---|---|
| RxJS | 响应式流 | 管理事件流、异步数据流和复杂流式组合 |
| React Hook Form | 表单状态 | React 表单状态和验证 |
| VeeValidate | 表单状态 | Vue 表单验证和状态管理 |
| Apollo Client | GraphQL 数据管理 | GraphQL 请求与缓存 |
| SWR | 服务端数据 | React 数据请求、缓存和重新验证 |

这些工具不一定是通用全局 Store 的替代品，而是针对特定领域的问题提供专门能力。

---

# 六、服务端状态管理

## 1. 为什么 API 数据需要单独管理

例如员工列表接口：

```javascript
const [employees, setEmployees] = useState([])
const [loading, setLoading] = useState(false)
const [error, setError] = useState(null)
```

手动请求：

```javascript
async function fetchEmployees() {
  setLoading(true)

  try {
    const response = await fetch('/api/employees')
    if (!response.ok) throw new Error('请求失败')
    const data = await response.json()
    setEmployees(data)
  } catch (err) {
    setError(err)
  } finally {
    setLoading(false)
  }
}
```

简单场景没有问题，但项目复杂后会遇到：

- 多个组件同时请求同一接口；
- 多个组件需要共享同一份结果；
- 页面返回后是否重新请求；
- 缓存什么时候失效；
- 请求失败是否重试；
- 用户修改数据后如何刷新列表；
- 如何处理乐观更新和回滚；
- 页面重新获得焦点时是否重新验证数据。

这些问题涉及服务端数据的缓存和生命周期管理，超出了普通客户端状态的范围。

## 2. TanStack Query

TanStack Query（早期常称 React Query）是服务端状态管理工具，提供请求、缓存、同步和生命周期管理能力。它支持 React、Vue 等框架。

常见概念：

| 概念 | 作用 |
|---|---|
| Query | 获取服务端数据 |
| Query Key | 唯一标识一个查询及其缓存 |
| Cache | 缓存查询结果 |
| Stale Time | 数据被视为新鲜的时间范围 |
| Refetch | 重新请求 |
| Retry | 请求失败重试 |
| Mutation | 创建、更新、删除等服务端写操作 |
| Invalidate | 将指定缓存标记为失效，促使重新获取 |
| Optimistic Update | 服务端确认前先更新界面，失败时可回滚 |

React 示例：

```jsx
import { useQuery } from '@tanstack/react-query'

function EmployeeList() {
  const { data, isPending, error } = useQuery({
    queryKey: ['employees'],
    queryFn: async () => {
      const response = await fetch('/api/employees')
      if (!response.ok) throw new Error('请求失败')
      return response.json()
    }
  })

  if (isPending) return <div>加载中...</div>
  if (error) return <div>加载失败</div>

  return (
    <ul>
      {data.map(employee => (
        <li key={employee.id}>{employee.name}</li>
      ))}
    </ul>
  )
}
```

创建员工后，让员工列表缓存失效：

```javascript
import { useMutation, useQueryClient } from '@tanstack/react-query'

function useCreateEmployee() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (employee) => {
      const response = await fetch('/api/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(employee)
      })

      if (!response.ok) throw new Error('创建失败')
      return response.json()
    },

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['employees'] })
    }
  })
}
```

注意，实际项目还要处理认证、请求封装、错误规范、取消请求、分页和类型定义等问题。

## 3. RTK Query、SWR、Apollo Client

| 工具 | 生态 / 数据类型 | 定位 |
|---|---|---|
| TanStack Query | React、Vue 等 | 通用服务端数据请求、缓存和同步 |
| RTK Query | Redux Toolkit | 与 Redux Toolkit 深度集成的 API 数据管理 |
| SWR | React | 请求缓存、重新验证和数据同步 |
| Apollo Client | GraphQL | GraphQL 查询、缓存和状态管理 |

RTK Query 是 Redux Toolkit 生态的一部分；TanStack Query 可以独立使用，不要求项目必须采用 Redux。

## 4. 客户端状态与服务端状态如何分工

假设 CRM 使用 Supabase 获取员工信息：

```text
Supabase / 后端数据库
          ↓
TanStack Query / RTK Query
          ↓
服务端数据缓存
          ↓
EmployeeList / EmployeeDetail
```

客户端 Store 负责：

```text
当前用户
权限与菜单
主题和布局
标签页
跨组件交互状态
```

最重要的原则：**后端数据库是正式业务数据的权威来源；前端 Store 或 Query Cache 是客户端的状态和缓存，不应该反过来成为数据库的第二套权威数据。**

简单项目也可以直接用 API + Composable / Hook 管理请求，不是每个项目都必须引入 Query 库。是否使用，应由缓存、去重、同步和数据生命周期的复杂度决定。

---

# 七、主流方案横向对比

## 1. 技术定位对照

| 技术 | 核心设计 | Provider | 主要生态 |
|---|---|---|---|
| Vuex | 集中式 Store | 注册 Vue 插件 | Vue |
| Pinia | 响应式 Store | 注册 Pinia 实例 | Vue |
| Context | 组件树依赖注入 | 需要 Provider | React |
| useReducer | Reducer 状态转换 | 不需要 | React |
| Redux Toolkit | 集中式、显式数据流 | React 中通常需要 Provider | 多框架，常见于 React |
| Zustand | 轻量外部 Store | 默认不需要 | React 为主，也可独立使用 |
| Jotai | 原子化状态 | 可选 Provider | React |
| MobX | Observable 响应式状态 | 不强制 | 多框架 |
| Valtio | Proxy 响应式状态 | 不需要 | React / JavaScript |
| XState | 状态机与 Actor | 取决于集成方式 | 多框架 |
| TanStack Query | 服务端数据缓存与同步 | 通常通过 QueryClient Provider 集成 | React、Vue 等 |
| RTK Query | Redux 生态的服务端数据管理 | 通常依托 Redux Store | Redux Toolkit |

## 2. 四种主要设计路线

### 路线 A：集中式 Store

代表：Vuex、Pinia、Redux Toolkit。

将相关状态集中管理，通过明确接口更新。优点是结构清楚、方便调试、适合团队协作；缺点是需要设计 Store 边界，过度集中会产生庞大 Store。

### 路线 B：轻量共享 / 外部 Store

代表：Zustand、Context、Vue Composables。

重点是共享方便、代码简单、组合灵活。Context 更偏组件树的数据传递；Zustand 和模块级 Composable 可以承载更明确的外部共享状态。

### 路线 C：响应式 / 原子化

代表：MobX、Jotai、Valtio。

MobX 和 Valtio 更偏向响应式依赖追踪；Jotai 更偏向原子状态及其依赖组合。它们都强调按依赖关系更新，但内部实现并不相同。

### 路线 D：专用状态模型

代表：TanStack Query、RTK Query、XState。

分别解决服务端数据生命周期和复杂状态转换问题，不是通用 Store 的简单替代品。

## 3. Pinia、Redux Toolkit、Zustand、Context 对比

| 维度 | Pinia | Redux Toolkit | Zustand | Context |
|---|---|---|---|---|
| 主要生态 | Vue | React 常见，也可多框架 | React 为主 | React |
| 组织方式 | 多 Store | 通常一个根 Store，按 Slice 拆分 | 可创建多个 Store | Provider 作用域 |
| 更新方式 | 响应式状态、Actions | Action / Reducer | set / Store 方法 | 由 useState、useReducer 等决定 |
| 数据流 | 灵活 | 显式、规范 | 灵活 | 取决于状态来源 |
| 样板代码 | 较少 | RTK 已大幅简化 | 较少 | 少量，但需管理 Provider |
| 异步处理 | Actions 中处理 | Thunk / Middleware 等 | 普通异步函数或扩展 | 自行组织 |
| 订阅粒度 | Vue 响应式追踪 | Selector | Selector | 原生 Context 订阅粒度相对粗 |
| DevTools | Vue DevTools | Redux DevTools | 可集成 Redux DevTools | 无完整 Store 时间旅行能力 |
| 持久化 | 插件或自行实现 | 扩展或自行实现 | Middleware | 自行实现 |

大型项目并不意味着必须选择 Redux。Pinia、Zustand 也能用于大型项目；模块划分、数据边界、类型规范、测试策略和团队约定往往更重要。

## 4. Redux Toolkit 与 Zustand 怎么选

**Redux Toolkit 更适合：**

- 需要统一、显式的状态更新路径；
- 状态变化较复杂，需要追踪 Action；
- 中间件、异步任务和调试需求较多；
- 团队需要较强的统一规范；
- 需要使用 RTK Query。

**Zustand 更适合：**

- 想用较少样板代码管理共享客户端状态；
- 状态结构相对灵活；
- 希望按 Store 或 Selector 组织订阅；
- 不希望为了少量全局状态引入较重的架构。

二者并非绝对的“大项目 / 小项目”关系。应根据状态复杂度、团队习惯、调试要求和现有生态做选择。

---

# 八、真实项目中的状态管理架构

以下以 Vue 3 + Supabase + Vercel 的 CRM 系统为例。

## 1. 推荐整体架构

```mermaid
flowchart TD
    A[Vue Components：页面、表格、表单、弹窗]
    A --> B[局部 UI 状态：ref / reactive]
    A --> C[URL 状态：Vue Router]
    A --> D[客户端共享状态：Pinia]
    A --> E[服务端数据：TanStack Query 或 API Composable]
    E --> F[Supabase API / Database]
    D --> G[用户、权限、菜单、主题、标签页]
```

各自职责：

| 层 | 管理内容 |
|---|---|
| 组件局部状态 | 弹窗、输入、展开状态、临时选择 |
| Vue Router | 路由、页码、可分享的筛选条件 |
| Pinia | 用户、权限、主题、布局、标签页等客户端共享状态 |
| TanStack Query / API Composable | 员工、考勤、审批、统计等服务端数据 |
| Supabase | 持久化业务数据、认证、数据库访问和后端规则 |

## 2. Pinia 目录结构建议

```text
src/
├── api/
│   ├── employee.js
│   ├── attendance.js
│   └── approval.js
├── stores/
│   ├── auth.js
│   ├── permission.js
│   ├── app.js
│   ├── tabs.js
│   └── settings.js
├── composables/
│   ├── useEmployee.js
│   ├── useAttendance.js
│   └── useApproval.js
├── router/
│   └── index.js
├── views/
│   ├── Employee/
│   ├── Attendance/
│   └── Approval/
└── main.js
```

- `api/`：封装后端通信；
- `stores/`：管理客户端共享状态；
- `composables/`：封装可复用业务逻辑和状态操作；
- `router/`：路由与 URL 状态；
- `views/`：页面组件。

服务端数据是否使用 TanStack Query，可以根据缓存、请求去重和同步的复杂程度决定。

## 3. React 对应结构

```text
src/
├── api/
├── stores/
│   ├── authStore.js
│   ├── appStore.js
│   └── permissionStore.js
├── contexts/
│   ├── ThemeContext.jsx
│   └── AppConfigContext.jsx
├── hooks/
│   ├── useEmployee.js
│   ├── useAttendance.js
│   └── useApproval.js
├── components/
├── pages/
└── App.jsx
```

常见职责分配：

- Zustand：用户信息、全局客户端配置、菜单状态；
- Context：主题、应用级依赖、低频变化的全局配置；
- TanStack Query：Supabase API 数据；
- `useState`：组件局部状态；
- `useReducer`：复杂表单或局部流程；
- React Router：URL 状态。

如果项目有复杂状态流、统一 Action 追踪或 RTK Query 需求，也可以采用 Redux Toolkit。

## 4. 员工管理页面的状态归属示例

```text
员工管理页面
│
├── 搜索关键词       → URL State
├── 当前页码         → URL State
├── 排序、筛选条件   → URL State（视是否需要分享而定）
├── 员工列表         → TanStack Query / API 层
├── 当前登录用户     → Pinia / Zustand
├── 当前用户权限     → Pinia / Zustand
├── 新增员工弹窗     → Local State
├── 新增员工表单     → 表单状态管理
└── 员工总数         → Query 数据派生 / Computed / Selector
```

每份状态都有自己的归属，避免“所有数据都进 Store”。

---

# 九、常见设计错误与注意事项

| 常见错误 | 可能后果 | 建议 |
|---|---|---|
| 所有数据都放进全局 Store | 状态边界混乱 | 按来源、共享范围和生命周期分类 |
| 多个组件各自保存用户信息 | 数据不一致 | 建立唯一、清晰的用户状态来源 |
| API 数据全部塞进 Redux / Pinia | Store 混入缓存和请求逻辑 | 视复杂度使用 Query 工具 |
| 重复保存派生数据 | 数据同步出错 | 使用 computed / Selector |
| 单个 Context 装入所有高频状态 | 组件不必要地重新渲染 | 拆分 Context 或使用外部 Store |
| 一个 Store 包含所有业务 | 难以维护和测试 | 按业务领域拆分 |
| 异步逻辑散落在各组件 | 请求、错误和状态更新难统一 | 封装 API、Hook、Composable 或 Action |
| 持久化整个 Store | 过期数据、隐私与安全风险 | 只持久化必要字段 |
| Store 之间循环调用 | 依赖关系复杂 | 明确模块边界和依赖方向 |
| SSR 复用模块级用户 Store | 不同请求数据可能串扰 | 每个请求隔离应用与 Store |

## 1. 持久化不要“一键全存”

例如：

```javascript
const state = {
  userInfo: {},
  permissions: [],
  theme: 'dark',
  accessToken: '...',
  employeeList: [],
  currentDialog: true
}
```

不应该不加区分地全部写入本地存储：

- 主题、布局偏好可能适合持久化；
- 员工列表一般应从服务端重新获取或使用缓存策略；
- 弹窗开关通常没有必要跨刷新保存；
- 认证凭证需要根据具体认证架构与安全要求设计存储方式。

## 2. SSR 必须考虑状态隔离

服务端渲染时，模块级变量可能在多个请求之间共享。若把用户 A 的数据保存在服务端模块单例中，请求 B 可能意外读到同一份状态。

正确的思路是：

```text
请求 A → 创建 A 的 App 和 Store
请求 B → 创建 B 的 App 和 Store
```

Vue SSR 应按请求创建应用和 Store；React SSR 使用外部 Store 时也要避免跨用户请求共享可变用户状态。

---

# 十、底层原理：真正值得掌握的知识

学会某个库的 API 只是第一步。理解响应式、订阅、数据流和生命周期，才能判断不同库为什么这样设计。

## 1. 响应式系统与不可变数据

Vue：

```javascript
import { reactive } from 'vue'

const state = reactive({ count: 0 })
state.count++
```

Vue 通过响应式依赖追踪，知道哪些计算和组件依赖了相关属性，变化后通知相应依赖更新。

React：

```jsx
const [state, setState] = useState({ count: 0 })

setState({
  ...state,
  count: state.count + 1
})
```

React 通常通过状态更新触发组件重新渲染，再用新状态计算界面。对象状态更新应遵循不可变原则，避免直接修改后传回相同引用。

简要对照：

- Vue：强调响应式依赖追踪；
- React：强调状态快照、状态更新和组件重新渲染；
- Pinia：构建在 Vue 响应式系统之上；
- Zustand：通过外部 Store 和订阅机制连接 React。

这只是概念层面的对比。实际更新过程还涉及批处理、调度、依赖收集、快照和并发渲染等细节。

## 2. Observer Pattern（观察者模式）

观察者模式可帮助理解很多状态库的基本机制：一个数据源维护订阅者，数据变化时通知相关订阅者。

```mermaid
flowchart TD
    A[Subject / 数据源] --> B[Observer A]
    A --> C[Observer B]
    A --> D[Observer C]
    E[状态发生变化] --> A
```

Vue 响应式系统、MobX 和外部 Store 的订阅机制可以从观察者模式角度理解，但它们的依赖收集、通知和渲染细节并不完全相同。

## 3. Selector（选择器）

Selector 用于从较大的状态中选择或计算组件需要的数据。

```javascript
const employeeList = useStore(state => state.employeeList)
const employeeCount = useStore(state => state.employeeList.length)
```

也可以封装派生逻辑：

```javascript
const selectActiveEmployees = state =>
  state.employeeList.filter(employee => employee.status === 'active')
```

要区分：

- **Selector**：选择或计算状态；
- **Subscription**：订阅状态变化并接收通知。

二者配合，可让外部 Store 只在相关数据变化时通知组件。

## 4. Middleware（中间件）

Middleware 可以在状态操作流程中插入额外逻辑，例如日志、性能统计、异步任务、数据持久化和动作监听。

```mermaid
flowchart TD
    A[用户操作 / Action] --> B[Middleware]
    B --> C[日志记录]
    B --> D[权限或业务检查]
    B --> E[异步任务]
    B --> F[持久化 / 统计]
    C --> G[Store 更新流程]
    D --> G
    E --> G
    F --> G
```

Redux Middleware 通常扩展 Dispatch 流程；Zustand Middleware 通常扩展 Store 能力。二者机制与使用方式不完全相同。

## 5. useSyncExternalStore

React 提供 `useSyncExternalStore`，用于让组件安全地订阅 React 之外的外部数据源。Redux、Zustand 一类外部 Store 的 React 集成可以从这个 API 理解。

```javascript
useSyncExternalStore(
  subscribe,
  getSnapshot,
  getServerSnapshot
)
```

主要作用：

- 订阅外部数据源；
- 获取当前数据快照；
- 外部状态变化时通知 React；
- 配合并发渲染，帮助保证状态读取的一致性；
- 为 SSR 提供服务端快照接口。

普通业务开发通常不需要直接使用，但如果要深入理解 React 外部 Store 的工作原理，这是一个重要入口。

---

# 十一、技术选型建议

## 1. Vue 项目

| 项目情况 | 建议 |
|---|---|
| 简单页面 | `ref` / `reactive` |
| 父子组件通信 | Props / Emits |
| 组件树深层共享 | Provide / Inject |
| 复用业务逻辑 | Composables |
| Vue 3 中大型应用 | Pinia |
| 已有 Vuex 项目 | 继续维护，按需逐步迁移 Pinia |
| 服务端数据复杂 | Pinia + TanStack Query，或 API + Composable |
| 复杂业务流程 | Pinia + XState（确有状态机需求时） |

**常规 Vue 3 新项目：** 可以把 Pinia 作为默认的全局客户端状态管理方案；局部状态仍留在组件内，API 数据根据复杂度选择 Query 工具或轻量请求封装。

## 2. React 项目

| 项目情况 | 建议 |
|---|---|
| 简单组件 | `useState` |
| 复杂组件内部状态 | `useReducer` |
| 简单全局共享 | Context |
| 一般到中大型客户端共享状态 | Zustand |
| 显式状态流、团队规范和复杂调试 | Redux Toolkit |
| 细粒度原子状态 | Jotai |
| Observable 响应式模型 | MobX |
| Proxy 状态模型 | Valtio |
| 多阶段复杂业务流程 | XState |
| 服务端数据 | TanStack Query / RTK Query / SWR 等 |

React 不需要为了少量全局数据就直接引入 Redux。Context + useReducer 足以解决很多中小型场景；一般管理后台也可以考虑 Zustand。

## 3. 常见组合

### 组合 A：Vue 常规业务系统

**Vue 3 + Pinia + Vue Router + TanStack Query（按需）**

适合 CRM、管理后台、业务系统。Pinia 管理客户端共享状态，Router 管理 URL，Query 管理复杂服务端缓存。

### 组合 B：React 灵活方案

**React + Zustand + React Router + TanStack Query**

适合希望减少样板代码、清楚区分客户端状态和服务端数据的项目。

### 组合 C：React 规范化方案

**React + Redux Toolkit + RTK Query**

适合希望统一状态管理、异步更新、Action 追踪和 API 缓存体系的团队。

### 组合 D：React 原子化方案

**React + Jotai + TanStack Query**

适合组件间共享大量细粒度状态、状态依赖关系复杂的场景。

这些组合是常见选择，不是必须照搬的标准答案。应结合项目复杂度、团队熟悉度和生态需求决定。

---

# 十二、学习路线

不建议一开始把所有库的 API 都学一遍。更有效的方式是先理解共同原理，再比较各库的设计差异。

```mermaid
flowchart TD
    A[阶段一：状态基础] --> B[阶段二：组件通信]
    B --> C[阶段三：集中式 Store]
    C --> D[阶段四：轻量与细粒度管理]
    D --> E[阶段五：服务端状态]
    E --> F[阶段六：复杂状态模型与底层原理]
```

| 阶段 | 学习内容 | 目标 |
|---|---|---|
| 第一阶段 | `ref`、`reactive`、`computed`、`useState`、`useReducer` | 理解状态、更新、派生数据和重新渲染 |
| 第二阶段 | Props / Emits、Provide / Inject、Context | 理解组件通信、跨层级共享和依赖注入 |
| 第三阶段 | Pinia、Redux Toolkit | 理解 Store、Action、Reducer、Getter、Selector、Middleware |
| 第四阶段 | Zustand、Jotai、MobX、Valtio | 对比 Store、原子化和响应式模型 |
| 第五阶段 | TanStack Query、RTK Query、SWR | 理解请求缓存、失效、重试、乐观更新 |
| 第六阶段 | XState、Observer Pattern、`useSyncExternalStore` | 理解状态转换、订阅机制和底层实现 |

建议通过同一个小项目做对比实践：例如实现登录用户、员工列表、筛选分页、编辑弹窗和审批流程。分别用 Pinia、Zustand、Redux Toolkit 实现一遍，比只看 API 更容易掌握它们的设计取舍。

---

# 十三、术语速查表

| 术语 | 中文理解 | 说明 |
|---|---|---|
| State | 状态 | 应用当前的数据 |
| Store | 状态仓库 | 集中保存和管理状态的对象或机制 |
| Action | 操作 / 事件 | 描述发生了什么或要执行什么操作 |
| Reducer | 状态归约函数 | 根据旧状态和 Action 计算新状态 |
| Dispatch | 分发 | 将 Action 发送给状态管理流程 |
| Mutation | 变更 | Vuex 中同步修改 State 的入口 |
| Getter | 获取器 | 从 State 计算派生结果 |
| Selector | 选择器 | 选择或计算所需状态 |
| Subscription | 订阅 | 监听外部状态变化 |
| Middleware | 中间件 | 在操作流程中插入扩展逻辑 |
| Observable | 可观察对象 | 能追踪状态读取和变化的数据 |
| Atom | 原子状态 | 可独立订阅和组合的细粒度状态单元 |
| Derived State | 派生状态 | 从已有状态计算得出的结果 |
| Local State | 局部状态 | 仅属于某个组件或局部范围 |
| Shared State | 共享状态 | 被多个组件共同使用的状态 |
| Server State | 服务端状态 | 权威来源位于服务端的数据 |
| URL State | URL 状态 | 存在地址栏或路由参数中的状态 |
| Persistent State | 持久化状态 | 跨刷新或会话保存的状态 |
| Stale Time | 新鲜时间 | Query 数据被视为新鲜的时间范围 |
| Cache Invalidation | 缓存失效 | 标记缓存需要重新验证或获取 |
| Optimistic Update | 乐观更新 | 服务端确认前先更新 UI，失败时回滚 |
| State Machine | 状态机 | 用明确状态和转换规则管理流程 |
| Actor | 参与者 / 执行单元 | XState 中可独立通信和运行的逻辑单元 |
| SSR | 服务端渲染 | 在服务器生成页面或初始 HTML |
| Hydration | 水合 | 客户端接管服务端生成的页面 |

---

# 十四、官方文档与参考资料

以下优先列官方文档，便于查阅 API、迁移指南和最新版本说明。

## Vue

- [Vue - State Management](https://vuejs.org/guide/scaling-up/state-management.html)
- [Vue - Reactivity Fundamentals](https://vuejs.org/guide/essentials/reactivity-fundamentals.html)
- [Pinia 官方文档](https://pinia.vuejs.org/)
- [Pinia Core Concepts](https://pinia.vuejs.org/core-concepts/)
- [Vuex 官方文档](https://vuex.vuejs.org/)
- [Vue SSR 指南](https://vuejs.org/guide/scaling-up/ssr.html)

## React 与 Redux

- [React - Sharing State Between Components](https://react.dev/learn/sharing-state-between-components)
- [React - useState](https://react.dev/reference/react/useState)
- [React - useReducer](https://react.dev/reference/react/useReducer)
- [React - useContext](https://react.dev/reference/react/useContext)
- [React - useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore)
- [Redux Toolkit](https://redux-toolkit.js.org/)
- [Redux Essentials Tutorial](https://redux.js.org/tutorials/essentials/part-1-overview-concepts)
- [React Redux](https://react-redux.js.org/)

## 其他客户端状态管理

- [Zustand](https://zustand.docs.pmnd.rs/)
- [Jotai](https://jotai.org/)
- [MobX](https://mobx.js.org/)
- [Valtio](https://valtio.dev/)
- [XState](https://stately.ai/docs/)
- [RxJS](https://rxjs.dev/)

## 服务端状态与数据请求

- [TanStack Query](https://tanstack.com/query/latest)
- [TanStack Query - Vue](https://tanstack.com/query/latest/docs/framework/vue/overview)
- [RTK Query](https://redux-toolkit.js.org/rtk-query/overview)
- [SWR](https://swr.vercel.app/)
- [Apollo Client](https://www.apollographql.com/docs/react/)

---

# 结语：理解状态管理，抓住三个核心问题

整个状态管理领域看起来有十几种技术，归根结底都绕不开三个问题：

## 1. 数据放在哪里？

组件内部、组件树、全局 Store、URL，还是服务端缓存？要根据数据来源、共享范围和生命周期判断。

## 2. 数据如何变化？

直接更新、Action / Reducer、Atom 更新、响应式对象修改，还是通过状态机控制合法转换？不同工具的设计理念不同。

## 3. 数据变化后，如何通知依赖它的组件？

Vue 响应式依赖追踪、React Context、外部 Store Subscription、Selector、Observer 等机制，都在解决更新通知和渲染问题。

真正值得长期掌握的基础不是十几种库的 API，而是：

1. **响应式原理**：数据变化如何被检测；
2. **状态生命周期**：数据应该存在多久、何时清理；
3. **数据流**：状态通过什么规则被修改；
4. **订阅机制**：哪些组件依赖哪些数据、如何收到更新；
5. **服务端缓存**：如何处理异步数据、过期、同步和并发请求。

掌握这五个方面，再学习 Pinia、Redux、Zustand、Jotai 或其他方案，就能从“记 API”转向理解它们的设计取舍。
