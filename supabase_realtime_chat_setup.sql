-- Realtime chat persistence + cleanup support
-- Run in Supabase SQL Editor (safe: IF NOT EXISTS everywhere)

create table if not exists public.realtime_room_messages (
  id text primary key,
  room_id text not null,
  room_type text not null check (room_type in ('game', 'random')),
  sender_id text,
  message_text text not null,
  created_at timestamptz not null default now()
);

create index if not exists realtime_room_messages_room_idx
  on public.realtime_room_messages (room_id, created_at desc);

create index if not exists realtime_room_messages_type_idx
  on public.realtime_room_messages (room_type, created_at desc);

create table if not exists public.friend_chat_messages (
  id text primary key,
  room_id text not null,
  user_a text not null,
  user_b text not null,
  sender_id text not null,
  message_text text not null,
  created_at timestamptz not null default now()
);

create index if not exists friend_chat_messages_room_idx
  on public.friend_chat_messages (room_id, created_at desc);

create index if not exists friend_chat_messages_pair_idx
  on public.friend_chat_messages (user_a, user_b, created_at desc);

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'realtime_room_messages'
  ) then
    execute 'alter publication supabase_realtime add table public.realtime_room_messages';
  end if;
end $$;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'friend_chat_messages'
  ) then
    execute 'alter publication supabase_realtime add table public.friend_chat_messages';
  end if;
end $$;
