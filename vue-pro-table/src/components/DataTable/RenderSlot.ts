import { defineComponent, type PropType, type VNodeChild } from 'vue'

/** 把一个插槽函数包装成组件，便于在递归组件的模板里按需渲染 */
export default defineComponent({
  name: 'DtRenderSlot',
  props: {
    fn: { type: Function as PropType<(args: any) => VNodeChild>, required: true },
    args: { type: Object as PropType<Record<string, unknown>>, default: () => ({}) },
  },
  setup(p) {
    return () => p.fn(p.args)
  },
})
