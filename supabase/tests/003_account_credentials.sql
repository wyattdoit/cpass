begin;

do $$
begin
  if has_function_privilege('anon', 'public.find_account_login_email(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.find_account_login_email(text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.find_account_login_email(text)', 'EXECUTE') then
    raise exception 'TEST FAILED: only service_role may look up account email';
  end if;
  if has_function_privilege('anon', 'public.reserve_account_registration()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.reserve_account_registration()', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.reserve_account_registration()', 'EXECUTE') then
    raise exception 'TEST FAILED: only service_role may reserve account registration';
  end if;
end $$;

insert into auth.users (id, email, raw_app_meta_data)
values ('00000000-0000-4000-8100-000000000101', 'account@example.test', '{"cpa_login_username":"Exam_备考"}');

do $$
begin
  insert into auth.users (id, email, raw_app_meta_data)
  values ('00000000-0000-4000-8100-000000000102', 'second@example.test', '{"cpa_login_username":"exam_备考"}');
  raise exception 'TEST FAILED: login username must be unique regardless of case';
exception when unique_violation then
  null;
end $$;

insert into public.account_registration_quota (window_started_at, attempts)
values (date_trunc('hour', statement_timestamp(), 'UTC'), 99)
on conflict (singleton) do update
  set window_started_at = excluded.window_started_at, attempts = excluded.attempts;

set local role service_role;
do $$
begin
  if public.find_account_login_email('exam_备考') is distinct from 'account@example.test' then
    raise exception 'TEST FAILED: normalized username lookup must use the stored auth account';
  end if;
  if public.reserve_account_registration() is distinct from true
     or public.reserve_account_registration() is distinct from false then
    raise exception 'TEST FAILED: hourly registration limit must reject the 101st attempt';
  end if;
end $$;

rollback;
