// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import { MemorySink, colName, crc32, csvCell, exportTo, type ExportColumn } from '@/components/DataTable/utils/export'

const cols: ExportColumn[] = [
  { key: 'id', title: 'ID', get: (r) => r.id },
  { key: 'name', title: '姓名', get: (r) => r.name },
  { key: 'v', title: '金额', get: (r) => r.v },
]
const rows = [
  { id: 1, name: '张三', v: 1234.5 },
  { id: 2, name: '=SUM(A1)', v: null },
  { id: 3, name: 'He said "hi", ok\nnewline', v: 0 },
  { id: 4, name: '-5', v: true },
]
async function* batches(list: any[], size: number) {
  for (let i = 0; i < list.length; i += size) yield list.slice(i, i + size)
}

describe('CSV', () => {
  it('转义、BOM、公式注入防护、换行', async () => {
    const sink = new MemorySink()
    const res = await exportTo(sink, { format: 'csv', columns: cols, source: batches(rows, 2) })
    const bytes = sink.concat()
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]) // UTF-8 BOM
    const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).slice(1)
    expect(body.split('\r\n')[0]).toBe('ID,姓名,金额')
    expect(body).toContain("2,'=SUM(A1),") // 公式被加 ' 前缀
    expect(body).toContain('"He said ""hi"", ok\nnewline"') // 引号 / 逗号 / 换行
    expect(body).toContain('4,-5,true') // 纯数字文本不被误伤
    expect(res.rows).toBe(4)
    expect(sink.closed).toBe(true)
  })
  it('csvCell：可关闭公式防护', () => {
    expect(csvCell('=1+1', true)).toBe("'=1+1")
    expect(csvCell('=1+1', false)).toBe('=1+1')
  })
})

describe('XLSX / ZIP', () => {
  it('colName', () => {
    expect([0, 25, 26, 51, 701, 702].map(colName)).toEqual(['A', 'Z', 'AA', 'AZ', 'ZZ', 'AAA'])
  })
  it('产出合法 ZIP：CRC 正确，sheet 可解压并包含数据与转义', async () => {
    const sink = new MemorySink()
    const res = await exportTo(sink, { format: 'xlsx', columns: cols, source: batches(rows, 3), sheetName: 'Data/1' })
    expect(res).toMatchObject({ rows: 4, truncated: false })
    const buf = Buffer.from(sink.concat())

    // 解析中央目录
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    const count = buf.readUInt16LE(eocd + 10)
    let p = buf.readUInt32LE(eocd + 16)
    const files: Record<string, string> = {}
    for (let i = 0; i < count; i++) {
      expect(buf.readUInt32LE(p)).toBe(0x02014b50)
      const method = buf.readUInt16LE(p + 10)
      const crc = buf.readUInt32LE(p + 16)
      const csize = buf.readUInt32LE(p + 20)
      const usize = buf.readUInt32LE(p + 24)
      const nlen = buf.readUInt16LE(p + 28)
      const off = buf.readUInt32LE(p + 42)
      const name = buf.subarray(p + 46, p + 46 + nlen).toString()
      const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28)
      const raw = buf.subarray(lh, lh + csize)
      const data = method === 8 ? inflateRawSync(raw) : raw
      expect(data.length).toBe(usize)
      expect(crc32(new Uint8Array(data))).toBe(crc)
      files[name] = data.toString('utf8')
      p += 46 + nlen
    }
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml',
    ])
    expect(files['xl/workbook.xml']).toContain('name="Data_1"') // 非法字符被替换
    const sheet = files['xl/worksheets/sheet1.xml']
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">ID</t></is></c>')
    expect(sheet).toContain('<c r="C2"><v>1234.5</v></c>')
    expect(sheet).toContain('=SUM(A1)') // xlsx 中是 inlineStr 文本，不会被当成公式
    expect(sheet).toContain('t="b"><v>1</v>')
    expect(sheet).toContain('<autoFilter ref="A1:C5"/>')
  })
  it('取消：抛出 AbortError，并 abort Sink', async () => {
    const ctrl = new AbortController()
    const sink = new MemorySink()
    async function* src() {
      yield rows
      ctrl.abort()
      yield rows
    }
    await expect(exportTo(sink, { format: 'csv', columns: cols, source: src(), signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(sink.parts.length).toBe(0)
  })
  it('流式：100 万行导出过程中内存里的待写数据不堆积（按批写入）', async () => {
    let maxChunk = 0
    let total = 0
    const sink = new MemorySink()
    const origWrite = sink.write.bind(sink)
    sink.write = async (c) => {
      maxChunk = Math.max(maxChunk, c.length)
      total += c.length
      sink.parts.length = 0 // 模拟落盘后释放
      sink.bytes = 0
      return origWrite(new Uint8Array(0))
    }
    async function* big() {
      for (let b = 0; b < 100; b++) yield Array.from({ length: 10000 }, (_, i) => ({ id: b * 10000 + i, name: `n${i}`, v: i * 1.5 }))
    }
    const res = await exportTo(sink, { format: 'xlsx', columns: cols, source: big() })
    expect(res.rows).toBe(1_000_000)
    expect(maxChunk).toBeLessThan(2 * 1024 * 1024) // 单次写入远小于总量
    expect(total).toBeGreaterThan(5 * 1024 * 1024)
  }, 120_000)
})
