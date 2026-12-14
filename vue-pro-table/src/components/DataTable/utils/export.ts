/**
 * 流式导出：CSV / XLSX。
 *
 * 设计要点
 * - 数据以"批"为单位进入（同步或异步可迭代均可），每批写入后让出主线程，导出 100 万行也不会冻结页面；
 * - 输出写入 Sink：支持 File System Access API 时直接落盘（内存占用与行数无关），否则收集成 Blob 下载；
 * - XLSX 自带一个最小 ZIP 写入器：sheet 数据用 CompressionStream('deflate-raw') 边压缩边写，
 *   使用 data descriptor，因此无需预先知道大小；不支持 CompressionStream 时退化为"缓冲后存储"。
 */

export interface ExportColumn {
  key: string
  title: string
  /** 近似字符宽度，用于 xlsx 列宽 */
  width?: number
  get: (row: any) => unknown
}

export interface Sink {
  write(chunk: Uint8Array): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}

export interface ExportOptions {
  format: 'csv' | 'xlsx'
  columns: ExportColumn[]
  /** 行批次。同步 / 异步可迭代均可 */
  source: Iterable<readonly any[]> | AsyncIterable<readonly any[]>
  total?: number
  sheetName?: string
  /** CSV：对以 = + - @ 开头的文本加 ' 前缀，防止 CSV 注入（默认 true） */
  escapeFormulas?: boolean
  /** CSV：写入 UTF-8 BOM，Excel 打开不乱码（默认 true） */
  bom?: boolean
  signal?: AbortSignal
  onProgress?: (done: number, total?: number) => void
}

export interface ExportResult {
  rows: number
  bytes: number
  truncated: boolean
}

export const XLSX_MAX_DATA_ROWS = 1_048_575
const enc = new TextEncoder()

/** 让出主线程 */
export function yieldMain(): Promise<void> {
  const s = (globalThis as any).scheduler
  if (s && typeof s.yield === 'function') return s.yield()
  return new Promise((r) => setTimeout(r, 0))
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('导出已取消', 'AbortError')
}

/* ============================ Sink 实现 ============================ */
export class MemorySink implements Sink {
  parts: Uint8Array[] = []
  bytes = 0
  closed = false
  async write(chunk: Uint8Array) {
    this.parts.push(chunk)
    this.bytes += chunk.length
  }
  async close() {
    this.closed = true
  }
  async abort() {
    this.parts = []
  }
  concat(): Uint8Array {
    const out = new Uint8Array(this.bytes)
    let o = 0
    for (const p of this.parts) {
      out.set(p, o)
      o += p.length
    }
    return out
  }
}

function blobSink(filename: string, mime: string): Sink {
  const parts: BlobPart[] = []
  return {
    async write(chunk) {
      parts.push(chunk)
    },
    async close() {
      const url = URL.createObjectURL(new Blob(parts, { type: mime }))
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    },
    async abort() {
      parts.length = 0
    },
  }
}

