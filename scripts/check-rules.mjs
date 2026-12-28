// Menegakkan aturan AGENTS.md yang tidak bisa dicek TypeScript.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const rules = [
  [/<select\b/, 'elemen <select> native'],
  [/type=["'{]+(checkbox|radio|date|time|datetime-local|month)\b/, 'input native terlarang'],
  [/\b(window\.)?(alert|confirm|prompt)\(/, 'dialog bawaan browser'],
  [/https?:\/\/[^\s'"`]*(cdn|googleapis|gstatic|unpkg|jsdelivr|cloudflare)/, 'aset dari CDN'],
  [/\stitle=\{?["'`][^>]*<\/button/, 'tooltip bawaan browser'],
  [/\.(mp3|wav|ogg)\b/, 'file audio eksternal'],
]
const hex = /#[0-9a-fA-F]{6}\b/
let bad = 0
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = join(d, e.name)
    if (e.isDirectory()) return walk(p)
    if (!/\.(tsx?|css)$/.test(p)) return
    readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
      for (const [re, why] of rules) if (re.test(line)) report(p, i, why)
      if (hex.test(line) && !p.includes('tokens')) report(p, i, 'warna hex di luar tokens/')
    })
  })
const report = (p, i, why) => {
  bad++
  console.error(`${p}:${i + 1} ${why}`)
}
walk('src')
if (bad) process.exit(1)
console.log('Aturan UI: tidak ada pelanggaran')
