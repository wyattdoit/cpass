import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { canonicalJson } from '../src/domain/canonical.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const required = ['index.html', 'sw.js', 'content/manifest.json']

await writeFile(path.join(dist, '.nojekyll'), '')
await Promise.all(required.map((file) => access(path.join(dist, file))))
const html = await readFile(path.join(dist, 'index.html'), 'utf8')
if (/(?:src|href)="\/(?!\/)/.test(html)) throw new Error('dist/index.html contains root-absolute asset URLs')
if (html.includes('/cpass/')) throw new Error('dist/index.html hardcodes the repository name')
const manifest = JSON.parse(await readFile(path.join(dist, 'content/manifest.json'), 'utf8'))
const homeSummary = JSON.parse(await readFile(path.join(dist, 'content', 'home-summary.json'), 'utf8'))
deepStrictEqual(homeSummary, { totals: manifest.totals, subjects: manifest.subjects, exams: manifest.exams.slice(0, 3) })
const releaseDirectory = path.join(dist, 'content', 'releases', manifest.release)
const [bankJson, archivedManifestJson] = await Promise.all([
  readFile(path.join(releaseDirectory, manifest.files.bank), 'utf8'),
  readFile(path.join(releaseDirectory, 'manifest.json'), 'utf8'),
])
const { release, ...bankCore } = JSON.parse(bankJson)
strictEqual(release, manifest.release)
strictEqual(createHash('sha256').update(canonicalJson(bankCore)).digest('hex'), release)
strictEqual(bankCore.questions.length, manifest.totals.questions)
deepStrictEqual(JSON.parse(archivedManifestJson), manifest)
console.log(`PASS dist smoke: ${manifest.release} (${manifest.totals.questions} questions)`)
