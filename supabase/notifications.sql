-- Resibo notifications. Run schema.sql first, then paste all of this into Supabase > SQL Editor and press Run.
-- Safe to run again.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- The keys that sign your notifications. The remind function makes them by itself the first time.
create table if not exists public.push_keys (
  id          int primary key default 1 check (id = 1),
  url         text not null,
  public_key  text not null,
  private_key jsonb not null,
  token       text not null default (gen_random_uuid()::text || gen_random_uuid()::text)
);
-- Phones that asked for notifications.
create table if not exists public.push_subs (
  endpoint   text primary key check (length(endpoint) < 1000),
  user_id    uuid not null references auth.users (id) on delete cascade,
  p256dh     text not null check (length(p256dh) between 80 and 100),
  auth       text not null check (length(auth) between 20 and 40),
  created_at timestamptz not null default now()
);
-- One row per person per day, so a reminder is never sent twice.
create table if not exists public.push_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  day     date not null,
  primary key (user_id, day)
);

-- Only the remind function can read these tables.
alter table public.push_keys enable row level security;
alter table public.push_subs enable row level security;
alter table public.push_log  enable row level security;
revoke all on public.push_keys, public.push_subs, public.push_log from anon, authenticated;
grant select, insert, update, delete on public.push_keys, public.push_subs, public.push_log to service_role;
grant select on public.docs to service_role;

-- A signed-in person adds or removes the phone they are holding.
create or replace function public.save_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_endpoint !~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then
    raise exception 'unknown notification service';
  end if;
  delete from public.push_subs where endpoint = p_endpoint;
  if (select count(*) from public.push_subs where user_id = auth.uid()) >= 10 then
    delete from public.push_subs where endpoint = (select endpoint from public.push_subs where user_id = auth.uid() order by created_at limit 1);
  end if;
  insert into public.push_subs (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth);
end $$;

create or replace function public.drop_push(p_endpoint text) returns void
language sql security definer set search_path = ''
as $$ delete from public.push_subs where endpoint = p_endpoint and user_id = auth.uid() $$;

revoke all on function public.save_push(text, text, text) from public, anon;
revoke all on function public.drop_push(text) from public, anon;
grant execute on function public.save_push(text, text, text) to authenticated;
grant execute on function public.drop_push(text) to authenticated;

-- Wakes the remind function. Does nothing until notifications are turned on once in the app.
create or replace function public.run_push() returns void
language sql security definer set search_path = ''
as $$
  select net.http_post(
    url := k.url,
    body := '{"act":"run"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-resibo', k.token),
    timeout_milliseconds := 60000
  ) from public.push_keys k;
$$;
revoke all on function public.run_push() from public, anon, authenticated;

-- 8:05 in the morning in the Philippines. The 9:05 and 10:05 runs only retry if the first one failed.
select cron.schedule('resibo-reminders', '5 0-2 * * *', 'select public.run_push()');
