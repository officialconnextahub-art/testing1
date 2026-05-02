-- Run in Supabase SQL Editor once.
-- Creates a single-source profile table for realtime leaderboard + profile sync.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null default 'user',
  bio text not null default '',
  avatar_url text not null default '',
  total_xp integer not null default 0,
  truth_or_dare_xp integer not null default 0,
  quiz_battle_xp integer not null default 0,
  would_you_rather_xp integer not null default 0,
  rapid_fire_xp integer not null default 0,
  mind_match_xp integer not null default 0,
  emoji_battle_xp integer not null default 0,
  guess_the_no_xp integer not null default 0,
  tic_tac_toe_xp integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
add column if not exists bio text not null default '';

alter table public.profiles
drop column if exists streak,
drop column if exists xcoin,
drop column if exists last_active_date,
drop column if exists streak_count,
drop column if exists current_streak;

create index if not exists profiles_total_xp_desc_idx on public.profiles (total_xp desc);

create or replace function public.set_profiles_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_profiles_updated_at();

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "Allow public read" on public.profiles;
create policy "Allow public read"
on public.profiles
for select
to anon, authenticated
using (true);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
on public.profiles
for insert
to authenticated
with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
on public.profiles
for update
to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);
