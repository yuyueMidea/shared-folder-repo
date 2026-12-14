import { defineComponent, type PropType, type VNodeChild } from 'vue'
import type { CellContext } from './types'

/** 把 column.render(ctx) 包装成组件，使其依赖被正确追踪 */
export default defineComponent({
  name: 'DtRenderCell',
  props: {
    fn: { type: Function as PropType<(ctx: CellContext) => VNodeChild>, required: true },
    ctx: { type: Object as PropType<CellContext>, required: true },
  },
  setup(props) {
    return () => props.fn(props.ctx)
  },
})
