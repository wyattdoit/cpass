-- Real RLS / constraint tests for the initial study event store.
--
-- The runner executes this file against a freshly reset local Supabase Postgres
-- and connects as the `postgres` superuser only for fixture setup. Every RLS and
-- privilege assertion below explicitly switches to the real `authenticated` or
-- `anon` role before issuing the query under test.
--
-- Each test is a DO block. It raises `TEST FAILED: <name>` on a wrong outcome;
-- expected rejections are caught inside PL/pgSQL so the whole file can keep
-- reporting through the run.

-- Fixed test identities.
--   alice  : allowed member
--   bob    : allowed member
--   nobody : authenticated but NOT in the allow-list
--   quota  : allowed member used for the quota boundary test
--   removed: member removed from the allow-list mid-test

insert into auth.users (id)
values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555')
on conflict (id) do nothing;

insert into public.allowed_users (user_id)
values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444')
on conflict (user_id) do nothing;

-- Negative tests must match a target SQLSTATE (or an allowed set), never accept
-- any thrown error. Grants are explicit because this helper is created after
-- the migration revoked default function privileges for future postgres objects.
create or replace function public.t_assert_sqlstate(actual text, expected text[], label text)
returns void
language plpgsql
security invoker
as $$
begin
  if actual is null or not (actual = any(expected)) then
    raise exception 'TEST FAILED: % SQLSTATE is % (expected %)', label, coalesce(actual, '<null>'), array_to_string(expected, ',');
  end if;
end;
$$;

grant execute on function public.t_assert_sqlstate(text, text[], text) to authenticated, anon;

-- ---------------------------------------------------------------------------
-- 1. An allowed member can insert and read their own immutable event.
-- ---------------------------------------------------------------------------
do $$
declare
  seen integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    ('11111111-1111-1111-1111-111111111111',
     '00000000-0000-4000-8000-000000000001',
     repeat('a', 64),
     'favorite.changed',
     '00000000-0000-4000-8000-0000000000a1',
     jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
     1,
     '00000000-0000-4000-8000-0000000000d1',
     '2026-01-01T00:00:00.000Z');

  select count(*) into seen
  from public.study_events
  where user_id = '11111111-1111-1111-1111-111111111111'
    and event_id = '00000000-0000-4000-8000-000000000001';
  if seen <> 1 then
    raise exception 'TEST FAILED: allowed member select own event';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The second allowed member is isolated in both directions.
-- ---------------------------------------------------------------------------
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
  execute 'set local role authenticated';

  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    ('22222222-2222-2222-2222-222222222222',
     '00000000-0000-4000-8000-000000000003',
     repeat('b', 64),
     'favorite.changed',
     '00000000-0000-4000-8000-0000000000a3',
     jsonb_build_object('favorite', false, 'question_version', 2, 'content_hash', repeat('b', 64)),
     1,
     '00000000-0000-4000-8000-0000000000d3',
     '2026-01-01T00:00:01.000Z');
end $$;

