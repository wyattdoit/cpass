begin;

insert into auth.users (id)
select ('00000000-0000-4000-8100-' || lpad(account::text, 12, '0'))::uuid
from generate_series(1, 3) as accounts(account);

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

rollback;
