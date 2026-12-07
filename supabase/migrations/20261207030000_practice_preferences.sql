create function public.study_practice_preferences_is_valid(payload jsonb)
returns boolean
language plpgsql immutable strict parallel safe
set search_path = pg_catalog
as $$
declare
  question_count numeric;
begin
  if jsonb_typeof(payload) <> 'object'
     or not (payload ?& array['default_subject_id','default_question_count'])
     or (payload - array['default_subject_id','default_question_count']) <> '{}'::jsonb
     or not public.study_json_is_one_of(payload->'default_subject_id', array['accounting','auditing','taxation','economic_law','financial_management','strategy'])
     or jsonb_typeof(payload->'default_question_count') <> 'number' then
    return false;
  end if;

  question_count := (payload->>'default_question_count')::numeric;
  return question_count in (20, 50, 100, 200);
end;
$$;

revoke all on function public.study_practice_preferences_is_valid(jsonb) from public, anon, authenticated;
grant execute on function public.study_practice_preferences_is_valid(jsonb) to authenticated;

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
    'case.progress_saved',
    'practice_preferences.changed'
  )),
  add constraint study_events_check check (
    public.study_event_envelope_bytes(user_id, event_id, event_type, aggregate_id, payload, schema_version, device_id, client_at) <= 4194304
    and case
      when event_type = 'case.progress_saved' then schema_version = 1 and public.study_case_progress_is_valid(payload, aggregate_id)
      when event_type = 'practice_preferences.changed' then
        schema_version = 1
        and aggregate_id = user_id::text
        and public.study_practice_preferences_is_valid(payload)
      else public.study_event_payload_is_valid(event_type, payload, event_id, aggregate_id)
    end
  );
