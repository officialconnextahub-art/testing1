-- Run in Supabase SQL Editor.
-- Backend-controlled friend system: requests + accepted friendships.

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now()
);

create table if not exists public.friends (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  friend_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint friends_user_friend_unique unique (user_id, friend_id),
  constraint friends_not_self check (user_id <> friend_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists friend_requests_receiver_pending_idx on public.friend_requests (receiver_id, status, created_at desc);
create index if not exists friend_requests_sender_pending_idx on public.friend_requests (sender_id, status, created_at desc);
create index if not exists friends_user_idx on public.friends (user_id, created_at desc);
create index if not exists friends_friend_idx on public.friends (friend_id, created_at desc);
create index if not exists messages_sender_receiver_created_idx on public.messages (sender_id, receiver_id, created_at asc);
create index if not exists messages_receiver_sender_created_idx on public.messages (receiver_id, sender_id, created_at asc);

-- Prevent duplicate pending requests for a pair in either direction.
create unique index if not exists friend_requests_pending_pair_unique
on public.friend_requests (least(sender_id, receiver_id), greatest(sender_id, receiver_id))
where status = 'pending';

alter table public.friend_requests enable row level security;
alter table public.friends enable row level security;
alter table public.messages enable row level security;

grant select, insert on table public.messages to authenticated;

drop policy if exists "friend_requests_select_own" on public.friend_requests;
create policy "friend_requests_select_own"
on public.friend_requests
for select
to authenticated
using (auth.uid() = sender_id or auth.uid() = receiver_id);

drop policy if exists "friend_requests_insert_sender" on public.friend_requests;
create policy "friend_requests_insert_sender"
on public.friend_requests
for insert
to authenticated
with check (auth.uid() = sender_id and sender_id <> receiver_id);

drop policy if exists "friend_requests_update_receiver" on public.friend_requests;
create policy "friend_requests_update_receiver"
on public.friend_requests
for update
to authenticated
using (auth.uid() = receiver_id)
with check (auth.uid() = receiver_id);

drop policy if exists "friends_select_own" on public.friends;
create policy "friends_select_own"
on public.friends
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "friends_insert_own" on public.friends;
create policy "friends_insert_own"
on public.friends
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "friends_delete_pair_owner" on public.friends;
create policy "friends_delete_pair_owner"
on public.friends
for delete
to authenticated
using (
  auth.uid() = user_id
  or auth.uid() = friend_id
);

drop policy if exists "messages_select_own" on public.messages;
create policy "messages_select_own"
on public.messages
for select
to authenticated
using (
  auth.uid() = sender_id
  or auth.uid() = receiver_id
);

drop policy if exists "messages_insert_sender" on public.messages;
create policy "messages_insert_sender"
on public.messages
for insert
to authenticated
with check (
  auth.uid() = sender_id
  and sender_id <> receiver_id
);
