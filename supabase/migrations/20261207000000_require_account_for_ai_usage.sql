begin;

create or replace function public.get_subjective_grading_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  account_id uuid := auth.uid();
begin
  if not exists (
    select 1 from auth.users as account
    where account.id = account_id and not account.is_anonymous
  ) then
    raise insufficient_privilege using message = 'Please sign in to view AI usage';
  end if;

  return jsonb_build_object(
    'today_used', coalesce((
      select cardinality(array_positions(quota.reserved_user_ids, account_id))
      from public.subjective_grading_quota as quota
      where quota.reserved_on = (now() at time zone 'Asia/Shanghai')::date
    ), 0),
    'total_used', coalesce((
      select usage.total_used
      from public.subjective_grading_usage as usage
      where usage.user_id = account_id
    ), 0)
  );
end;
$$;

commit;
