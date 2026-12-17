-- Resibo database. Paste all of this into Supabase > SQL Editor and press Run.
-- Safe to run again: it never deletes your entries.

-- One row per month of entries, plus one for accounts and one for sweldo and bills.
create table if not exists public.docs (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null check (id ~ '^(accounts|plan|m-[0-9]{4}-[0-9]{2})$'),
  items      jsonb not null default '{}'::jsonb check (jsonb_typeof(items) = 'object' and pg_column_size(items) < 2000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Each person can reach only their own rows.
alter table public.docs enable row level security;
revoke all on public.docs from anon, authenticated;
grant select, insert, update on public.docs to authenticated;

drop policy if exists "read own" on public.docs;
drop policy if exists "add own" on public.docs;
drop policy if exists "change own" on public.docs;
create policy "read own" on public.docs for select to authenticated using ((select auth.uid()) = user_id);
create policy "add own" on public.docs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "change own" on public.docs for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Saves a few entries without touching the rest of the month. An entry set to null is removed.
create or replace function public.drop_nulls(j jsonb) returns jsonb
language sql immutable set search_path = ''
as $$ select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(j) where value <> 'null'::jsonb $$;

create or replace function public.put_items(p_id text, p_items jsonb) returns void
language sql security invoker set search_path = ''
as $$
  insert into public.docs as d (user_id, id, items)
  values (auth.uid(), p_id, public.drop_nulls(p_items))
  on conflict (user_id, id) do update
    set items = public.drop_nulls(d.items || p_items), updated_at = now();
$$;
revoke all on function public.put_items(text, jsonb) from public, anon;
grant execute on function public.put_items(text, jsonb) to authenticated;

-- Counts scans per day, so a mistake can't run up your Claude bill. Only the scan function can use it.
create table if not exists public.scans (
  user_id uuid not null references auth.users (id) on delete cascade,
  day     date not null,
  n       int  not null default 0,
  primary key (user_id, day)
);
alter table public.scans enable row level security;
revoke all on public.scans from anon, authenticated;
grant select, insert, update on public.scans to service_role;

create or replace function public.use_scan(p_user uuid, p_limit int) returns boolean
language sql security invoker set search_path = ''
as $$
  with hit as (
    insert into public.scans as s (user_id, day, n)
    select p_user, (now() at time zone 'Asia/Manila')::date, 1 where p_limit > 0
    on conflict (user_id, day) do update set n = s.n + 1 where s.n < p_limit
    returning 1
  )
  select exists (select 1 from hit);
$$;
revoke all on function public.use_scan(uuid, int) from public, anon, authenticated;
grant execute on function public.use_scan(uuid, int) to service_role;