do $$
declare
  leaked integer;
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  -- Alice must not see Bob's event.
  select count(*) into leaked
  from public.study_events
  where user_id = '22222222-2222-2222-2222-222222222222'
    and event_id = '00000000-0000-4000-8000-000000000003';
  if leaked <> 0 then
    raise exception 'TEST FAILED: alice read bob event';
  end if;

  -- Alice must not be able to insert into Bob's namespace.
  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('22222222-2222-2222-2222-222222222222',
       '00000000-0000-4000-8000-000000000004',
       repeat('c', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000a4',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('c', 64)),
       1,
       '00000000-0000-4000-8000-0000000000d4',
       '2026-01-01T00:00:02.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;

  if not rejected then
    raise exception 'TEST FAILED: alice inserted into bob namespace';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Authenticated user NOT in the allow-list is denied.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
  leaked integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
  execute 'set local role authenticated';

  select count(*) into leaked from public.study_events;
  if leaked <> 0 then
    raise exception 'TEST FAILED: unlisted user read events';
  end if;

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('33333333-3333-3333-3333-333333333333',
       '00000000-0000-4000-8000-000000000005',
       repeat('d', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000a5',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('d', 64)),
       1,
       '00000000-0000-4000-8000-0000000000d5',
       '2026-01-01T00:00:03.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;

  if not rejected then
    raise exception 'TEST FAILED: unlisted user inserted event';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. The anonymous role has no access to business tables.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';

  begin
    perform * from public.study_events;
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: anon read study_events';
  end if;

  rejected := false;
  begin
    perform * from public.allowed_users;
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: anon read allowed_users';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Authenticated members cannot UPDATE or DELETE events.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected_update boolean := false;
  rejected_delete boolean := false;
  update_state text;
  delete_state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    update public.study_events set payload = jsonb_build_object('favorite', false, 'question_version', 1, 'content_hash', repeat('a', 64))
    where user_id = '11111111-1111-1111-1111-111111111111'
      and event_id = '00000000-0000-4000-8000-000000000001';
  exception when others then
    rejected_update := true;
    update_state := sqlstate;
  end;
  if not rejected_update then
    raise exception 'TEST FAILED: member updated event';
  end if;
  if update_state <> '42501' then
    raise exception 'TEST FAILED: update rejection SQLSTATE is % (expected 42501)', update_state;
  end if;

  begin
    delete from public.study_events
    where user_id = '11111111-1111-1111-1111-111111111111'
      and event_id = '00000000-0000-4000-8000-000000000001';
  exception when others then
    rejected_delete := true;
    delete_state := sqlstate;
  end;
  if not rejected_delete then
    raise exception 'TEST FAILED: member deleted event';
  end if;
  if delete_state <> '42501' then
    raise exception 'TEST FAILED: delete rejection SQLSTATE is % (expected 42501)', delete_state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Members cannot explicitly write the database-generated server_at column.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at, server_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000006',
       repeat('e', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000a6',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('e', 64)),
       1,
       '00000000-0000-4000-8000-0000000000d6',
       '2026-01-01T00:00:04.000Z',
       now());
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: member explicitly wrote server_at';
  end if;
  if state <> '42501' then
    raise exception 'TEST FAILED: server_at write rejection SQLSTATE is % (expected 42501)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Invalid event type is rejected by the database constraint.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000007',
       repeat('f', 64),
       'bogus.event',
       '00000000-0000-4000-8000-0000000000a7',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('f', 64)),
       1,
       '00000000-0000-4000-8000-0000000000d7',
       '2026-01-01T00:00:05.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: invalid event_type accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Invalid schema version is rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000008',
       repeat('ab', 32),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000a8',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('ab', 32)),
       0,
       '00000000-0000-4000-8000-0000000000d8',
       '2026-01-01T00:00:06.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: invalid schema_version accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Unknown payload fields are rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000009',
       repeat('a', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000a9',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64), 'extra', true),
       1,
       '00000000-0000-4000-8000-0000000000d9',
       '2026-01-01T00:00:07.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: unknown payload field accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Answer variant must match the declared question type.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000010',
       repeat('a', 64),
       'attempt.submitted',
       '00000000-0000-4000-8000-0000000000aa',
       jsonb_build_object(
         'attempt_id', '00000000-0000-4000-8000-000000000010',
         'question_version', 1,
         'content_hash', repeat('a', 64),
         'subject_id', 'accounting',
         'chapter_id', '00000000-0000-4000-8000-0000000000ab',
         'question_type', 'single_choice',
         'max_score', 2,
         'session_id', null,
         'mode', 'practice',
         'answer', jsonb_build_object('selected_options', jsonb_build_array('A', 'B')),
         'correct', false,
         'score', 0,
         'duration_ms', 100),
       1,
       '00000000-0000-4000-8000-0000000000da',
       '2026-01-01T00:00:08.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: mismatched answer variant accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Self-score must not exceed max_score.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000011',
       repeat('a', 64),
       'attempt.self_graded',
       '00000000-0000-4000-8000-0000000000ac',
       jsonb_build_object(
         'attempt_id', '00000000-0000-4000-8000-0000000000ad',
         'self_score', 6,
         'max_score', 5,
         'rubric_results', jsonb_build_array()),
       1,
       '00000000-0000-4000-8000-0000000000db',
       '2026-01-01T00:00:09.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: self_score above max_score accepted';
  end if;
  if state <> '23514' then
    raise exception 'TEST FAILED: self_score rejection SQLSTATE is % (expected 23514)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 12. Rubric total must not exceed max_score.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000012',
       repeat('a', 64),
       'attempt.self_graded',
       '00000000-0000-4000-8000-0000000000ae',
       jsonb_build_object(
         'attempt_id', '00000000-0000-4000-8000-0000000000af',
         'self_score', 0,
         'max_score', 10,
         'rubric_results', jsonb_build_array(
           jsonb_build_object('rubric_id', 'r1', 'score', 7),
           jsonb_build_object('rubric_id', 'r2', 'score', 4))),
       1,
       '00000000-0000-4000-8000-0000000000dc',
       '2026-01-01T00:00:10.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: rubric total above max_score accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 13. Duplicate rubric IDs are rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000013',
       repeat('a', 64),
       'attempt.self_graded',
       '00000000-0000-4000-8000-0000000000b0',
       jsonb_build_object(
         'attempt_id', '00000000-0000-4000-8000-0000000000b1',
         'self_score', 2,
         'max_score', 10,
         'rubric_results', jsonb_build_array(
           jsonb_build_object('rubric_id', 'r1', 'score', 1),
           jsonb_build_object('rubric_id', 'r1', 'score', 1))),
       1,
       '00000000-0000-4000-8000-0000000000dd',
       '2026-01-01T00:00:11.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: duplicate rubric id accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 14. Duplicate question IDs inside a session are rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000014',
       repeat('a', 64),
       'session.checkpointed',
       '00000000-0000-4000-8000-0000000000b2',
       jsonb_build_object(
         'bank_release', repeat('a', 64),
         'subject_id', 'accounting',
         'position', 0,
         'mode', 'practice',
         'exam_id', null,
         'config_version', null,
         'questions', jsonb_build_array(
           jsonb_build_object('question_id', '00000000-0000-4000-8000-0000000000b3', 'version', 1, 'content_hash', repeat('a', 64), 'duration_ms', 0, 'draft', null),
           jsonb_build_object('question_id', '00000000-0000-4000-8000-0000000000b3', 'version', 1, 'content_hash', repeat('a', 64), 'duration_ms', 0, 'draft', null)),
         'checkpoint_client_at', '2026-01-01T00:00:00.000Z',
         'remaining_ms', 0),
       1,
       '00000000-0000-4000-8000-0000000000de',
       '2026-01-01T00:00:12.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: duplicate question id accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 15. Incomplete final answers are rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000015',
       repeat('a', 64),
       'session.finalized',
       '00000000-0000-4000-8000-0000000000b4',
       jsonb_build_object(
         'bank_release', repeat('a', 64),
         'subject_id', 'accounting',
         'position', 0,
         'mode', 'practice',
         'exam_id', null,
         'config_version', null,
         'questions', jsonb_build_array(
           jsonb_build_object('question_id', '00000000-0000-4000-8000-0000000000b5', 'version', 1, 'content_hash', repeat('a', 64), 'duration_ms', 0,
             'answer', jsonb_build_object('status', 'answered', 'attempt_id', '00000000-0000-4000-8000-0000000000b6'))),
         'final_reason', 'manual',
         'final_at', '2026-01-01T00:00:00.000Z'),
       1,
       '00000000-0000-4000-8000-0000000000df',
       '2026-01-01T00:00:13.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: incomplete final answer accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 16. Invalid session configuration is rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000016',
       repeat('a', 64),
       'session.checkpointed',
       '00000000-0000-4000-8000-0000000000b7',
       jsonb_build_object(
         'bank_release', repeat('a', 64),
         'subject_id', 'accounting',
         'position', 0,
         'mode', 'exam',
         'exam_id', null,
         'config_version', null,
         'questions', jsonb_build_array(
           jsonb_build_object('question_id', '00000000-0000-4000-8000-0000000000b8', 'version', 1, 'content_hash', repeat('a', 64), 'duration_ms', 0, 'draft', null)),
         'checkpoint_client_at', '2026-01-01T00:00:00.000Z',
         'remaining_ms', 0),
       1,
       '00000000-0000-4000-8000-0000000000e0',
       '2026-01-01T00:00:14.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: invalid session config accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 17. Subjective answers longer than 5000 code points are rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000017',
       repeat('a', 64),
       'attempt.submitted',
       '00000000-0000-4000-8000-0000000000b9',
       jsonb_build_object(
         'attempt_id', '00000000-0000-4000-8000-000000000017',
         'question_version', 1,
         'content_hash', repeat('a', 64),
         'subject_id', 'accounting',
         'chapter_id', '00000000-0000-4000-8000-0000000000ba',
         'question_type', 'subjective',
         'max_score', 10,
         'session_id', null,
         'mode', 'practice',
         'answer', jsonb_build_object('text', repeat('好', 5001)),
         'correct', null,
         'score', 0,
         'duration_ms', 100),
       1,
       '00000000-0000-4000-8000-0000000000e1',
       '2026-01-01T00:00:15.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: 5001-code-point answer accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 18. Sessions with more than 100 questions are rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  questions jsonb := '[]'::jsonb;
  i integer;
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  for i in 1..101 loop
    questions := questions || jsonb_build_array(
      jsonb_build_object(
        'question_id', ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
        'version', 1,
        'content_hash', repeat('a', 64),
        'duration_ms', 0,
        'draft', null));
  end loop;

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000018',
       repeat('a', 64),
       'session.checkpointed',
       '00000000-0000-4000-8000-0000000000bb',
       jsonb_build_object(
         'bank_release', repeat('a', 64),
         'subject_id', 'accounting',
         'position', 0,
         'mode', 'practice',
         'exam_id', null,
         'config_version', null,
         'questions', questions,
         'checkpoint_client_at', '2026-01-01T00:00:00.000Z',
         'remaining_ms', 0),
       1,
       '00000000-0000-4000-8000-0000000000e2',
       '2026-01-01T00:00:16.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: 101-question session accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 19. Events over 4 MiB are rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000019',
       repeat('a', 64),
       'attempt.self_graded',
       '00000000-0000-4000-8000-0000000000bc',
       jsonb_build_object(
         'attempt_id', '00000000-0000-4000-8000-0000000000bd',
         'self_score', 0,
         'max_score', 1,
         'rubric_results', jsonb_build_array(
           jsonb_build_object('rubric_id', repeat('x', 4 * 1024 * 1024 + 1), 'score', 0))),
       1,
       '00000000-0000-4000-8000-0000000000e3',
       '2026-01-01T00:00:17.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: over-4MiB event accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 20. The worst legal session (100 questions x 5000 code points) is accepted.
-- ---------------------------------------------------------------------------
do $$
declare
  questions jsonb := '[]'::jsonb;
  i integer;
  seen integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  for i in 1..100 loop
    questions := questions || jsonb_build_array(
      jsonb_build_object(
        'question_id', ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
        'version', 1,
        'content_hash', repeat('a', 64),
        'duration_ms', 0,
        'draft', jsonb_build_object('text', repeat('好', 5000))));
  end loop;

  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    ('11111111-1111-1111-1111-111111111111',
     '00000000-0000-4000-8000-000000000020',
     repeat('a', 64),
     'session.checkpointed',
     '00000000-0000-4000-8000-0000000000be',
     jsonb_build_object(
       'bank_release', repeat('a', 64),
       'subject_id', 'accounting',
       'position', 0,
       'mode', 'practice',
       'exam_id', null,
       'config_version', null,
       'questions', questions,
       'checkpoint_client_at', '2026-01-01T00:00:00.000Z',
       'remaining_ms', 0),
     1,
     '00000000-0000-4000-8000-0000000000e4',
     '2026-01-01T00:00:18.000Z');

  select count(*) into seen
  from public.study_events
  where user_id = '11111111-1111-1111-1111-111111111111'
    and event_id = '00000000-0000-4000-8000-000000000020';
  if seen <> 1 then
    raise exception 'TEST FAILED: worst legal 100x5000 session rejected';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 21. Anonymous role cannot insert business events.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000021',
       repeat('a', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000bf',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
       1,
       '00000000-0000-4000-8000-0000000000e5',
       '2026-01-01T00:00:19.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: anon inserted event';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 22. Allow-list members may only SELECT their own allow-list row.
-- ---------------------------------------------------------------------------
do $$
declare
  own integer;
  other integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  select count(*) into own from public.allowed_users
  where user_id = '11111111-1111-1111-1111-111111111111';
  select count(*) into other from public.allowed_users
  where user_id = '22222222-2222-2222-2222-222222222222';

  if own <> 1 then raise exception 'TEST FAILED: member cannot read own allow row'; end if;
  if other <> 0 then raise exception 'TEST FAILED: member read another allow row'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 23. Allow-list members cannot insert into the allow-list.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.allowed_users (user_id) values ('66666666-6666-6666-6666-666666666666');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: member inserted into allow-list';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 24. Removing a member from the allow-list rejects their next request.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  insert into public.allowed_users (user_id) values ('55555555-5555-5555-5555-555555555555');
  delete from public.allowed_users where user_id = '55555555-5555-5555-5555-555555555555';

  perform set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('55555555-5555-5555-5555-555555555555',
       '00000000-0000-4000-8000-000000000022',
       repeat('a', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000c0',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
       1,
       '00000000-0000-4000-8000-0000000000e6',
       '2026-01-01T00:00:20.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: removed member still inserted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 25. The 200,000-event quota boundary is exact and idempotent when full.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  -- Seed the internal counter as the superuser (not writable by the frontend).
  delete from public.study_events where user_id = '44444444-4444-4444-4444-444444444444';
  delete from public.user_event_quotas where user_id = '44444444-4444-4444-4444-444444444444';
  insert into public.user_event_quotas (user_id, used)
  values ('44444444-4444-4444-4444-444444444444', 199999);

  perform set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
  execute 'set local role authenticated';

  -- The 200,000th distinct event succeeds.
  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    ('44444444-4444-4444-4444-444444444444',
     '00000000-0000-4000-8000-000000000030',
     repeat('a', 64),
     'favorite.changed',
     '00000000-0000-4000-8000-0000000000c1',
     jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
     1,
     '00000000-0000-4000-8000-0000000000e7',
     '2026-01-01T00:00:21.000Z');

  -- The 200,001st distinct event fails with the quota SQLSTATE.
  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('44444444-4444-4444-4444-444444444444',
       '00000000-0000-4000-8000-000000000031',
       repeat('a', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000c2',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
       1,
       '00000000-0000-4000-8000-0000000000e8',
       '2026-01-01T00:00:22.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
  end;

  if not rejected then
    raise exception 'TEST FAILED: 200001st event accepted';
  end if;
  if state <> '54000' then
    raise exception 'TEST FAILED: quota rejection SQLSTATE is % (expected 54000)', state;
  end if;

  -- A duplicate at full quota must still be reconcilable via ON CONFLICT.
  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    ('44444444-4444-4444-4444-444444444444',
     '00000000-0000-4000-8000-000000000030',
     repeat('a', 64),
     'favorite.changed',
     '00000000-0000-4000-8000-0000000000c1',
     jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
     1,
     '00000000-0000-4000-8000-0000000000e7',
     '2026-01-01T00:00:21.000Z')
  on conflict (user_id, event_id) do nothing;
end $$;

-- Assert the counter landed exactly on 200,000 and the failed 200,001st insert
-- left no row behind (transaction/subtransaction rollback).
do $$
declare
  used bigint;
  leaked integer;
begin
  select public.user_event_quotas.used into used
  from public.user_event_quotas
  where user_id = '44444444-4444-4444-4444-444444444444';
  if used <> 200000 then
    raise exception 'TEST FAILED: quota counter is % after boundary, expected 200000', used;
  end if;

  select count(*) into leaked from public.study_events
  where user_id = '44444444-4444-4444-4444-444444444444'
    and event_id = '00000000-0000-4000-8000-000000000031';
  if leaked <> 0 then
    raise exception 'TEST FAILED: rejected 200001st event left a row';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 26. schema_version 2 is accepted (both supported schema versions write).
-- ---------------------------------------------------------------------------
do $$
declare
  seen integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    ('11111111-1111-1111-1111-111111111111',
     '00000000-0000-4000-8000-000000000041',
     repeat('a', 64),
     'favorite.changed',
     '00000000-0000-4000-8000-0000000000c4',
     jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
     2,
     '00000000-0000-4000-8000-0000000000ea',
     '2026-01-01T00:00:23.000Z');

  select count(*) into seen
  from public.study_events
  where user_id = '11111111-1111-1111-1111-111111111111'
    and event_id = '00000000-0000-4000-8000-000000000041'
    and schema_version = 2;
  if seen <> 1 then
    raise exception 'TEST FAILED: schema_version 2 event rejected';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 27. A malformed event_hash is rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000042',
       repeat('A', 64),
       'favorite.changed',
       '00000000-0000-4000-8000-0000000000c5',
       jsonb_build_object('favorite', true, 'question_version', 1, 'content_hash', repeat('a', 64)),
       1,
       '00000000-0000-4000-8000-0000000000eb',
       '2026-01-01T00:00:24.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
    if state not in ('23514','42501','54000') then
      raise exception 'unexpected test SQLSTATE: %', state;
    end if;
  end;
  if not rejected then
    raise exception 'TEST FAILED: malformed event_hash accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 28. Members cannot UPDATE or DELETE their allow-list row.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected_update boolean := false;
  rejected_delete boolean := false;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    update public.allowed_users set created_at = now()
    where user_id = '11111111-1111-1111-1111-111111111111';
  exception when others then
    rejected_update := true;
  end;
  if not rejected_update then
    raise exception 'TEST FAILED: member updated allow-list row';
  end if;

  begin
    delete from public.allowed_users
    where user_id = '11111111-1111-1111-1111-111111111111';
  exception when others then
    rejected_delete := true;
  end;
  if not rejected_delete then
    raise exception 'TEST FAILED: member deleted allow-list row';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 29. Impossible UTC timestamps are rejected, not just matching text.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000043',
       repeat('a', 64),
       'session.checkpointed',
       '00000000-0000-4000-8000-0000000000c6',
       jsonb_build_object(
         'bank_release', repeat('a', 64),
         'subject_id', 'accounting',
         'position', 0,
         'mode', 'practice',
         'exam_id', null,
         'config_version', null,
         'questions', jsonb_build_array(
           jsonb_build_object('question_id', '00000000-0000-4000-8000-0000000000c7', 'version', 1, 'content_hash', repeat('a', 64), 'duration_ms', 0, 'draft', null)),
         'checkpoint_client_at', '2026-99-99T99:99:99.999Z',
         'remaining_ms', 0),
       1,
       '00000000-0000-4000-8000-0000000000ec',
       '2026-01-01T00:00:25.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: impossible UTC timestamp accepted';
  end if;
  if state <> '23514' then
    raise exception 'TEST FAILED: UTC timestamp rejection SQLSTATE is % (expected 23514)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 30. Impossible ISO dates are rejected in plan.exam_date.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000044',
       repeat('a', 64),
       'plan.changed',
       '00000000-0000-4000-8000-0000000000c8',
       jsonb_build_object(
         'plan_id', '00000000-0000-4000-8000-0000000000c8',
         'exam_date', '2026-02-30',
         'subject_ids', jsonb_build_array('accounting'),
         'daily_new_questions', 0,
         'daily_review_questions', 0,
         'plan_version', 1,
         'exam_schedule', jsonb_build_array()),
       1,
       '00000000-0000-4000-8000-0000000000ed',
       '2026-01-01T00:00:26.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: impossible exam_date accepted';
  end if;
  if state <> '23514' then
    raise exception 'TEST FAILED: exam_date rejection SQLSTATE is % (expected 23514)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 31. Impossible ISO dates are rejected in plan exam_schedule entries.
-- ---------------------------------------------------------------------------
do $$
declare
  rejected boolean := false;
  state text;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000045',
       repeat('a', 64),
       'plan.changed',
       '00000000-0000-4000-8000-0000000000c9',
       jsonb_build_object(
         'plan_id', '00000000-0000-4000-8000-0000000000c9',
         'exam_date', '2026-12-01',
         'subject_ids', jsonb_build_array('accounting'),
         'daily_new_questions', 0,
         'daily_review_questions', 0,
         'plan_version', 1,
         'exam_schedule', jsonb_build_array(
           jsonb_build_object('exam_id', '00000000-0000-4000-8000-0000000000ca', 'scheduled_date', '2026-02-30'))),
       1,
       '00000000-0000-4000-8000-0000000000ee',
       '2026-01-01T00:00:27.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: impossible scheduled_date accepted';
  end if;
  if state <> '23514' then
    raise exception 'TEST FAILED: scheduled_date rejection SQLSTATE is % (expected 23514)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 32. The 4 MiB limit covers the whole canonical envelope, not only the
--     payload. A schema-legal plan.changed with many exam_schedule entries
--     has a canonical payload below 4 MiB but a complete event above it, so it
--     must be rejected. We also assert the shared frontend/DB byte count.
-- ---------------------------------------------------------------------------
do $$
declare
  arr jsonb;
  payload_v jsonb;
  payload_bytes bigint;
  envelope_bytes bigint;
  rejected boolean := false;
  state text;
begin
  select jsonb_agg(jsonb_build_object(
    'exam_id', '00000000-0000-4000-8000-0000000000cb',
    'scheduled_date', '2026-01-01')) into arr
  from generate_series(1, 51777);

  payload_v := jsonb_build_object(
    'plan_id', '00000000-0000-4000-8000-0000000000cc',
    'exam_date', '2026-12-01',
    'subject_ids', jsonb_build_array('accounting'),
    'daily_new_questions', 0,
    'daily_review_questions', 0,
    'plan_version', 1,
    'exam_schedule', arr);

  payload_bytes := octet_length(public.study_canonical_json(payload_v));
  envelope_bytes := public.study_event_envelope_bytes(
    '11111111-1111-1111-1111-111111111111'::uuid,
    '00000000-0000-4000-8000-000000000046'::uuid,
    'plan.changed',
    '00000000-0000-4000-8000-0000000000cc',
    payload_v,
    1,
    '00000000-0000-4000-8000-0000000000ef'::uuid,
    '2026-01-01T00:00:28.000Z'::timestamptz);

  if payload_bytes <> 4194127 then
    raise exception 'TEST FAILED: payload byte count drifted, got % (expected 4194127)', payload_bytes;
  end if;
  if envelope_bytes <> 4194429 then
    raise exception 'TEST FAILED: envelope byte count drifted, got % (expected 4194429)', envelope_bytes;
  end if;
  if payload_bytes >= 4194304 then
    raise exception 'TEST FAILED: counterexample payload should be below 4MiB, got % bytes', payload_bytes;
  end if;
  if envelope_bytes <= 4194304 then
    raise exception 'TEST FAILED: counterexample envelope should be above 4MiB, got % bytes', envelope_bytes;
  end if;

  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000046',
       repeat('a', 64),
       'plan.changed',
       '00000000-0000-4000-8000-0000000000cc',
       payload_v,
       1,
       '00000000-0000-4000-8000-0000000000ef',
       '2026-01-01T00:00:28.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: over-envelope event accepted';
  end if;
  if state <> '23514' then
    raise exception 'TEST FAILED: over-envelope rejection SQLSTATE is % (expected 23514)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 33. Canonical 4 MiB boundary: an event of exactly 4,194,304 bytes is
--     accepted; one byte more is rejected. Both use the same canonical
--     envelope bytes as the frontend, so the database must never reject a
--     frontend-legal event sitting exactly on the limit.
-- ---------------------------------------------------------------------------
do $$
declare
  payload_v jsonb;
  boundary_bytes bigint;
  over_bytes bigint;
  seen integer;
  rejected boolean := false;
  state text;
begin
  payload_v := jsonb_build_object(
    'attempt_id', '00000000-0000-4000-8000-0000000000bd',
    'self_score', 0,
    'max_score', 1,
    'rubric_results', jsonb_build_array(
      jsonb_build_object('rubric_id', repeat('x', 4193867), 'score', 0)));

  boundary_bytes := public.study_event_envelope_bytes(
    '11111111-1111-1111-1111-111111111111'::uuid,
    '00000000-0000-4000-8000-000000000047'::uuid,
    'attempt.self_graded',
    '00000000-0000-4000-8000-0000000000be',
    payload_v, 1,
    '00000000-0000-4000-8000-0000000000ef'::uuid,
    '2026-01-01T00:00:28.000Z'::timestamptz);
  if boundary_bytes <> 4194304 then
    raise exception 'TEST FAILED: boundary bytes are % (expected 4194304)', boundary_bytes;
  end if;

  payload_v := jsonb_build_object(
    'attempt_id', '00000000-0000-4000-8000-0000000000bd',
    'self_score', 0,
    'max_score', 1,
    'rubric_results', jsonb_build_array(
      jsonb_build_object('rubric_id', repeat('x', 4193868), 'score', 0)));
  over_bytes := public.study_event_envelope_bytes(
    '11111111-1111-1111-1111-111111111111'::uuid,
    '00000000-0000-4000-8000-000000000048'::uuid,
    'attempt.self_graded',
    '00000000-0000-4000-8000-0000000000be',
    payload_v, 1,
    '00000000-0000-4000-8000-0000000000ef'::uuid,
    '2026-01-01T00:00:28.000Z'::timestamptz);
  if over_bytes <> 4194305 then
    raise exception 'TEST FAILED: over-boundary bytes are % (expected 4194305)', over_bytes;
  end if;

  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  -- Exactly at the limit: insert succeeds.
  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    ('11111111-1111-1111-1111-111111111111',
     '00000000-0000-4000-8000-000000000047',
     repeat('a', 64),
     'attempt.self_graded',
     '00000000-0000-4000-8000-0000000000be',
     jsonb_build_object(
       'attempt_id', '00000000-0000-4000-8000-0000000000bd',
       'self_score', 0,
       'max_score', 1,
       'rubric_results', jsonb_build_array(
         jsonb_build_object('rubric_id', repeat('x', 4193867), 'score', 0))),
     1,
     '00000000-0000-4000-8000-0000000000ef',
     '2026-01-01T00:00:28.000Z');

  select count(*) into seen from public.study_events
  where user_id = '11111111-1111-1111-1111-111111111111'
    and event_id = '00000000-0000-4000-8000-000000000047';
  if seen <> 1 then
    raise exception 'TEST FAILED: exact-boundary event rejected';
  end if;

  -- One byte over: insert must fail with a CHECK violation.
  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('11111111-1111-1111-1111-111111111111',
       '00000000-0000-4000-8000-000000000048',
       repeat('a', 64),
       'attempt.self_graded',
       '00000000-0000-4000-8000-0000000000be',
       jsonb_build_object(
         'attempt_id', '00000000-0000-4000-8000-0000000000bd',
         'self_score', 0,
         'max_score', 1,
         'rubric_results', jsonb_build_array(
           jsonb_build_object('rubric_id', repeat('x', 4193868), 'score', 0))),
       1,
       '00000000-0000-4000-8000-0000000000ef',
       '2026-01-01T00:00:28.000Z');
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: exact-boundary+1 event accepted';
  end if;
  if state <> '23514' then
    raise exception 'TEST FAILED: over-boundary SQLSTATE is % (expected 23514)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 34. authenticated has no TRUNCATE / TRIGGER / MAINTAIN / REFERENCES on the
--     business tables, and TRUNCATE is rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  state text;
  rejected boolean := false;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
  execute 'set local role authenticated';

  if has_table_privilege('authenticated', 'public.study_events', 'TRUNCATE') then
    raise exception 'TEST FAILED: authenticated holds TRUNCATE on study_events';
  end if;
  if has_table_privilege('authenticated', 'public.study_events', 'TRIGGER') then
    raise exception 'TEST FAILED: authenticated holds TRIGGER on study_events';
  end if;
  if has_table_privilege('authenticated', 'public.study_events', 'MAINTAIN') then
    raise exception 'TEST FAILED: authenticated holds MAINTAIN on study_events';
  end if;
  if has_table_privilege('authenticated', 'public.study_events', 'REFERENCES') then
    raise exception 'TEST FAILED: authenticated holds REFERENCES on study_events';
  end if;
  if has_table_privilege('authenticated', 'public.allowed_users', 'TRUNCATE') then
    raise exception 'TEST FAILED: authenticated holds TRUNCATE on allowed_users';
  end if;

  begin
    truncate public.study_events;
  exception when others then
    rejected := true;
    state := sqlstate;
  end;
  if not rejected then
    raise exception 'TEST FAILED: authenticated truncated study_events';
  end if;
  if state <> '42501' then
    raise exception 'TEST FAILED: TRUNCATE rejection SQLSTATE is % (expected 42501)', state;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 35. New tables created by the migration role do not auto-grant anon or
--     authenticated high privileges.
-- ---------------------------------------------------------------------------
do $$
declare
  has_priv boolean;
begin
  create table public._probe_role_defaults (id serial primary key, note text);

  has_priv := has_table_privilege('authenticated', 'public._probe_role_defaults', 'SELECT');
  if has_priv then
    raise exception 'TEST FAILED: authenticated inherited SELECT on new table';
  end if;

  has_priv := has_table_privilege('anon', 'public._probe_role_defaults', 'SELECT');
  if has_priv then
    raise exception 'TEST FAILED: anon inherited SELECT on new table';
  end if;

  drop table public._probe_role_defaults;
end $$;