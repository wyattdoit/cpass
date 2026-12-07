begin;

insert into auth.users (id)
select ('00000000-0000-4000-8100-' || lpad(account::text, 12, '0'))::uuid
from generate_series(1, 3) as accounts(account);

insert into auth.users (id, is_anonymous)
values ('00000000-0000-4000-8100-000000000004', true);

do $$
begin
  if has_function_privilege('anon', 'public.consume_subjective_grading_quota(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.consume_subjective_grading_quota(uuid)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.consume_subjective_grading_quota(uuid)', 'EXECUTE') then
    raise exception 'TEST FAILED: only service_role may reserve a grading call';
  end if;

  if has_table_privilege('anon', 'public.subjective_grading_quota', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated', 'public.subjective_grading_quota', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('service_role', 'public.subjective_grading_quota', 'SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'TEST FAILED: API roles may not access the quota state directly';
  end if;

  if has_function_privilege('anon', 'public.get_subjective_grading_usage()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.get_subjective_grading_usage()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.record_subjective_grading_usage()', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.subjective_grading_usage', 'SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'TEST FAILED: authenticated accounts may read their usage through the RPC only';
  end if;
end $$;

set local role service_role;

do $$
declare
  grading_user uuid;
begin
  if public.consume_subjective_grading_quota(null) is distinct from false
     or public.consume_subjective_grading_quota('00000000-0000-4000-8100-000000000012') is distinct from false then
    raise exception 'TEST FAILED: invalid accounts cannot consume grading quota';
  end if;

  for account in 1..2 loop
    grading_user := ('00000000-0000-4000-8100-' || lpad(account::text, 12, '0'))::uuid;
    for attempt in 1..100 loop
      if public.consume_subjective_grading_quota(grading_user) is distinct from true then
        raise exception 'TEST FAILED: account % reservation % should be granted', account, attempt;
      end if;
    end loop;
    if public.consume_subjective_grading_quota(grading_user) is distinct from false then
      raise exception 'TEST FAILED: account % exceeded 100 reservations', account;
    end if;
  end loop;

  if public.consume_subjective_grading_quota('00000000-0000-4000-8100-000000000003') is distinct from false then
    raise exception 'TEST FAILED: project exceeded 200 reservations';
  end if;
end $$;

reset role;

update public.subjective_grading_quota
set reserved_on = (clock_timestamp() at time zone 'Asia/Shanghai')::date - 1;

set local role service_role;

do $$
begin
  if public.consume_subjective_grading_quota('00000000-0000-4000-8100-000000000001') is distinct from true then
    raise exception 'TEST FAILED: both quotas should reset on a new Shanghai day';
  end if;
end $$;

reset role;
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8100-000000000001","role":"authenticated"}', true);
  if public.get_subjective_grading_usage() is distinct from '{"today_used":1,"total_used":101}'::jsonb then
    raise exception 'TEST FAILED: cumulative usage should persist and count only granted reservations';
  end if;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8100-000000000002","role":"authenticated"}', true);
  if public.get_subjective_grading_usage() is distinct from '{"today_used":0,"total_used":100}'::jsonb then
    raise exception 'TEST FAILED: daily usage should reset independently of cumulative usage';
  end if;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8100-000000000003","role":"authenticated"}', true);
  if public.get_subjective_grading_usage() is distinct from '{"today_used":0,"total_used":0}'::jsonb then
    raise exception 'TEST FAILED: another account’s usage should not be reported';
  end if;

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8100-000000000004","role":"authenticated","is_anonymous":true}', true);
  begin
    perform public.get_subjective_grading_usage();
    raise exception 'TEST FAILED: anonymous accounts cannot read grading usage';
  exception when insufficient_privilege then
    null;
  end;

  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  begin
    perform public.get_subjective_grading_usage();
    raise exception 'TEST FAILED: accounts without a user ID cannot read grading usage';
  exception when insufficient_privilege then
    null;
  end;
end $$;

rollback;
