import { supabase } from '../lib/supabase';
import { ensureProfileRow } from './profiles';

export async function ensureUserRow(user, overrides = {}) {
  if (!user?.id) return { data: null, error: new Error('Missing user id') };
  const username =
    overrides.username ||
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    user.email?.split('@')[0] ||
    `user_${user.id.slice(-6)}`;
  const avatarUrl = overrides.avatar_url || user.user_metadata?.avatar_url || '';
  const userRowResult = await supabase.from('users').upsert(
    {
      id: user.id,
      username,
      avatar_url: avatarUrl,
    },
    { onConflict: 'id' },
  );
  await ensureProfileRow(user, { username, avatar_url: avatarUrl });
  return userRowResult;
}

export async function fetchTopUsers(limit = 100) {
  return supabase
    .from('users')
    .select('id, username, avatar_url, xp, created_at')
    .order('xp', { ascending: false })
    .limit(limit);
}

