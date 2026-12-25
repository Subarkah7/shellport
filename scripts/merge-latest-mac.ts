#!/usr/bin/env node
/**
 * Gabungkan latest-mac.yml dari build arm64 dan x64 (job CI terpisah) menjadi satu feed
 * untuk electron-updater. Tanpa dependensi: format file dari electron-builder sederhana
 * (key top-level + daftar `files`).
 *
 * Pakai (Node ≥ 23.6, type stripping): node scripts/merge-latest-mac.ts out.yml in-arm64.yml in-x64.yml
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

interface Parts {
  head: string[]
  files: string[]
  tail: string[]
}

function split(text: string): Parts {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const head: string[] = []
  const files: string[] = []
  const tail: string[] = []
  let section = 'head'
  for (const line of lines) {
    if (section === 'head' && line === 'files:') {
      section = 'files'
      continue
    }
    if (section === 'files' && line !== '' && !line.startsWith(' ')) section = 'tail'
    if (section === 'head') head.push(line)
    else if (section === 'files') files.push(line)
    else tail.push(line)
  }
  return { head, files: files.filter((l) => l !== ''), tail }
}

/** @param inputs isi file latest-mac.yml */
export function mergeLatestMac(inputs: string[]): string {
  if (inputs.length === 0) throw new Error('no input')
  const parts = inputs.map(split)
  const version = (p: Parts): string | undefined => p.head.find((l) => l.startsWith('version:'))
  const v0 = version(parts[0]!)
  if (!v0) throw new Error('missing version')
  for (const p of parts) {
    if (version(p) !== v0) throw new Error(`version mismatch: ${version(p)} vs ${v0}`)
    if (p.files.length === 0) throw new Error('missing files')
  }
  const files = parts.flatMap((p) => p.files)
  const tail = parts[0]!.tail.join('\n').replace(/\n*$/, '\n')
  return [...parts[0]!.head, 'files:', ...files, tail].join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [out, ...ins] = process.argv.slice(2)
  if (!out || ins.length === 0) {
    console.error('usage: merge-latest-mac.ts out.yml in1.yml [in2.yml ...]')
    process.exit(2)
  }
  writeFileSync(out, mergeLatestMac(ins.map((f) => readFileSync(f, 'utf8'))))
}
