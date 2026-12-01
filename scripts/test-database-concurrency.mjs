import { randomUUID } from 'node:crypto'
import pg from 'pg'

// Proves the per-user 200,000-event quota is concurrency-safe using two real
// Postgres connections. A single connection can never stand in for this proof:
// we intentionally interleave two transactions so the second blocks on the
// per-user counter row lock and only proceeds after the first commits.
//
// Every client uses statement/lock/idle-in-transaction timeouts so a stuck
// path fails instead of hanging, and all connections are closed with
// allSettled on every exit path.

const dbUrl = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const userId = '99999999-9999-9999-9999-999999999999'
const hash = 'a'.repeat(64)

function makeClient() {
  return new pg.Client({
    connectionString: dbUrl,
    options: '-c statement_timeout=10000 -c lock_timeout=10000 -c idle_in_transaction_session_timeout=15000',
  })
}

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

async function assertCounts(client, label, expected) {
  const { rows } = await client.query(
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

async function main() {
  const clients = []
  const owner = makeClient()
  clients.push(owner)

  try {
    await owner.connect()

    const connA = makeClient()
    const connB = makeClient()
    clients.push(connA, connB)

    await owner.query('insert into auth.users (id) values ($1) on conflict (id) do nothing', [userId])
    await owner.query('delete from public.study_events where user_id = $1', [userId])
    await owner.query(
      'insert into public.user_event_quotas (user_id, used) values ($1, 0) ' +
        'on conflict (user_id) do update set used = 0',
      [userId],
    )

    await Promise.all([connA.connect(), connB.connect()])

    // Two overlapping transactions, disjoint event sets.
    const rounds = 25
    await connA.query('begin')
    await connB.query('begin')

    const aEvents = Array.from({ length: rounds }, () => randomUUID())
    for (const eventId of aEvents) {
      await connA.query(favoriteInsert(eventId))
    }

    // connB's first insert blocks on the per-user counter lock until connA
    // commits. Do not await it before committing connA.
    const bFirst = randomUUID()
    const bEvents = [bFirst, ...Array.from({ length: rounds - 1 }, () => randomUUID())]
    const blocked = connB.query(favoriteInsert(bFirst))

    await connA.query('commit')
    await blocked

    for (const eventId of bEvents.slice(1)) {
      await connB.query(favoriteInsert(eventId))
    }
    await connB.query('commit')

    await assertCounts(owner, 'two overlapping connections', rounds * 2)

    // A duplicate event_id racing across two connections must count exactly once.
    await connA.query('begin')
    await connB.query('begin')

    const duplicateEventId = randomUUID()
    await connA.query(favoriteInsert(duplicateEventId))
    const blockedDuplicate = connB.query(favoriteInsert(duplicateEventId))

    await connA.query('commit')
    await blockedDuplicate
    await connB.query('commit')

    await assertCounts(owner, 'concurrent duplicate counted once', rounds * 2 + 1)

    console.log('\nConcurrency quota proof passed with two real connections')
  } finally {
    await Promise.allSettled(clients.map((client) => client.end()))
  }
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}