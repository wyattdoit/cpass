-- Test the event through the same roles and grants as the sync API.
begin;

insert into auth.users (id)
values ('45454545-4545-4545-8545-454545454545'), ('56565656-5656-4565-8565-565656565656');

select set_config('request.jwt.claims', '{"sub":"45454545-4545-4545-8545-454545454545","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  account_id constant uuid := '45454545-4545-4545-8545-454545454545';
  event_id constant uuid := '00000000-0000-4000-8000-000000000041';
  case_id constant text := '00000000-0000-4000-8000-000000000042';
  device_id constant uuid := '00000000-0000-4000-8000-000000000043';
  first_step constant jsonb := '{"case_version":1,"run_id":"00000000-0000-4000-8000-000000000044","exercise":"guided","answers":[["control","delivery"]]}';
  full_progress constant jsonb := jsonb_set(first_step, '{answers}', '[["control","delivery"],["recognized"]]');
  invalid_payload jsonb;
begin
  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    (account_id, event_id, repeat('a', 64), 'case.progress_saved', case_id, first_step, 1, device_id, now()),
    (account_id, event_id, repeat('a', 64), 'case.progress_saved', case_id, first_step, 1, device_id, now()),
    (account_id, gen_random_uuid(), repeat('b', 64), 'case.progress_saved', case_id, full_progress, 1, device_id, now())
  on conflict do nothing;

  if (select count(*) from public.study_events where aggregate_id = case_id) <> 2 then
    raise exception 'TEST FAILED: case progress steps must survive an idempotent replay';
  end if;

  for invalid_payload in
    select unnest(array[
      first_step - 'case_version',
      first_step || '{"extra":true}',
      first_step || '{"case_version":0}',
      first_step || '{"case_version":0.5}',
      first_step || '{"case_version":"1"}',
      first_step || '{"case_version":9007199254740992}',
      first_step || '{"run_id":"wrong"}',
      first_step || '{"exercise":"other"}',
      first_step || '{"answers":null}',
      first_step || '{"answers":[]}',
      first_step || '{"answers":[{}]}',
      first_step || '{"answers":[[]]}',
      first_step || '{"answers":[["a","b","c","d","e","f","g"]]}',
      first_step || '{"answers":[["same","same"]]}',
      first_step || '{"answers":[[1]]}',
      first_step || '{"answers":[[""]]}',
      first_step || '{"answers":[["UPPER"]]}',
      first_step || '{"answers":[["option-1"]]}',
      first_step || '{"answers":[["a\n"]]}',
      first_step || jsonb_set(first_step, '{answers,0,0}', to_jsonb(repeat('a', 33))),
      first_step || '{"answers":[["a"],[]]}',
      first_step || '{"answers":[["a"],["b","c"]]}',
      first_step || '{"answers":[["a"],["b"],["c"]]}'
    ])
  loop
    begin
      insert into public.study_events
        (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
      values
        (account_id, gen_random_uuid(), repeat('c', 64), 'case.progress_saved', case_id, invalid_payload, 1, device_id, now());
      raise exception 'TEST FAILED: accepted malformed case progress %', invalid_payload;
    exception when check_violation then null;
    end;
  end loop;

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      (account_id, gen_random_uuid(), repeat('d', 64), 'case.progress_saved', 'not-a-uuid', first_step, 1, device_id, now());
    raise exception 'TEST FAILED: accepted an invalid case ID';
  exception when check_violation then null;
  end;

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      (account_id, gen_random_uuid(), repeat('d', 64), 'case.progress_saved', case_id, full_progress, 2, device_id, now());
    raise exception 'TEST FAILED: accepted an unsupported case event schema version';
  exception when check_violation then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"56565656-5656-4565-8565-565656565656","role":"authenticated"}', true);

do $$
begin
  if exists (select 1 from public.study_events where event_type = 'case.progress_saved') then
    raise exception 'TEST FAILED: another account can read case progress';
  end if;

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      ('45454545-4545-4545-8545-454545454545', gen_random_uuid(), repeat('e', 64), 'case.progress_saved',
       '00000000-0000-4000-8000-000000000042',
       '{"case_version":1,"run_id":"00000000-0000-4000-8000-000000000044","exercise":"transfer","answers":[["control"]]}',
       1, '00000000-0000-4000-8000-000000000043', now());
    raise exception 'TEST FAILED: another account can write case progress';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
