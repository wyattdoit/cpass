-- CPA learning space: initial event store, allow-list and security boundary.
--
-- The database stores immutable client-generated learning events. It can verify
-- structure and domain constraints but cannot verify that a browser-supplied
-- answer/hash is factually true; event_hash is an integrity/诊断 aid, not a
-- digital signature. Sync always recomputes the hash from the canonical fields.

-- ---------------------------------------------------------------------------
-- Domain validation helpers (pure, immutable, no data access).
-- ---------------------------------------------------------------------------

create or replace function public.study_json_is_nonempty_string(v jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'string' and char_length(v #>> '{}') >= 1
$$;

create or replace function public.study_json_is_subjective_text(v jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'string'
     and char_length(btrim(v #>> '{}')) >= 1
     and char_length(v #>> '{}') <= 5000
$$;

create or replace function public.study_json_is_hex64(v jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[0-9a-f]{64}$'
$$;

create or replace function public.study_json_is_uuid(v jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'string'
     and (v #>> '{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;

-- UTC millisecond timestamps must be a real calendar instant, not just a
-- matching string. Cast and round-trip so impossible values such as
-- 2026-99-99T99:99:99.999Z or 2026-02-30T00:00:00.000Z are rejected.
create or replace function public.study_json_is_utc_ms(v jsonb)
returns boolean
language plpgsql immutable strict parallel safe
as $$
declare
  text_value text;
  parsed timestamptz;
begin
  if jsonb_typeof(v) <> 'string' then
    return false;
  end if;

  text_value := v #>> '{}';
  if text_value !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' then
    return false;
  end if;

  begin
    parsed := text_value::timestamptz;
  exception when others then
    return false;
  end;

  if to_char(parsed at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') <> text_value then
    return false;
  end if;

  return true;
end;
$$;

-- ISO calendar dates must represent a real day (reject 2026-02-30 etc.).
create or replace function public.study_json_is_date(v jsonb)
returns boolean
language plpgsql immutable strict parallel safe
as $$
declare
  text_value text;
  parsed date;
begin
  if jsonb_typeof(v) <> 'string' then
    return false;
  end if;

  text_value := v #>> '{}';
  if text_value !~ '^\d{4}-\d{2}-\d{2}$' then
    return false;
  end if;

  begin
    parsed := text_value::date;
  exception when others then
    return false;
  end;

  if to_char(parsed, 'YYYY-MM-DD') <> text_value then
    return false;
  end if;

  return true;
end;
$$;

-- Canonical compact JSON matching the frontend canonicalJson: object keys are
-- sorted by C/ASCII code unit, array order is preserved, and each scalar is
-- emitted like JSON.stringify. String values are re-serialised through to_json
-- so quoting/escaping stays JSON-accurate. Used only for the 4 MiB size limit.
create or replace function public.study_canonical_json(v jsonb)
returns text
language sql immutable strict parallel safe
as $$
  select case jsonb_typeof(v)
    when 'null' then 'null'
    when 'boolean' then v::text
    when 'number' then v::text
    when 'string' then to_json(v #>> '{}')::text
    when 'array' then (
      select '[' || string_agg(public.study_canonical_json(value), ',' order by ordinality) || ']'
      from jsonb_array_elements(v) with ordinality as item(value, ordinality)
    )
    when 'object' then (
      select '{' || string_agg(
                 to_json(key)::text || ':' || public.study_canonical_json(value),
                 ',' order by key collate "C")
                 || '}'
      from jsonb_each(v) as item(key, value)
    )
    else 'null'
  end
$$;

-- The 4 MiB limit is measured on the same canonical UTF-8 bytes the frontend
-- computes from its upload event (the hash envelope fields, no event_hash and
-- no server_at). server_at is database-generated and never participates in the
-- upload size or hash.
create or replace function public.study_event_envelope_bytes(
  user_id uuid,
  event_id uuid,
  event_type text,
  aggregate_id text,
  payload jsonb,
  schema_version integer,
  device_id uuid,
  client_at timestamptz
)
returns bigint
language plpgsql immutable strict parallel safe
as $$
begin
  return octet_length(public.study_canonical_json(jsonb_build_object(
    'user_id', user_id,
    'event_id', event_id,
    'event_type', event_type,
    'aggregate_id', aggregate_id,
    'payload', payload,
    'schema_version', schema_version,
    'device_id', device_id,
    'client_at', to_char(client_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )));
end;
$$;

create or replace function public.study_json_is_boolean(v jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'boolean'
$$;

create or replace function public.study_json_is_positive_int(v jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^[1-9][0-9]*$'
$$;

create or replace function public.study_json_is_nonneg_int(v jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^(0|[1-9][0-9]*)$'
$$;

create or replace function public.study_json_is_one_of(v jsonb, allowed text[])
returns boolean
language sql immutable strict parallel safe
as $$
  select jsonb_typeof(v) = 'string' and (v #>> '{}') = any(allowed)
$$;

-- Returns 'single', 'multiple' or 'subjective' for a structurally valid answer
-- object, or null when the object does not match exactly one answer variant.
create or replace function public.study_answer_variant(answer jsonb)
returns text
language plpgsql immutable strict parallel safe
as $$
declare
  n int;
begin
  if jsonb_typeof(answer) <> 'object' then
    return null;
  end if;

  if answer ? 'selected_option' then
    if (answer - array['selected_option']) = '{}'::jsonb
       and public.study_json_is_nonempty_string(answer->'selected_option') then
      return 'single';
    end if;
    return null;
  end if;

  if answer ? 'selected_options' then
    if (answer - array['selected_options']) = '{}'::jsonb
       and jsonb_typeof(answer->'selected_options') = 'array'
       and jsonb_array_length(answer->'selected_options') >= 1
       and not exists (
         select 1 from jsonb_array_elements(answer->'selected_options') as item
         where jsonb_typeof(item) <> 'string' or char_length(item #>> '{}') < 1
       ) then
      select count(*) into n from jsonb_array_elements_text(answer->'selected_options');
      if n = (select count(distinct value) from jsonb_array_elements_text(answer->'selected_options') as t(value)) then
        return 'multiple';
      end if;
    end if;
    return null;
  end if;

  if answer ? 'text' then
    if (answer - array['text']) = '{}'::jsonb
       and public.study_json_is_subjective_text(answer->'text') then
      return 'subjective';
    end if;
    return null;
  end if;

  return null;
end;
$$;

create or replace function public.study_answer_is_valid(answer jsonb, question_type text)
returns boolean
language sql immutable strict parallel safe
as $$
  select public.study_answer_variant(answer) = case
    when question_type = 'single_choice' then 'single'
    when question_type = 'multiple_choice' then 'multiple'
    when question_type = 'subjective' then 'subjective'
    else ''
  end::text
  is true
$$;

create or replace function public.study_any_answer_is_valid(answer jsonb)
returns boolean
language sql immutable strict parallel safe
as $$
  select public.study_answer_variant(answer) is not null
$$;

-- A session checkpoint draft is null, an empty-text marker, or a real answer.
create or replace function public.study_draft_is_valid(draft jsonb)
returns boolean
language plpgsql immutable strict parallel safe
as $$
begin
  if jsonb_typeof(draft) = 'null' then
    return true;
  end if;

  if jsonb_typeof(draft) = 'object' and draft = '{"text":""}'::jsonb then
    return true;
  end if;

  return public.study_any_answer_is_valid(draft);
end;
$$;

-- A finalized question answer is either unanswered, or answered with an
-- attempt_id and a structurally valid answer object.
create or replace function public.study_final_answer_is_valid(final_answer jsonb)
returns boolean
language plpgsql immutable strict parallel safe
as $$
begin
  if jsonb_typeof(final_answer) <> 'object' then
    return false;
  end if;

  if final_answer ? 'status' then
    if final_answer = '{"status":"unanswered"}'::jsonb then
      return true;
    end if;

    if final_answer = '{"status":"answered"}'::jsonb then
      return false;
    end if;
  end if;

  if (final_answer - array['status','attempt_id','answer']) <> '{}'::jsonb then
    return false;
  end if;

  if (final_answer->>'status') <> 'answered' then
    return false;
  end if;

  return public.study_json_is_uuid(final_answer->'attempt_id')
     and coalesce(public.study_any_answer_is_valid(final_answer->'answer'), false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Per-event payload validation. Grouped by one of the six immutable event
-- types. This checks only structure and locally-decidable domain rules; it
-- never claims to verify the truth of an answer.
-- ---------------------------------------------------------------------------

create or replace function public.study_event_payload_is_valid(
  event_type text,
  payload jsonb,
  event_id uuid,
  aggregate_id text
)
returns boolean
language plpgsql immutable strict parallel safe
as $$
declare
  qt text;
  q jsonb;
  n int;
  arr_len int;
begin
  if jsonb_typeof(payload) <> 'object' then
    return false;
  end if;

  case event_type
    when 'attempt.submitted' then
      if not (payload ?& array['attempt_id','question_version','content_hash','subject_id','chapter_id','question_type','max_score','session_id','mode','answer','correct','score','duration_ms']) then
        return false;
      end if;
      if (payload - array['attempt_id','question_version','content_hash','subject_id','chapter_id','question_type','max_score','session_id','mode','answer','correct','score','duration_ms']) <> '{}'::jsonb then
        return false;
      end if;

      if not public.study_json_is_uuid(payload->'attempt_id')
         or (payload->>'attempt_id') <> event_id::text then
        return false;
      end if;
      if not public.study_json_is_positive_int(payload->'question_version') then return false; end if;
      if not public.study_json_is_hex64(payload->'content_hash') then return false; end if;
      if not public.study_json_is_one_of(payload->'subject_id', array['accounting','auditing','taxation','economic_law','financial_management','strategy']) then return false; end if;
      if not public.study_json_is_uuid(payload->'chapter_id') then return false; end if;

      qt := payload->>'question_type';
      if qt not in ('single_choice','multiple_choice','subjective') then return false; end if;
      if not public.study_json_is_positive_int(payload->'max_score') then return false; end if;

      if jsonb_typeof(payload->'session_id') not in ('string','null') then return false; end if;
      if jsonb_typeof(payload->'session_id') = 'string' and not public.study_json_is_uuid(payload->'session_id') then return false; end if;
      if not public.study_json_is_one_of(payload->'mode', array['practice','exam']) then return false; end if;
      if (payload->>'mode') = 'exam' and jsonb_typeof(payload->'session_id') <> 'string' then return false; end if;

      if not public.study_answer_is_valid(payload->'answer', qt) then return false; end if;
      if jsonb_typeof(payload->'correct') not in ('boolean','null') then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'score') then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'duration_ms') then return false; end if;

      if qt = 'subjective' then
        if jsonb_typeof(payload->'correct') <> 'null' then return false; end if;
        if (payload->>'score')::int <> 0 then return false; end if;
      else
        if jsonb_typeof(payload->'correct') <> 'boolean' then return false; end if;
        if (payload->'correct')::boolean then
          if (payload->>'score')::int <> (payload->>'max_score')::int then return false; end if;
        else
          if (payload->>'score')::int <> 0 then return false; end if;
        end if;
      end if;

    when 'attempt.self_graded' then
      if not (payload ?& array['attempt_id','self_score','max_score','rubric_results']) then return false; end if;
      if (payload - array['attempt_id','self_score','max_score','rubric_results']) <> '{}'::jsonb then return false; end if;

      if not public.study_json_is_uuid(payload->'attempt_id') then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'self_score') then return false; end if;
      if not public.study_json_is_positive_int(payload->'max_score') then return false; end if;
      if (payload->>'self_score')::int > (payload->>'max_score')::int then return false; end if;

      if jsonb_typeof(payload->'rubric_results') <> 'array' then return false; end if;
      if jsonb_array_length(payload->'rubric_results') > 100 then return false; end if;

      for q in select * from jsonb_array_elements(payload->'rubric_results') loop
        if jsonb_typeof(q) <> 'object'
           or not (q ?& array['rubric_id','score'])
           or (q - array['rubric_id','score']) <> '{}'::jsonb
           or not public.study_json_is_nonempty_string(q->'rubric_id')
           or not public.study_json_is_nonneg_int(q->'score')
           or (q->>'score')::int > (payload->>'max_score')::int then
          return false;
        end if;
      end loop;

      if exists (
        select value->>'rubric_id' from jsonb_array_elements(payload->'rubric_results') as t(value)
        group by value->>'rubric_id'
        having count(*) > 1
      ) then return false; end if;

      if (select coalesce(sum((value->>'score')::int), 0) from jsonb_array_elements(payload->'rubric_results') as t(value)) > (payload->>'max_score')::int then
        return false;
      end if;

    when 'session.checkpointed' then
      if not (payload ?& array['bank_release','subject_id','position','mode','exam_id','config_version','questions','checkpoint_client_at','remaining_ms']) then return false; end if;
      if (payload - array['bank_release','subject_id','position','mode','exam_id','config_version','questions','checkpoint_client_at','remaining_ms']) <> '{}'::jsonb then return false; end if;

      if not public.study_json_is_hex64(payload->'bank_release') then return false; end if;
      if not public.study_json_is_one_of(payload->'subject_id', array['accounting','auditing','taxation','economic_law','financial_management','strategy']) then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'position') then return false; end if;
      if not public.study_json_is_one_of(payload->'mode', array['practice','exam']) then return false; end if;
      if jsonb_typeof(payload->'exam_id') not in ('string','null') then return false; end if;
      if jsonb_typeof(payload->'exam_id') = 'string' and not public.study_json_is_uuid(payload->'exam_id') then return false; end if;
      if jsonb_typeof(payload->'config_version') not in ('number','null') then return false; end if;
      if jsonb_typeof(payload->'config_version') = 'number' and not public.study_json_is_positive_int(payload->'config_version') then return false; end if;

      if (payload->>'mode') = 'practice' then
        if jsonb_typeof(payload->'exam_id') <> 'null' or jsonb_typeof(payload->'config_version') <> 'null' then return false; end if;
      else
        if jsonb_typeof(payload->'exam_id') <> 'string' or jsonb_typeof(payload->'config_version') <> 'number' then return false; end if;
      end if;

      if not public.study_json_is_utc_ms(payload->'checkpoint_client_at') then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'remaining_ms') then return false; end if;

      if jsonb_typeof(payload->'questions') <> 'array' then return false; end if;
      arr_len := jsonb_array_length(payload->'questions');
      if arr_len < 1 or arr_len > 100 then return false; end if;
      if arr_len <= (payload->>'position')::int then return false; end if;

      for q in select * from jsonb_array_elements(payload->'questions') loop
        if jsonb_typeof(q) <> 'object'
           or not (q ?& array['question_id','version','content_hash','duration_ms','draft'])
           or (q - array['question_id','version','content_hash','duration_ms','draft']) <> '{}'::jsonb
           or not public.study_json_is_uuid(q->'question_id')
           or not public.study_json_is_positive_int(q->'version')
           or not public.study_json_is_hex64(q->'content_hash')
           or not public.study_json_is_nonneg_int(q->'duration_ms') then
          return false;
        end if;

        if jsonb_typeof(q->'draft') = 'null' then
          null;
        elsif not public.study_draft_is_valid(q->'draft') then
          return false;
        end if;
      end loop;

      if exists (
        select value->>'question_id' from jsonb_array_elements(payload->'questions') as t(value)
        group by value->>'question_id'
        having count(*) > 1
      ) then return false; end if;

    when 'session.finalized' then
      if not (payload ?& array['bank_release','subject_id','position','mode','exam_id','config_version','questions','final_reason','final_at']) then return false; end if;
      if (payload - array['bank_release','subject_id','position','mode','exam_id','config_version','questions','final_reason','final_at']) <> '{}'::jsonb then return false; end if;

      if not public.study_json_is_hex64(payload->'bank_release') then return false; end if;
      if not public.study_json_is_one_of(payload->'subject_id', array['accounting','auditing','taxation','economic_law','financial_management','strategy']) then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'position') then return false; end if;
      if not public.study_json_is_one_of(payload->'mode', array['practice','exam']) then return false; end if;
      if jsonb_typeof(payload->'exam_id') not in ('string','null') then return false; end if;
      if jsonb_typeof(payload->'exam_id') = 'string' and not public.study_json_is_uuid(payload->'exam_id') then return false; end if;
      if jsonb_typeof(payload->'config_version') not in ('number','null') then return false; end if;
      if jsonb_typeof(payload->'config_version') = 'number' and not public.study_json_is_positive_int(payload->'config_version') then return false; end if;

      if (payload->>'mode') = 'practice' then
        if jsonb_typeof(payload->'exam_id') <> 'null' or jsonb_typeof(payload->'config_version') <> 'null' then return false; end if;
      else
        if jsonb_typeof(payload->'exam_id') <> 'string' or jsonb_typeof(payload->'config_version') <> 'number' then return false; end if;
      end if;

      if not public.study_json_is_one_of(payload->'final_reason', array['manual','timeout']) then return false; end if;
      if not public.study_json_is_utc_ms(payload->'final_at') then return false; end if;

      if jsonb_typeof(payload->'questions') <> 'array' then return false; end if;
      arr_len := jsonb_array_length(payload->'questions');
      if arr_len < 1 or arr_len > 100 then return false; end if;
      if arr_len <= (payload->>'position')::int then return false; end if;

      for q in select * from jsonb_array_elements(payload->'questions') loop
        if jsonb_typeof(q) <> 'object'
           or not (q ?& array['question_id','version','content_hash','duration_ms','answer'])
           or (q - array['question_id','version','content_hash','duration_ms','answer']) <> '{}'::jsonb
           or not public.study_json_is_uuid(q->'question_id')
           or not public.study_json_is_positive_int(q->'version')
           or not public.study_json_is_hex64(q->'content_hash')
           or not public.study_json_is_nonneg_int(q->'duration_ms') then
          return false;
        end if;

        if not public.study_final_answer_is_valid(q->'answer') then
          return false;
        end if;
      end loop;

      if exists (
        select value->>'question_id' from jsonb_array_elements(payload->'questions') as t(value)
        group by value->>'question_id'
        having count(*) > 1
      ) then return false; end if;

      if exists (
        select value->'answer'->>'attempt_id'
        from jsonb_array_elements(payload->'questions') as t(value)
        where value->'answer'->>'status' = 'answered'
        group by value->'answer'->>'attempt_id'
        having count(*) > 1
      ) then return false; end if;

    when 'favorite.changed' then
      if not (payload ?& array['favorite','question_version','content_hash']) then return false; end if;
      if (payload - array['favorite','question_version','content_hash']) <> '{}'::jsonb then return false; end if;

      if not public.study_json_is_boolean(payload->'favorite') then return false; end if;
      if not public.study_json_is_positive_int(payload->'question_version') then return false; end if;
      if not public.study_json_is_hex64(payload->'content_hash') then return false; end if;

    when 'plan.changed' then
      if not (payload ?& array['plan_id','exam_date','subject_ids','daily_new_questions','daily_review_questions','plan_version','exam_schedule']) then return false; end if;
      if (payload - array['plan_id','exam_date','subject_ids','daily_new_questions','daily_review_questions','plan_version','exam_schedule']) <> '{}'::jsonb then return false; end if;

      if not public.study_json_is_uuid(payload->'plan_id')
         or (payload->>'plan_id') <> aggregate_id then
        return false;
      end if;
      if not public.study_json_is_date(payload->'exam_date') then return false; end if;
      if jsonb_typeof(payload->'subject_ids') <> 'array' then return false; end if;
      if jsonb_array_length(payload->'subject_ids') < 1 then return false; end if;
      if exists (
        select 1 from jsonb_array_elements(payload->'subject_ids') as t(value)
        where jsonb_typeof(value) <> 'string'
           or (value #>> '{}') not in ('accounting','auditing','taxation','economic_law','financial_management','strategy')
      ) then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'daily_new_questions') then return false; end if;
      if not public.study_json_is_nonneg_int(payload->'daily_review_questions') then return false; end if;
      if not public.study_json_is_positive_int(payload->'plan_version') then return false; end if;

      if jsonb_typeof(payload->'exam_schedule') <> 'array' then return false; end if;
      for q in select * from jsonb_array_elements(payload->'exam_schedule') loop
        if jsonb_typeof(q) <> 'object'
           or not (q ?& array['exam_id','scheduled_date'])
           or (q - array['exam_id','scheduled_date']) <> '{}'::jsonb
           or not public.study_json_is_uuid(q->'exam_id')
           or not public.study_json_is_date(q->'scheduled_date') then
          return false;
        end if;
      end loop;

    else
      return false;
  end case;

  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Allow-list (管理员通过 Dashboard/SQL 维护，业务两端只读自己的标记).
-- ---------------------------------------------------------------------------

create table public.allowed_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Immutable study event store.
-- ---------------------------------------------------------------------------

create table public.study_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  event_hash text not null check (event_hash ~ '^[0-9a-f]{64}$'),
  event_type text not null check (event_type in (
    'attempt.submitted',
    'attempt.self_graded',
    'session.checkpointed',
    'session.finalized',
    'favorite.changed',
    'plan.changed'
  )),
  aggregate_id text not null check (char_length(aggregate_id) between 1 and 64),
  payload jsonb not null check (
    public.study_event_envelope_bytes(user_id, event_id, event_type, aggregate_id, payload, schema_version, device_id, client_at) <= 4194304
    and public.study_event_payload_is_valid(event_type, payload, event_id, aggregate_id)
  ),
  schema_version integer not null check (schema_version in (1, 2)),
  device_id uuid not null,
  client_at timestamptz not null,
  server_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

-- Sync pagination scans (keyset ordered by (server_at, event_id)); the index is
-- only for lookups and must never be treated as a commit-visibility high-water
-- mark.
create index study_events_sync_scan_idx
  on public.study_events (user_id, server_at, event_id);

create index study_events_aggregate_idx
  on public.study_events (user_id, event_type, aggregate_id);

-- ---------------------------------------------------------------------------
-- Per-user event quota. This is an internal counter, not a second business
-- fact table; the frontend has no privilege on it. A row lock serialises all
-- inserts for one user, making the 200,000 boundary concurrency-safe.
-- ---------------------------------------------------------------------------

create table public.user_event_quotas (
  user_id uuid primary key references auth.users(id) on delete cascade,
  used bigint not null default 0 check (used between 0 and 200000)
);

create or replace function public.enforce_study_event_quota()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  used bigint;
begin
  -- Get-or-create the counter while taking a row lock. The no-op conflict
  -- update ensures concurrent inserts for the same user are serialised.
  insert into public.user_event_quotas (user_id, used)
  values (new.user_id, 0)
  on conflict (user_id) do update set user_id = excluded.user_id
  returning public.user_event_quotas.used into used;

  -- Idempotent retry of an already-stored event must neither be counted nor
  -- be rejected when the quota is full; ON CONFLICT DO NOTHING or a plain PK
  -- conflict will finish the duplicate handling.
  if exists (
    select 1 from public.study_events
    where user_id = new.user_id and event_id = new.event_id
  ) then
    return new;
  end if;

  if used >= 200000 then
    raise exception 'study events quota exceeded for user %', new.user_id
      using errcode = '54000';
  end if;

  update public.user_event_quotas
  set used = public.user_event_quotas.used + 1
  where public.user_event_quotas.user_id = new.user_id;

  return new;
end;
$$;

create trigger study_events_quota_trigger
before insert on public.study_events
for each row execute function public.enforce_study_event_quota();

-- ---------------------------------------------------------------------------
-- Row level security. All business tables are force-RLS so the owner path in
-- development cannot silently bypass the same checks the frontend uses.
-- ---------------------------------------------------------------------------

alter table public.allowed_users enable row level security;
alter table public.allowed_users force row level security;

alter table public.study_events enable row level security;
alter table public.study_events force row level security;

alter table public.user_event_quotas enable row level security;
alter table public.user_event_quotas force row level security;

-- A member may read only their own allow-list row.
create policy "allowed_users_select_self"
  on public.allowed_users
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Members may read their own events. The allow-list is re-checked on every
-- query, so removing a member takes effect on their very next request.
create policy "study_events_select_own_when_allowed"
  on public.study_events
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (select 1 from public.allowed_users where user_id = (select auth.uid()))
  );

create policy "study_events_insert_own_when_allowed"
  on public.study_events
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.allowed_users where user_id = (select auth.uid()))
  );

-- No UPDATE or DELETE policy is granted: the event log is immutable to API
-- roles. The internal quota table is deliberately left with no policy (deny).

-- ---------------------------------------------------------------------------
-- Column-level grants. Start from a hard deny for every role (including
-- authenticated), then grant only the minimum columns. This leaves no table
-- privilege such as TRUNCATE / TRIGGER / MAINTAIN / REFERENCES on API roles.
-- ---------------------------------------------------------------------------

revoke all on public.study_events from public, anon, authenticated;
revoke all on public.allowed_users from public, anon, authenticated;
-- The internal quota table is invisible and unwritable to every API role.
revoke all on public.user_event_quotas from public, anon, authenticated;

grant select (user_id, event_id, event_hash, event_type, aggregate_id, payload,
              schema_version, device_id, client_at, server_at)
  on public.study_events to authenticated;

grant insert (user_id, event_id, event_hash, event_type, aggregate_id, payload,
              schema_version, device_id, client_at)
  on public.study_events to authenticated;

grant select (user_id, created_at) on public.allowed_users to authenticated;

-- New objects created by the migration role (postgres) must not inherit broad
-- API-role grants. This is enforced here rather than relying on Data API
-- auto-exposure configuration.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated;

-- supabase_admin is the local superuser and can create objects too. Revoke the
-- same API-role defaults where the current migration role is allowed to; on a
-- non-superuser local run this cannot ALTER DEFAULT PRIVILEGES for another
-- role, so it degrades to a notice and the db:test runner re-checks it by
-- creating a probe table as supabase_admin itself.
do $$
begin
  execute 'alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated';
  execute 'alter default privileges for role supabase_admin in schema public revoke all on sequences from anon, authenticated';
  execute 'alter default privileges for role supabase_admin in schema public revoke all on functions from anon, authenticated';
exception when insufficient_privilege then
  raise notice 'supabase_admin default privileges not alterable by current role; db:test verifies them directly';
end;
$$;

-- Keep validation helpers callable by authenticated (CHECK constraints and the
-- Data API may evaluate them), but do not expose them to anonymous users and
-- never expose the internal quota trigger function.
revoke all on function public.enforce_study_event_quota() from public, authenticated, anon;

revoke all on function
  public.study_json_is_nonempty_string(jsonb),
  public.study_json_is_subjective_text(jsonb),
  public.study_json_is_hex64(jsonb),
  public.study_json_is_uuid(jsonb),
  public.study_json_is_utc_ms(jsonb),
  public.study_json_is_date(jsonb),
  public.study_json_is_boolean(jsonb),
  public.study_json_is_positive_int(jsonb),
  public.study_json_is_nonneg_int(jsonb),
  public.study_json_is_one_of(jsonb, text[]),
  public.study_answer_variant(jsonb),
  public.study_answer_is_valid(jsonb, text),
  public.study_any_answer_is_valid(jsonb),
  public.study_draft_is_valid(jsonb),
  public.study_final_answer_is_valid(jsonb),
  public.study_canonical_json(jsonb),
  public.study_event_envelope_bytes(uuid, uuid, text, text, jsonb, integer, uuid, timestamptz),
  public.study_event_payload_is_valid(text, jsonb, uuid, text)
  from public, anon;

grant execute on function
  public.study_json_is_nonempty_string(jsonb),
  public.study_json_is_subjective_text(jsonb),
  public.study_json_is_hex64(jsonb),
  public.study_json_is_uuid(jsonb),
  public.study_json_is_utc_ms(jsonb),
  public.study_json_is_date(jsonb),
  public.study_json_is_boolean(jsonb),
  public.study_json_is_positive_int(jsonb),
  public.study_json_is_nonneg_int(jsonb),
  public.study_json_is_one_of(jsonb, text[]),
  public.study_answer_variant(jsonb),
  public.study_answer_is_valid(jsonb, text),
  public.study_any_answer_is_valid(jsonb),
  public.study_draft_is_valid(jsonb),
  public.study_final_answer_is_valid(jsonb),
  public.study_canonical_json(jsonb),
  public.study_event_envelope_bytes(uuid, uuid, text, text, jsonb, integer, uuid, timestamptz),
  public.study_event_payload_is_valid(text, jsonb, uuid, text)
  to authenticated;