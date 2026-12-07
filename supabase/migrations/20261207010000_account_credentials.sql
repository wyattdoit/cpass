begin;

create table public.account_login_names (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text collate "C" not null unique
);

alter table public.account_login_names enable row level security;
alter table public.account_login_names force row level security;
revoke all on public.account_login_names from public, anon, authenticated, service_role;

create function public.sync_account_login_name()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  login_name text := new.raw_app_meta_data ->> 'cpa_login_username';
begin
  if login_name is not null then
    insert into public.account_login_names (user_id, username)
    values (new.id, lower(login_name collate "C"))
    on conflict (user_id) do update set username = excluded.username;
  end if;
  return new;
end;
$$;

revoke all on function public.sync_account_login_name() from public, anon, authenticated, service_role;

create trigger sync_account_login_name
after insert or update of raw_app_meta_data on auth.users
for each row execute function public.sync_account_login_name();

create function public.find_account_login_email(p_username text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select account.email
  from public.account_login_names as login
  join auth.users as account on account.id = login.user_id
  where login.username = p_username
    and lower(account.raw_app_meta_data ->> 'cpa_login_username' collate "C") = login.username
    and not account.is_anonymous;
$$;

revoke all on function public.find_account_login_email(text) from public, anon, authenticated, service_role;
grant execute on function public.find_account_login_email(text) to service_role;

create table public.account_registration_quota (
  singleton boolean primary key default true check (singleton),
  window_started_at timestamptz not null,
  attempts integer not null check (attempts between 1 and 100)
);

alter table public.account_registration_quota enable row level security;
alter table public.account_registration_quota force row level security;
revoke all on public.account_registration_quota from public, anon, authenticated, service_role;

create function public.reserve_account_registration()
returns boolean
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  with reservation as (
    insert into public.account_registration_quota as quota (window_started_at, attempts)
    values (date_trunc('hour', statement_timestamp(), 'UTC'), 1)
    on conflict (singleton) do update
      set window_started_at = excluded.window_started_at,
          attempts = case
            when quota.window_started_at = excluded.window_started_at then quota.attempts + 1
            else 1
          end
      where quota.window_started_at < excluded.window_started_at
         or (quota.window_started_at = excluded.window_started_at and quota.attempts < 100)
    returning 1
  )
  select exists (select 1 from reservation);
$$;

revoke all on function public.reserve_account_registration() from public, anon, authenticated, service_role;
grant execute on function public.reserve_account_registration() to service_role;

commit;
