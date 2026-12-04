create table public.subjective_grading_quota (
  singleton boolean primary key default true check (singleton),
  reserved_on date not null,
  reserved_user_ids uuid[] not null check (cardinality(reserved_user_ids) between 1 and 200)
);

alter table public.subjective_grading_quota enable row level security;
alter table public.subjective_grading_quota force row level security;
revoke all on public.subjective_grading_quota from public, anon, authenticated, service_role;

create function public.consume_subjective_grading_quota(p_user_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  -- At most one day's reservations are kept. Each UUID represents one call.
  -- Check that the account exists at reservation time. Deleting the account
  -- still leaves its reservations counted toward the project's daily limit.
  with reservation as (
    insert into public.subjective_grading_quota as quota (reserved_on, reserved_user_ids)
    select (clock_timestamp() at time zone 'Asia/Shanghai')::date, array[p_user_id]
    where exists (select 1 from auth.users where id = p_user_id)
    -- The singleton conflict locks the current row before checking both limits.
    on conflict (singleton) do update
      set reserved_on = excluded.reserved_on,
          reserved_user_ids = case
            when quota.reserved_on = excluded.reserved_on then array_append(quota.reserved_user_ids, p_user_id)
            else excluded.reserved_user_ids
          end
      where quota.reserved_on < excluded.reserved_on
         or (quota.reserved_on = excluded.reserved_on
             and cardinality(quota.reserved_user_ids) < 200
             and cardinality(array_positions(quota.reserved_user_ids, p_user_id)) < 100)
    returning 1
  )
  select exists (select 1 from reservation);
$$;

revoke all on function public.consume_subjective_grading_quota(uuid) from public, anon, authenticated, service_role;
grant execute on function public.consume_subjective_grading_quota(uuid) to service_role;
