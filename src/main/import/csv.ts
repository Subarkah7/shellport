/**
 * Import host dari CSV. Header wajib (urutan bebas, tidak peka huruf besar/kecil):
 *   hostname (wajib), label, port, username|user, group, tags
 * Delimiter `,` atau `;` (dideteksi dari header). Tag dipisah `;`, `|`, atau spasi.
 * CSV sengaja TIDAK membawa password/private key.
 */

export const CSV_COLUMNS = ['label', 'hostname', 'port', 'username', 'group', 'tags'] as const
export const CSV_TEMPLATE =
  'label,hostname,port,username,group,tags\nweb-prod-1,10.0.0.5,22,deploy,Production,"web prod"\n'

export interface CsvHost {
  row: number
  label: string
  hostname: string
  port: number
  username: string
  group: string | null
  tags: string[]
}

export interface CsvResult {
  hosts: CsvHost[]
  /** Pesan per baris, mis. "Baris 4: hostname kosong". */
  errors: string[]
}

/** Buang BOM UTF-8 (file CSV dari Excel). */
const stripBom = (t: string): string => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t)

/** Parser CSV RFC 4180 (kutip ganda, "" sebagai escape, newline di dalam kutip). */
export function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const src = stripBom(text)
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') {
        quoted = false
      } else {
        field += c
      }
    } else if (c === '"' && field === '') {
      quoted = true
    } else if (c === delimiter) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += c
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''))
}

const HOSTNAME_RE = /^\[?[A-Za-z0-9._:%-]+\]?$/

export function parseHostsCsv(text: string, localUser: string): CsvResult {
  const firstLine = stripBom(text).split(/\r?\n/, 1)[0] ?? ''
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows = parseCsvRows(text, delimiter)
  if (rows.length === 0) return { hosts: [], errors: ['File CSV kosong'] }

  const header = rows[0]!.map((h) => h.trim().toLowerCase())
  const col = (...names: string[]): number => header.findIndex((h) => names.includes(h))
  const idx = {
    label: col('label', 'name', 'nama'),
    hostname: col('hostname', 'host', 'address', 'ip'),
    port: col('port'),
    username: col('username', 'user'),
    group: col('group', 'grup'),
    tags: col('tags', 'tag')
  }
  if (idx.hostname < 0) {
    return { hosts: [], errors: ['Header CSV harus punya kolom "hostname"'] }
  }

  const hosts: CsvHost[] = []
  const errors: string[] = []
  rows.slice(1).forEach((r, i) => {
    const row = i + 2
    const get = (k: number): string => (k >= 0 ? (r[k] ?? '').trim() : '')
    const hostname = get(idx.hostname)
    if (!hostname) return void errors.push(`Baris ${row}: hostname kosong`)
    if (!HOSTNAME_RE.test(hostname))
      return void errors.push(`Baris ${row}: hostname "${hostname}" tidak valid`)
    const portText = get(idx.port)
    const port = portText ? Number(portText) : 22
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return void errors.push(`Baris ${row}: port "${portText}" tidak valid`)
    }
    const label = (get(idx.label) || hostname).slice(0, 100)
    hosts.push({
      row,
      label,
      hostname,
      port,
      username: (get(idx.username) || localUser).slice(0, 100),
      group: get(idx.group) || null,
      tags: [
        ...new Set(
          get(idx.tags)
            .split(/[;|,\s]+/)
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean)
        )
      ].slice(0, 20)
    })
  })
  return { hosts, errors }
}