const MIME = {
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

/**
 * 创建落盘 Sink。注意：showSaveFilePicker 需要用户手势，
 * 因此调用方必须在点击事件的同步调用链里最先调用本函数。
 * 用户在选择框里点取消会抛出 AbortError。
 */
export async function createFileSink(filename: string, format: 'csv' | 'xlsx', useFileSystemApi = true): Promise<Sink> {
  const picker = typeof window !== 'undefined' ? (window as any).showSaveFilePicker : undefined
  if (useFileSystemApi && typeof picker === 'function') {
    const handle = await picker({
      suggestedName: filename,
      types: [{ description: format === 'csv' ? 'CSV 文件' : 'Excel 文件', accept: { [MIME[format].split(';')[0]]: [`.${format}`] } }],
    })
    const writable = await handle.createWritable()
    return {
      write: (chunk) => writable.write(chunk),
      close: () => writable.close(),
      abort: () => writable.abort(),
    }
  }
  return blobSink(filename, MIME[format])
}

/* ============================ CSV ============================ */
const NUMERIC = /^[+-]?\d+(\.\d+)?$/

export function csvCell(v: unknown, escapeFormulas: boolean): string {
  if (v === null || v === undefined) return ''
  let s: string
  if (typeof v === 'number') s = Number.isFinite(v) ? String(v) : ''
  else if (typeof v === 'boolean') s = v ? 'true' : 'false'
  else if (v instanceof Date) s = v.toISOString()
  else if (typeof v === 'object') s = JSON.stringify(v)
  else s = String(v)
  if (escapeFormulas && typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !NUMERIC.test(s)) s = `'${s}`
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

async function writeCsv(sink: Sink, opt: ExportOptions): Promise<ExportResult> {
  const esc = opt.escapeFormulas !== false
  let bytes = 0
  const put = async (s: string) => {
    const b = enc.encode(s)
    bytes += b.length
    await sink.write(b)
  }
  if (opt.bom !== false) await put('\uFEFF')
  await put(opt.columns.map((c) => csvCell(c.title, false)).join(',') + '\r\n')

  let rows = 0
  for await (const batch of opt.source as AsyncIterable<readonly any[]>) {
    throwIfAborted(opt.signal)
    let s = ''
    for (let i = 0; i < batch.length; i++) {
      const row = batch[i]
      let line = ''
      for (let c = 0; c < opt.columns.length; c++) {
        if (c) line += ','
        line += csvCell(opt.columns[c].get(row), esc)
      }
      s += line + '\r\n'
    }
    rows += batch.length
    if (s) await put(s)
    opt.onProgress?.(rows, opt.total)
    await yieldMain()
  }
  return { rows, bytes, truncated: false }
}

/* ============================ ZIP 写入器 ============================ */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(buf: Uint8Array, prev = 0): number {
  let c = prev ^ 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

interface ZipEntry {
  name: Uint8Array
  crc: number
  csize: number
  usize: number
  offset: number
  method: number
  flags: number
}

export class ZipWriter {
  private offset = 0
  private entries: ZipEntry[] = []
  private dosTime: number
  private dosDate: number
  constructor(private sink: Sink) {
    const d = new Date()
    this.dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
    this.dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  }

  private async raw(b: Uint8Array) {
    await this.sink.write(b)
    this.offset += b.length
  }

  private localHeader(name: Uint8Array, flags: number, method: number, crc: number, csize: number, usize: number) {
    const b = new Uint8Array(30 + name.length)
    const v = new DataView(b.buffer)
    v.setUint32(0, 0x04034b50, true)
    v.setUint16(4, 20, true)
    v.setUint16(6, flags, true)
    v.setUint16(8, method, true)
    v.setUint16(10, this.dosTime, true)
    v.setUint16(12, this.dosDate, true)
    v.setUint32(14, crc, true)
    v.setUint32(18, csize, true)
    v.setUint32(22, usize, true)
    v.setUint16(26, name.length, true)
    v.setUint16(28, 0, true)
    b.set(name, 30)
    return b
  }

  /** 已知全部内容的小文件：STORE，无需 data descriptor */
  async addStored(name: string, data: Uint8Array) {
    const n = enc.encode(name)
    const crc = crc32(data)
    const entry: ZipEntry = { name: n, crc, csize: data.length, usize: data.length, offset: this.offset, method: 0, flags: 0x0800 }
    this.entries.push(entry)
    await this.raw(this.localHeader(n, 0x0800, 0, crc, data.length, data.length))
    await this.raw(data)
  }

  /** 流式文件：DEFLATE + data descriptor（不预知大小） */
  async addStream(name: string, source: AsyncIterable<Uint8Array>) {
    if (typeof CompressionStream === 'undefined') {
      // 退化：缓冲后 STORE
      const chunks: Uint8Array[] = []
      let len = 0
      for await (const c of source) {
        chunks.push(c)
        len += c.length
      }
      const all = new Uint8Array(len)
      let o = 0
      for (const c of chunks) {
        all.set(c, o)
        o += c.length
      }
      return this.addStored(name, all)
    }

    const n = enc.encode(name)
    const flags = 0x0800 | 0x0008
    const entry: ZipEntry = { name: n, crc: 0, csize: 0, usize: 0, offset: this.offset, method: 8, flags }
    await this.raw(this.localHeader(n, flags, 8, 0, 0, 0))

    const cs = new CompressionStream('deflate-raw')
    const writer = cs.writable.getWriter()
    let crc = 0
    let usize = 0
    const pump = (async () => {
      try {
        for await (const chunk of source) {
          crc = crc32(chunk, crc)
          usize += chunk.length
          await writer.write(chunk as any)
        }
        await writer.close()
      } catch (e) {
        await writer.abort(e).catch(() => {})
        throw e
      }
    })()

    const reader = cs.readable.getReader()
    let csize = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        csize += value.length
        await this.raw(value)
      }
    } finally {
      await pump
    }

    const d = new Uint8Array(16)
    const v = new DataView(d.buffer)
    v.setUint32(0, 0x08074b50, true)
    v.setUint32(4, crc, true)
    v.setUint32(8, csize, true)
    v.setUint32(12, usize, true)
    await this.raw(d)
    Object.assign(entry, { crc, csize, usize })
    this.entries.push(entry)
  }

  async finish() {
    const start = this.offset
    for (const e of this.entries) {
      const b = new Uint8Array(46 + e.name.length)
      const v = new DataView(b.buffer)
      v.setUint32(0, 0x02014b50, true)
      v.setUint16(4, 20, true)
      v.setUint16(6, 20, true)
      v.setUint16(8, e.flags, true)
      v.setUint16(10, e.method, true)
      v.setUint16(12, this.dosTime, true)
      v.setUint16(14, this.dosDate, true)
      v.setUint32(16, e.crc, true)
      v.setUint32(20, e.csize, true)
      v.setUint32(24, e.usize, true)
      v.setUint16(28, e.name.length, true)
      v.setUint32(42, e.offset, true)
      b.set(e.name, 46)
      await this.raw(b)
    }
    const size = this.offset - start
    const end = new Uint8Array(22)
    const v = new DataView(end.buffer)
    v.setUint32(0, 0x06054b50, true)
    v.setUint16(8, this.entries.length, true)
    v.setUint16(10, this.entries.length, true)
    v.setUint32(12, size, true)
    v.setUint32(16, start, true)
    await this.raw(end)
  }

  get bytesWritten() {
    return this.offset
  }
}

/* ============================ XLSX ============================ */
// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g
const xmlEscape = (s: string) =>
  s.replace(XML_BAD, '').replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'))

export function colName(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

function xlsxCell(ref: string, v: unknown, style = 0): string {
  if (v === null || v === undefined || v === '') return ''
  const s = style ? ` s="${style}"` : ''
  if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : ''
  if (typeof v === 'boolean') return `<c r="${ref}"${s} t="b"><v>${v ? 1 : 0}</v></c>`
  const str = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(str.slice(0, 32767))}</t></is></c>`
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'

async function writeXlsx(sink: Sink, opt: ExportOptions): Promise<ExportResult> {
  const cols = opt.columns
  const letters = cols.map((_, i) => colName(i))
  const sheetName = xmlEscape((opt.sheetName ?? 'Sheet1').replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet1')
  const state = { rows: 0, truncated: false }

  async function* sheet(): AsyncGenerator<Uint8Array> {
    let head =
      `${XML_HEAD}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0">` +
      `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="15"/><cols>`
    cols.forEach((c, i) => {
      head += `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(8, c.width ?? 14))}" customWidth="1"/>`
    })
    head += '</cols><sheetData>'
    let hr = '<row r="1">'
    cols.forEach((c, i) => (hr += xlsxCell(`${letters[i]}1`, c.title, 1)))
    hr += '</row>'
    yield enc.encode(head + hr)

    let r = 1
    outer: for await (const batch of opt.source as AsyncIterable<readonly any[]>) {
      throwIfAborted(opt.signal)
      let s = ''
      for (let i = 0; i < batch.length; i++) {
        if (r - 1 >= XLSX_MAX_DATA_ROWS) {
          state.truncated = true
          if (s) yield enc.encode(s)
          break outer
        }
        r++
        const row = batch[i]
        let line = `<row r="${r}">`
        for (let c = 0; c < cols.length; c++) line += xlsxCell(`${letters[c]}${r}`, cols[c].get(row))
        s += line + '</row>'
        state.rows++
      }
      if (s) yield enc.encode(s)
      opt.onProgress?.(state.rows, opt.total)
      await yieldMain()
    }
    yield enc.encode(`</sheetData><autoFilter ref="A1:${letters[cols.length - 1]}${Math.max(1, r)}"/></worksheet>`)
  }

  const zip = new ZipWriter(sink)
  const text = (s: string) => enc.encode(XML_HEAD + s)
  await zip.addStored(
    '[Content_Types].xml',
    text(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    ),
  )
  await zip.addStored(
    '_rels/.rels',
    text(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ),
  )
  await zip.addStored(
    'xl/workbook.xml',
    text(
      `<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
  )
  await zip.addStored(
    'xl/_rels/workbook.xml.rels',
    text(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    ),
  )
  await zip.addStored(
    'xl/styles.xml',
    text(
      `<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>` +
        '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    ),
  )
  await zip.addStream('xl/worksheets/sheet1.xml', sheet())
  await zip.finish()
  return { rows: state.rows, bytes: zip.bytesWritten, truncated: state.truncated }
}

/* ============================ 入口 ============================ */
/** 把数据写入给定 Sink（可测试）。失败 / 取消时会 abort Sink */
export async function exportTo(sink: Sink, opt: ExportOptions): Promise<ExportResult> {
  try {
    throwIfAborted(opt.signal)
    const res = opt.format === 'csv' ? await writeCsv(sink, opt) : await writeXlsx(sink, opt)
    await sink.close()
    return res
  } catch (e) {
    await sink.abort().catch(() => {})
    throw e
  }
}

export const defaultFilename = (base: string, format: 'csv' | 'xlsx') => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${base}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${format}`
}

/** 批量切片辅助 */
export function* chunked<T>(list: ArrayLike<T>, size: number): Generator<T[]> {
  for (let i = 0; i < list.length; i += size) {
    const out: T[] = []
    for (let j = i; j < Math.min(list.length, i + size); j++) out.push(list[j])
    yield out
  }
}
