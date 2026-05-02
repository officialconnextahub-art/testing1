import { supabase } from '../lib/supabase';

function normalizeMessageRow(row) {
  return {
    id: row.id,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    text: row.message || '',
    createdAt: row.created_at,
  };
}

export async function sendMessage(receiverId, text) {
  const body = String(text || '').trim();
  const { data: authData } = await supabase.auth.getUser();
  const senderId = authData?.user?.id;
  if (!senderId || !receiverId || !body) return { data: null, error: new Error('Missing message fields') };

  const { data, error } = await supabase
    .from('messages')
    .insert([
      {
        sender_id: senderId,
        receiver_id: receiverId,
        message: body,
      },
    ])
    .select('id, sender_id, receiver_id, message, created_at')
    .maybeSingle();

  if (error) return { data: null, error };
  return { data: data ? normalizeMessageRow(data) : null, error: null };
}

export async function fetchPrivateMessages(currentUserId, friendId) {
  if (!currentUserId || !friendId) return { data: [], error: null };
  const { data, error } = await supabase
    .from('messages')
    .select('id, sender_id, receiver_id, message, created_at')
    .or(`and(sender_id.eq.${currentUserId},receiver_id.eq.${friendId}),and(sender_id.eq.${friendId},receiver_id.eq.${currentUserId})`)
    .order('created_at', { ascending: true });

  if (error) return { data: [], error };
  return { data: (data || []).map(normalizeMessageRow), error: null };
}

export function subscribeToMessages(currentUserId, onInsert) {
  if (!currentUserId) return () => {};
  const channel = supabase
    .channel(`messages-${currentUserId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages' },
      (payload) => {
        const row = payload?.new;
        if (!row) return;
        if (row.sender_id !== currentUserId && row.receiver_id !== currentUserId) return;
        onInsert?.(normalizeMessageRow(row));
      },
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
