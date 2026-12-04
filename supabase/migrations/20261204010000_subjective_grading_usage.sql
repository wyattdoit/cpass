begin;

create table public.subjective_grading_usage (
  user_id uuid primary key references auth.users (id) on delete cascade,
  total_used bigint not null check (total_used > 0)
);

alter table public.subjective_grading_usage enable row level security;
alter table public.subjective_grading_usage force row level security;
revoke all on public.subjective_grading_usage from public, anon, authenticated, service_role;

create function public.record_subjective_grading_usage()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  -- A granted reservation always appends the caller or starts a new day with just the caller.
  insert into public.subjective_grading_usage as usage (user_id, total_used)
  values (new.reserved_user_ids[cardinality(new.reserved_user_ids)], 1)
  on conflict (user_id) do update set total_used = usage.total_used + 1;
  return null;
end;
$$;

revoke all on function public.record_subjective_grading_usage() from public, anon, authenticated, service_role;

create trigger record_subjective_grading_usage
after insert or update of reserved_user_ids on public.subjective_grading_quota
for each row execute function public.record_subjective_grading_usage();

-- The trigger's table lock keeps new reservations out until the backfill commits.
insert into public.subjective_grading_usage (user_id, total_used)
select reserved.user_id, count(*)
from public.subjective_grading_quota as quota
cross join lateral unnest(quota.reserved_user_ids) as reserved(user_id)
join auth.users as account on account.id = reserved.user_id
group by reserved.user_id;

create function public.get_subjective_grading_usage()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'today_used', coalesce((
      select cardinality(array_positions(quota.reserved_user_ids, auth.uid()))
      from public.subjective_grading_quota as quota
      where quota.reserved_on = (now() at time zone 'Asia/Shanghai')::date
    ), 0),
    'total_used', coalesce((
      select usage.total_used
      from public.subjective_grading_usage as usage
      where usage.user_id = auth.uid()
    ), 0)
  );
$$;

revoke all on function public.get_subjective_grading_usage() from public, anon, authenticated, service_role;
grant execute on function public.get_subjective_grading_usage() to authenticated;

commit;
