-- Run in Supabase SQL Editor to verify leaderboard data quickly.

-- 1) Check total rows available to leaderboard
select count(*) as profiles_count from public.profiles;

-- 2) Preview leaderboard query used by app
select *
from public.profiles
order by total_xp desc
limit 50;

-- 3) Backfill missing profiles for already-created auth users
insert into public.profiles (id, username, avatar_url)
select
  u.id,
  coalesce(u.raw_user_meta_data->>'full_name', split_part(u.email, '@', 1), 'user_' || right(u.id::text, 6)),
  coalesce(u.raw_user_meta_data->>'avatar_url', '')
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null;

-- 4) Verify again after backfill
select count(*) as profiles_count_after_backfill from public.profiles;

-- 5) If you have legacy `users` table XP, migrate it into profiles.total_xp
update public.profiles p
set total_xp = greatest(coalesce(p.total_xp, 0), coalesce(u.xp, 0))
from public.users u
where u.id = p.id;

-- 6) Verify non-zero leaderboard values
select id, username, total_xp
from public.profiles
order by total_xp desc
limit 50;
