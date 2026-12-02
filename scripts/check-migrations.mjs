import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const arguments_ = process.argv.slice(2)
const baseIndex = arguments_.indexOf('--base')
const base = baseIndex >= 0 ? arguments_[baseIndex + 1] : 'origin/main'
if (!base || !/^[A-Za-z0-9_./~^@-]+$/.test(base)) throw new Error('Invalid git base revision')
const range = `${base}...HEAD`
const output = execFileSync('git', ['diff', '--name-status', '--find-renames', range, '--', 'supabase/migrations'], { encoding: 'utf8' }).trim()
const changes = output ? output.split('\n').map((line) => line.split('\t')) : []
const forbidden = changes.filter(([status]) => status.startsWith('D') || status.startsWith('R') || status.startsWith('M'))
if (forbidden.length > 0) {
  console.error('Historical migrations cannot be modified, deleted, or renamed:')
  console.error(forbidden.map((change) => change.join('\t')).join('\n'))
  process.exit(1)
}

const destructive = /\b(?:drop\s+(?:table|column|schema)|truncate\s+(?:table\s+)?|alter\s+(?:table|column)[\s\S]*?\btype\b|delete\s+from|update\s+public\.)/i
for (const change of changes) {
  if (!change[0]?.startsWith('A')) continue
  const file = change[1]
  if (!file?.endsWith('.sql')) continue
  const sql = await readFile(path.resolve(file), 'utf8')
  if (destructive.test(sql) && process.env.MIGRATION_BACKUP_APPROVED !== 'yes') {
    throw new Error(`${file} contains destructive SQL. Provide recent backup proof and set MIGRATION_BACKUP_APPROVED=yes after manual approval.`)
  }
}
console.log(`PASS migration history: ${range} (${changes.length} new migration(s))`)
