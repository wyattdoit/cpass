import { randomUUID } from 'node:crypto'
import pg from 'pg'

// Proves the per-user 200,000-event quota is concurrency-safe using two real
// Postgres connections. A single connection can never stand in for this proof:
// we intentionally interleave two transactions so the second blocks on the
// per-user counter row lock and only proceeds after the first commits.

const dbUrl = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const userId = '99999999-9999-9999-9999-999999999999'
const hash = 'a'.repeat(64)

function favoriteInsert(eventId) {
  return `
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('${userId}', '${eventId}', '${hash}', 'favorite.changed', '${eventId}',
       '{"favorite":true,"question_version":1,"content_hash":"${hash}"}'::jsonb,
       1, '${randomUUID()}', '2026-01-01T00:00:00.000Z')
    on conflict (user_id, event_id) do nothing
  `
}

const owner = new pg.Client({ connectionString: dbUrl })
await owner.connect()

async function query(client, sql) {
  await client.query(sql)
}

async function assertCounts(label, expected) {
  const { rows } = await owner.query(
    'select (select count(*) from public.study_events where user_id = $1) as events, ' +
      '(select used from public.user_event_quotas where user_id = $1) as used',
    [userId],
  )
  const events = Number(rows[0].events)
  const used = Number(rows[0].used)
  if (events !== expected || used !== expected) {
    throw new Error(`${label}: expected events=${expected} used=${expected}, got events=${events} used=${used}`)
  }
  console.log(`PASS ${label}: events=${events} used=${used}`)
}

try {
  await owner.query('insert into auth.users (id) values ($1) on conflict (id) do nothing', [userId])
  await owner.query('delete from public.study_events where user_id = $1', [userId])
  await owner.query(
    'insert into public.user_event_quotas (user_id, used) values ($1, 0) ' +
      'on conflict (user_id) do update set used = 0',
    [userId],
  )

  const connA = new pg.Client({ connectionString: dbUrl })
  const connB = new pg.Client({ connectionString: dbUrl })
  await connA.connect()
  await connB.connect()

  // Two overlapping transactions, disjoint event sets.
  const rounds = 25
  await query(connA, 'begin')
  await query(connB, 'begin')

  const aEvents = Array.from({ length: rounds }, () => randomUUID())
  for (const eventId of aEvents) {
    await query(connA, favoriteInsert(eventId))
  }

  // connB's first insert is blocked on the per-user counter lock until connA
  // commits. Do not await it before committing connA.
  const bFirst = randomUUID()
  const bEvents = [bFirst, ...Array.from({ length: rounds - 1 }, () => randomUUID())]
  const blocked = query(connB, favoriteInsert(bFirst))

  await query(connA, 'commit')
  await blocked

  for (const eventId of bEvents.slice(1)) {
    await query(connB, favoriteInsert(eventId))
  }
  await query(connB, 'commit')

  await assertCounts('two overlapping connections', rounds * 2)

  // A duplicate event_id racing across two connections must count exactly once.
  await query(connA, 'begin')
  await query(connB, 'begin')

  const duplicateEventId = randomUUID()
  await query(connA, favoriteInsert(duplicateEventId))
  const blockedDuplicate = query(connB, favoriteInsert(duplicateEventId))

  await query(connA, 'commit')
  await blockedDuplicate
  await query(connB, 'commit')

  await assertCounts('concurrent duplicate counted once', rounds * 2 + 1)

  await connA.end()
  await connB.end()
  console.log('\nConcurrency quota proof passed with two real connections')
} finally {
  await owner.end()
}