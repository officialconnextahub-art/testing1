import { supabase } from '../lib/supabase';

export async function updateUserXP(userId, xpDelta) {
  if (!userId || !Number.isFinite(xpDelta) || xpDelta <= 0) return { data: null, error: null };
  const { data: existing, error: fetchError } = await supabase.from('users').select('xp').eq('id', userId).maybeSingle();
  if (fetchError) return { data: null, error: fetchError };
  const nextXp = Math.max(0, Number(existing?.xp || 0) + xpDelta);
  return supabase.from('users').update({ xp: nextXp }).eq('id', userId);
}

