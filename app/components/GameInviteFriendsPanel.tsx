import React, { useEffect, useMemo, useState } from 'react';
import { fetchFriendProfiles } from '../../services/friends';
import { useRealtime } from '../context/RealtimeContext';

export type GameFriendRow = { id: string; username: string; avatar_url?: string };

type GameInviteFriendsPanelProps = {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
};

function getCurrentUserId() {
  return (
    localStorage.getItem('connexta_auth_current_account')?.trim() ||
    sessionStorage.getItem('connextaUserId')?.trim() ||
    ''
  );
}

export function GameInviteFriendsPanel({
  title = 'Friends',
  subtitle,
  onBack,
}: GameInviteFriendsPanelProps) {
  const { onlineUserIds } = useRealtime();
  const [friends, setFriends] = useState<GameFriendRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const uid = getCurrentUserId();
      if (!uid || uid === 'guest') {
        if (!cancelled) setLoading(false);
        return;
      }
      const { data, error } = await fetchFriendProfiles(uid);
      if (cancelled) return;
      if (error) {
        setFriends([]);
      } else {
        setFriends(Array.isArray(data) ? data : []);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(
    () =>
      friends.map((f) => ({
        ...f,
        isOnline: onlineUserIds.has(String(f.id)),
      })),
    [friends, onlineUserIds],
  );

  return (
    <div className="w-full max-w-xl mx-auto space-y-4">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-white">{title}</h2>
        {subtitle ? <p className="text-gray-400 mt-1 text-sm">{subtitle}</p> : null}
      </div>

      <div className="bg-gray-800/80 border border-gray-700 rounded-xl p-4 space-y-3">
        {loading ? (
          <div className="flex justify-center py-8">
            <div className="w-10 h-10 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-4">No friends yet — add friends from the Friends tab.</p>
        ) : (
          rows.map((friend) => (
            <div
              key={friend.id}
              className="bg-gray-900 border border-gray-700 rounded-lg px-3 py-3 flex items-center gap-3"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {friend.avatar_url ? (
                  <img src={friend.avatar_url} alt="" className="w-10 h-10 rounded-full object-cover shrink-0 bg-gray-700" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-gray-700 flex items-center justify-center shrink-0 text-lg">👤</div>
                )}
                <div className="text-left min-w-0">
                  <span className="font-semibold block truncate text-white">{friend.username}</span>
                  <span className={`text-xs ${friend.isOnline ? 'text-emerald-400' : 'text-gray-500'}`}>
                    {friend.isOnline ? 'Online' : 'Offline'}
                  </span>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="w-full rounded-xl border border-gray-700 px-4 py-2 text-sm text-gray-300 hover:border-gray-500 transition-colors"
        >
          Back
        </button>
      ) : null}
    </div>
  );
}
