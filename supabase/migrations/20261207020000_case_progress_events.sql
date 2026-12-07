create function public.study_case_progress_is_valid(payload jsonb, case_id text)
returns boolean
language plpgsql immutable strict parallel safe
set search_path = pg_catalog
as $$
declare
  uuid_pattern constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
  special_uuids constant text[] := array['00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff'];
  case_version numeric;
  answers jsonb := payload->'answers';
  selection jsonb;
  step_number integer;
begin
  if jsonb_typeof(payload) <> 'object'
     or not (payload ?& array['case_version','run_id','exercise','answers'])
     or (payload - array['case_version','run_id','exercise','answers']) <> '{}'::jsonb
     or jsonb_typeof(payload->'case_version') <> 'number'
     or jsonb_typeof(payload->'run_id') <> 'string'
     or not public.study_json_is_one_of(payload->'exercise', array['guided','transfer','revisit'])
     or jsonb_typeof(answers) <> 'array' then
    return false;
  end if;

  case_version := (payload->'case_version')::numeric;
  if case_version < 1 or case_version > 9007199254740991 or case_version <> trunc(case_version)
     or (case_id collate "C" !~ uuid_pattern and case_id <> all(special_uuids))
     or ((payload->>'run_id') collate "C" !~ uuid_pattern and (payload->>'run_id') <> all(special_uuids))
     or jsonb_array_length(answers) not between 1 and 2 then
    return false;
  end if;

  for step_number in 1..jsonb_array_length(answers) loop
    selection := answers->(step_number - 1);
    if jsonb_typeof(selection) <> 'array' then
      return false;
    end if;
    if jsonb_array_length(selection) not between 1 and (case when step_number = 1 then 6 else 1 end)
       or exists (
         select 1 from jsonb_array_elements(selection) as item(value)
         group by value
         having count(*) > 1
            or jsonb_typeof(value) <> 'string'
            or (value #>> '{}') collate "C" !~ '^[a-z0-9_]{1,32}$'
       ) then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

revoke all on function public.study_case_progress_is_valid(jsonb, text) from public, anon, authenticated;
grant execute on function public.study_case_progress_is_valid(jsonb, text) to authenticated;

alter table public.study_events
  drop constraint study_events_event_type_check,
  drop constraint study_events_check,
  add constraint study_events_event_type_check check (event_type in (
    'attempt.submitted',
    'attempt.self_graded',
    'session.checkpointed',
    'session.finalized',
    'favorite.changed',
    'plan.changed',
    'case.progress_saved'
  )),
  add constraint study_events_check check (
    public.study_event_envelope_bytes(user_id, event_id, event_type, aggregate_id, payload, schema_version, device_id, client_at) <= 4194304
    and case
      when event_type = 'case.progress_saved' then schema_version = 1 and public.study_case_progress_is_valid(payload, aggregate_id)
      else public.study_event_payload_is_valid(event_type, payload, event_id, aggregate_id)
    end
  );
