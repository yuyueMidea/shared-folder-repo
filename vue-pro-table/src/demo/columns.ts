import { h } from 'vue'
import type { ColumnDef } from '@/components/DataTable/types'
import { departmentOptions, statusOptions } from './mock'

const statusText = Object.fromEntries(statusOptions.map((o) => [o.value, o.label]))

export function createColumns(): ColumnDef[] {
  return [
    { key: 'id', title: 'ID', width: 90, fixed: 'left', sortable: true, filterType: 'number', hideable: false },
    { key: 'name', title: '姓名', width: 120, fixed: 'left', sortable: true, editable: { required: true } },
    { key: 'email', title: '邮箱', width: 220, sortable: true },
    {
      key: 'department', title: '部门', width: 110, sortable: true,
      filterOptions: departmentOptions, editable: { type: 'select', options: departmentOptions },
    },
    {
      key: 'status', title: '状态', width: 110, sortable: true, filterOptions: statusOptions,
      editable: { type: 'select', options: statusOptions },
      // 自定义渲染：返回 VNode
      render: ({ value }) => h('span', { class: ['tag', `tag--${value}`] }, statusText[String(value)] ?? String(value)),
    },
    { key: 'age', title: '年龄', width: 90, align: 'right', sortable: true, filterType: 'number', editable: { type: 'number', min: 18, max: 65, required: true } },
    {
      key: 'salary', title: '月薪', width: 120, align: 'right', sortable: true, filterType: 'number',
      formatter: (v) => `¥${Number(v).toLocaleString()}`, editable: { type: 'number', min: 0 },
    },
    { key: 'score', title: '绩效分', width: 100, align: 'right', sortable: true, filterType: 'number' },
    { key: 'city', title: '城市', width: 100, sortable: true },
    { key: 'createdAt', title: '入职日期', width: 130, sortable: true, filterType: 'date', editable: { type: 'date' } },
    {
      key: 'vip', title: 'VIP', width: 80, align: 'center', filterType: 'boolean',
      formatter: (v) => (v ? '是' : '否'), editable: { type: 'switch' },
    },
    { key: 'level', dataIndex: 'profile.level', title: '职级', width: 90, sortable: true },
    { key: 'progress', title: '转正进度', width: 170, sortable: true, filterType: 'number' },
  ]
}
