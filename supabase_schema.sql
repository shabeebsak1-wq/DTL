-- Attendly database schema (safe to run more than once)
-- Only shabeebsak1@gmail.com can sign up or read/write data.

create table if not exists public.learners (
  id uuid primary key default gen_random_uuid(),
  usn text not null unique,
  name text not null,
  program text not null default 'CSE',
  card_uid text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.attendance (
  id bigint generated always as identity primary key,
  learner_id uuid references public.learners(id) on delete set null,
  card_uid text not null,
  status text not null check (status in ('present','late','unknown')),
  scanned_at timestamptz not null default now(),
  scan_date date not null default ((now() at time zone 'Asia/Kolkata')::date)
);
create unique index if not exists attendance_one_per_day on public.attendance (learner_id, scan_date) where learner_id is not null;
create index if not exists attendance_date_idx on public.attendance (scan_date);
create index if not exists attendance_learner_idx on public.attendance (learner_id);

create table if not exists public.settings (key text primary key, value text not null);
insert into public.settings(key, value) values ('class_start','09:00'), ('grace_minutes','10') on conflict (key) do nothing;

alter table public.learners enable row level security;
alter table public.attendance enable row level security;
alter table public.settings enable row level security;

grant select, insert, update, delete on public.learners, public.attendance, public.settings to authenticated;
grant usage, select on all sequences in schema public to authenticated;

do $$
declare t text;
begin
  foreach t in array array['learners','attendance','settings'] loop
    if not exists (select 1 from pg_policies where schemaname='public' and tablename=t and policyname='owner only') then
      execute format($p$create policy "owner only" on public.%I for all to authenticated
        using ((select auth.jwt() ->> 'email') = 'shabeebsak1@gmail.com')
        with check ((select auth.jwt() ->> 'email') = 'shabeebsak1@gmail.com')$p$, t);
    end if;
  end loop;
end $$;

-- Block every other email from signing up; auto-confirm the allowed one
create or replace function public.only_allowed_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if lower(new.email) <> 'shabeebsak1@gmail.com' then
    raise exception 'Sign-up is restricted to the Attendly administrator';
  end if;
  new.email_confirmed_at := coalesce(new.email_confirmed_at, now());
  return new;
end $$;
revoke execute on function public.only_allowed_email() from public, anon, authenticated;
create or replace trigger only_allowed_email before insert on auth.users
  for each row execute function public.only_allowed_email();

-- Live updates for the dashboard
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='attendance') then
    alter publication supabase_realtime add table public.attendance;
  end if;
end $$;

select 'Attendly schema ready' as status;
