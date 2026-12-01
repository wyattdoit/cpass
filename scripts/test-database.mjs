import { execFileSync, spawnSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { redactSecrets } from './log-redaction.mjs'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dirname, '..')
const supabaseDir = path.join(root, 'supabase')
const testsDir = path.join(supabaseDir, 'tests')

// The local Postgres container name is deterministic from `project_id` in
// supabase/config.toml. Tests run each statement through real psql (one
// statement at a time), so `SET LOCAL ROLE` is scoped per statement and the
// fixtures always run as `postgres` before switching to authenticated/anon.
const dbContainer = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_cpa-learning-space'

function runSilent(command, args, successMessage) {
  const result = spawnSync(command, args, { cwd: root, env: process.env, encoding: 'utf8' })
  if (result.status !== 0) {
    // Never echo captured CLI output on failure: it may contain local demo
    // keys. Preserve only the fixed command and exit code as a safe diagnostic.
    const error = new Error(`Command failed (${result.status}): ${command} ${args.join(' ')}`)
    error.code = result.status
    throw error
  }
  console.log(successMessage)
}

function runSqlFile(sql) {
  try {
    execFileSync(
      'docker',
      ['exec', '-i', dbContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
      { input: sql, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
    )
    return { ok: true, output: '' }
  } catch (error) {
    return {
      ok: false,
      output: redactSecrets(`${error.stdout ?? ''}${error.stderr ?? ''}`).trim(),
    }
  }
}

function verifySupabaseAdminDefaults() {
  const password = process.env.SUPABASE_ADMIN_PASSWORD ?? 'postgres'
  const sql = [
    'alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated;',
    'alter default privileges for role supabase_admin in schema public revoke all on sequences from anon, authenticated;',
    'alter default privileges for role supabase_admin in schema public revoke all on functions from anon, authenticated;',
    'create table public._probe_supabase_admin_defaults (id int);',
    `do $$
     declare
       leaked boolean;
     begin
       leaked := has_table_privilege('authenticated', 'public._probe_supabase_admin_defaults', 'SELECT')
              or has_table_privilege('anon', 'public._probe_supabase_admin_defaults', 'SELECT');
       if leaked then
         raise exception 'supabase_admin probe: anon/authenticated inherited default privileges';
       end if;
     end $$;`,
    'drop table public._probe_supabase_admin_defaults;',
  ].join('\n')
  try {
    execFileSync(
      'docker',
      ['exec', '-i', '-e', `PGPASSWORD=${password}`, dbContainer, 'psql', '-U', 'supabase_admin', '-h', '127.0.0.1', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
      { input: sql, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
    )
  } catch (error) {
    throw new Error('supabase_admin default-privileges probe failed')
  }
  console.log('supabase_admin default privileges verified')
}

// 1. Start the local Supabase stack. Requires Docker and the CLI devDependency.
runSilent('npx', ['supabase', 'start'], 'Local Supabase stack ready')

// 2. Reset reapplies every migration from scratch and skips the seed.
runSilent('npx', ['supabase', 'db', 'reset', '--no-seed'], 'Local database reset to migrations')

// 2b. Verify supabase_admin's default privileges the same way, using a real
//     supabase_admin connection (not the postgres migration role).
verifySupabaseAdminDefaults()

// 3. Run every real-SQL test file.
const files = (await readdir(testsDir)).filter((name) => name.endsWith('.sql')).sort()
let failures = 0
for (const file of files) {
  const sql = await readFile(path.join(testsDir, file), 'utf8')
  const result = runSqlFile(sql)
  if (result.ok) {
    console.log(`PASS ${file}`)
  } else {
    failures += 1
    console.error(`FAIL ${file}`)
    console.error(result.output)
  }
}

// 4. Prove the 200,000-event quota is concurrency-safe with two real Postgres
//    connections (a single connection must never stand in for this proof).
if (failures === 0) {
  const result = spawnSync(process.execPath, [path.join(dirname, 'test-database-concurrency.mjs')], {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
    timeout: 60_000,
  })
  if (result.status !== 0) {
    failures += 1
    console.error('FAIL scripts/test-database-concurrency.mjs')
    console.error(redactSecrets(`${result.stdout ?? ''}\n${result.stderr ?? ''}`).trim())
  } else if (result.stdout) {
    console.log(result.stdout.trimEnd())
  }
}

if (failures > 0) {
  console.error(`\n${failures} database test file(s) failed`)
  process.exit(1)
}

console.log('\nAll database tests passed')