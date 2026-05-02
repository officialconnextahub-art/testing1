import { supabase } from '../lib/supabase';

function missingAuthError() {
  return new Error('Missing authenticated user id');
}

export async function fetchIncomingFriendRequests(currentUserId) {
  if (!currentUserId) return { data: [], error: missingAuthError() };
  const result = await supabase
    .from('friend_requests')
    .select('id, sender_id, receiver_id, status, created_at')
    .eq('receiver_id', currentUserId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  // eslint-disable-next-line no-console
  console.log('[friends] incoming requests', {
    currentUserId,
    count: result?.data?.length || 0,
    error: result?.error?.message || null,
  });
  return result;
}

export async function fetchOutgoingPendingRequestUserIds(currentUserId) {
  if (!currentUserId) return { data: [], error: missingAuthError() };
  const { data, error } = await supabase
    .from('friend_requests')
    .select('receiver_id')
    .eq('sender_id', currentUserId)
    .eq('status', 'pending');
  if (error) return { data: [], error };
  return { data: (data || []).map((row) => row.receiver_id), error: null };
}

export async function fetchFriendProfiles(currentUserId) {
  if (!currentUserId) return { data: [], error: missingAuthError() };
  const { data: friendRows, error: friendRowsError } = await supabase
    .from('friends')
    .select('friend_id, created_at')
    .eq('user_id', currentUserId)
    .order('created_at', { ascending: false });
  if (friendRowsError) return { data: [], error: friendRowsError };
  const friendIds = (friendRows || []).map((row) => row.friend_id).filter(Boolean);
  if (!friendIds.length) return { data: [], error: null };

  const { data: profiles, error: profilesError } = await supabase
    .from('profiles')
    .select('id, username, avatar_url')
    .in('id', friendIds);
  if (profilesError) return { data: [], error: profilesError };

  const profileById = new Map((profiles || []).map((p) => [p.id, p]));
  const mapped = friendIds.map((friendId) => {
    const profile = profileById.get(friendId);
    return {
      id: friendId,
      username: profile?.username || `User_${String(friendId).slice(-4)}`,
      avatar_url: profile?.avatar_url || '',
      online: false,
      bio: '',
    };
  });
  return { data: mapped, error: null };
}

export async function searchProfilesForFriends(query, currentUserId) {
  const q = String(query || '').trim();
  if (!q || !currentUserId) return { data: [], error: null };
  return supabase
    .from('profiles')
    .select('id, username, avatar_url')
    .neq('id', currentUserId)
    .ilike('username', `%${q}%`)
    .order('username', { ascending: true })
    .limit(30);
}

export async function sendFriendRequest(targetUserId) {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError) {
    // eslint-disable-next-line no-console
    console.error('INSERT ERROR:', authError);
    return { data: null, error: authError };
  }
  const currentUserId = authData?.user?.id || '';
  if (!currentUserId || !targetUserId) {
    // eslint-disable-next-line no-console
    console.error('Missing IDs');
    return { data: null, error: missingAuthError() };
  }

  const { data, error } = await supabase
    .from('friend_requests')
    .insert([
      {
        sender_id: currentUserId,
        receiver_id: targetUserId,
        status: 'pending',
      },
    ]);
  if (error) {
    // eslint-disable-next-line no-console
    console.error('INSERT ERROR:', error);
    return { data: null, error };
  }
  // eslint-disable-next-line no-console
  console.log('REQUEST SENT');
  return { data, error: null };
}

export async function respondToFriendRequest(requestId, currentUserId, accepted) {
  if (!requestId || !currentUserId) return { data: null, error: missingAuthError() };
  const nextStatus = accepted ? 'accepted' : 'rejected';
  const { data: requestRow, error: requestUpdateError } = await supabase
    .from('friend_requests')
    .update({ status: nextStatus })
    .eq('id', requestId)
    .eq('receiver_id', currentUserId)
    .eq('status', 'pending')
    .select('id, sender_id, receiver_id, status')
    .maybeSingle();
  if (requestUpdateError) return { data: null, error: requestUpdateError };
  if (!requestRow) return { data: null, error: new Error('Request not found or already processed') };

  if (!accepted) return { data: requestRow, error: null };

  const pairs = [
    { user_id: requestRow.sender_id, friend_id: requestRow.receiver_id },
    { user_id: requestRow.receiver_id, friend_id: requestRow.sender_id },
  ];
  const { error: insertFriendsError } = await supabase
    .from('friends')
    .upsert(pairs, { onConflict: 'user_id,friend_id' });
  if (insertFriendsError) return { data: null, error: insertFriendsError };
  return { data: requestRow, error: null };
}

export async function unfriendUsers(currentUserId, targetUserId) {
  if (!currentUserId || !targetUserId) return { data: null, error: missingAuthError() };
  return supabase
    .from('friends')
    .delete()
    .or(`and(user_id.eq.${currentUserId},friend_id.eq.${targetUserId}),and(user_id.eq.${targetUserId},friend_id.eq.${currentUserId})`);
}

export function subscribeToFriendSystem(currentUserId, onChange) {
  if (!currentUserId) return () => {};
  const channel = supabase
    .channel(`friends-system-${currentUserId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'friend_requests' },
      (payload) => {
        const row = payload?.new || payload?.old;
        if (!row) return;
        if (row.sender_id !== currentUserId && row.receiver_id !== currentUserId) return;
        onChange?.(payload);
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'friends' },
      (payload) => {
        const row = payload?.new || payload?.old;
        if (!row) return;
        if (row.user_id !== currentUserId && row.friend_id !== currentUserId) return;
        onChange?.(payload);
      },
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
