import { supabase } from '../lib/supabase';

const GAME_XP_COLUMN_BY_KEY = {
  truth_or_dare: 'truth_or_dare_xp',
  quiz_battle: 'quiz_battle_xp',
  would_you_rather: 'would_you_rather_xp',
  rapid_fire: 'rapid_fire_xp',
  mind_match: 'mind_match_xp',
  emoji_battle: 'emoji_battle_xp',
  guess_the_no: 'guess_the_no_xp',
  tic_tac_toe: 'tic_tac_toe_xp',
};

const BASE_SELECT = [
  'id',
  'username',
  'bio',
  'avatar_url',
  'total_xp',
  'truth_or_dare_xp',
  'quiz_battle_xp',
  'would_you_rather_xp',
  'rapid_fire_xp',
  'mind_match_xp',
  'emoji_battle_xp',
  'guess_the_no_xp',
  'tic_tac_toe_xp',
  'updated_at',
].join(', ');

function buildDefaultProfile(user) {
  const username =
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    user?.email?.split('@')[0] ||
    `user_${String(user?.id || '').slice(-6)}`;
  const avatarUrl = user?.user_metadata?.avatar_url || '';
  return {
    id: user.id,
    username,
    bio: '',
    avatar_url: avatarUrl,
    total_xp: 0,
    truth_or_dare_xp: 0,
    quiz_battle_xp: 0,
    would_you_rather_xp: 0,
    rapid_fire_xp: 0,
    mind_match_xp: 0,
    emoji_battle_xp: 0,
    guess_the_no_xp: 0,
    tic_tac_toe_xp: 0,
  };
}

export async function ensureProfileRow(user, overrides = {}) {
  if (!user?.id) return { data: null, error: new Error('Missing user id') };
  const { data: existing, error: existingError } = await fetchProfileById(user.id);
  if (existingError) return { data: null, error: existingError };
  if (existing) {
    return { data: existing, error: null };
  }

  const base = buildDefaultProfile(user);
  const payload = {
    ...base,
    ...overrides,
    id: user.id,
  };
  return supabase
    .from('profiles')
    .insert(payload)
    .select(BASE_SELECT)
    .maybeSingle();
}

export async function fetchTopProfiles(limit = 50, orderBy = 'total_xp') {
  const safeOrderColumn = 'total_xp';
  return supabase
    .from('profiles')
    .select('*')
    .order(safeOrderColumn, { ascending: false })
    .order('total_xp', { ascending: false })
    .limit(limit);
}

export async function fetchProfileById(userId) {
  if (!userId) return { data: null, error: new Error('Missing user id') };
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error) {
    // eslint-disable-next-line no-console
    console.error('PROFILE ERROR:', error);
  }
  return { data, error };
}

export async function updateProfileFields(userId, partial) {
  if (!userId || !partial || typeof partial !== 'object') return { data: null, error: null };
  const { data, error } = await supabase
    .from('profiles')
    .update(partial)
    .eq('id', userId)
    .select('*')
    .single();
  if (error) {
    // eslint-disable-next-line no-console
    console.error('PROFILE ERROR:', error);
  }
  return { data, error };
}

export async function syncXpGain(userId, xpDelta, gameKey) {
  if (!userId || !Number.isFinite(xpDelta) || xpDelta <= 0) return { data: null, error: null };
  const { data: existing, error: fetchError } = await fetchProfileById(userId);
  if (fetchError) return { data: null, error: fetchError };
  if (!existing) return { data: null, error: new Error('Profile not found') };

  const patch = {
    total_xp: Math.max(0, Number(existing.total_xp || 0) + xpDelta),
  };
  if (gameKey && GAME_XP_COLUMN_BY_KEY[gameKey]) {
    const column = GAME_XP_COLUMN_BY_KEY[gameKey];
    patch[column] = Math.max(0, Number(existing[column] || 0) + xpDelta);
  }
  return updateProfileFields(userId, patch);
}

export async function handleWin(userId, xpDelta) {
  if (!userId) return { data: null, error: new Error('Missing user id') };
  const parsedXpDelta = Number(xpDelta);
  if (!Number.isFinite(parsedXpDelta) || parsedXpDelta <= 0) {
    return { data: null, error: new Error('Invalid xp delta') };
  }
  const { data: existing, error: fetchError } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (fetchError) {
    // eslint-disable-next-line no-console
    console.error('PROFILE ERROR:', fetchError);
    // eslint-disable-next-line no-console
    console.error('[profiles] handleWin fetch failed', fetchError);
    return { data: null, error: fetchError };
  }
  if (!existing) {
    const notFoundError = new Error('Profile not found');
    // eslint-disable-next-line no-console
    console.error('[profiles] handleWin profile missing', { userId });
    return { data: null, error: notFoundError };
  }

  const nextTotalXp = Number(existing.total_xp || 0) + parsedXpDelta;

  const patch = {
    total_xp: nextTotalXp,
  }
  const { error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', userId);

  if (error) {
    // eslint-disable-next-line no-console
    console.error('PROFILE ERROR:', error);
    // eslint-disable-next-line no-console
    console.error('[profiles] handleWin update failed', error);
    return { data: null, error };
  }

  return fetchProfileById(userId);
}

export function subscribeToProfilesRealtime(onChange) {
  const channelName = `profiles-leaderboard-realtime-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'profiles' },
      (payload) => {
        onChange?.(payload);
      },
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
