begin;

insert into auth.users (id)
values ('45454545-4545-4545-8545-454545454545'), ('56565656-5656-4565-8565-565656565656');

select set_config('request.jwt.claims', '{"sub":"45454545-4545-4545-8545-454545454545","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  account_id constant uuid := '45454545-4545-4545-8545-454545454545';
  device_id constant uuid := '00000000-0000-4000-8000-000000000043';
  valid_payload constant jsonb := '{"default_subject_id":"auditing","default_question_count":50}';
  invalid_payload jsonb;
begin
  insert into public.study_events
    (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
  values
    (account_id, '00000000-0000-4000-8000-000000000041', repeat('a', 64), 'practice_preferences.changed', account_id, valid_payload, 1, device_id, now());

  for invalid_payload in
    select unnest(array[
      valid_payload - 'default_subject_id',
      valid_payload - 'default_question_count',
      valid_payload || '{"extra":true}',
      valid_payload || '{"default_subject_id":"other"}',
      valid_payload || '{"default_subject_id":null}',
      valid_payload || '{"default_question_count":21}',
      valid_payload || '{"default_question_count":20.5}',
      valid_payload || '{"default_question_count":"50"}'
    ])
  loop
    begin
      insert into public.study_events
        (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
      values
        (account_id, gen_random_uuid(), repeat('b', 64), 'practice_preferences.changed', account_id, invalid_payload, 1, device_id, now());
      raise exception 'TEST FAILED: accepted malformed practice preferences %', invalid_payload;
    exception when check_violation then null;
    end;
  end loop;

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      (account_id, gen_random_uuid(), repeat('c', 64), 'practice_preferences.changed', '00000000-0000-4000-8000-000000000042', valid_payload, 1, device_id, now());
    raise exception 'TEST FAILED: accepted preferences for a different aggregate';
  exception when check_violation then null;
  end;

  begin
    insert into public.study_events
      (user_id, event_id, event_hash, event_type, aggregate_id, payload, schema_version, device_id, client_at)
    values
      (account_id, gen_random_uuid(), repeat('d', 64), 'practice_preferences.changed', account_id, valid_payload, 2, device_id, now());
    raise exception 'TEST FAILED: accepted unsupported preference schema version';
  exception when check_violation then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"56565656-5656-4565-8565-565656565656","role":"authenticated"}', true);

do $$
begin
  if exists (select 1 from public.study_events where event_type = 'practice_preferences.changed') then
    raise exception 'TEST FAILED: another account can read practice preferences';
  end if;
end $$;

rollback;
