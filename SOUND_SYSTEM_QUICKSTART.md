# Sound System - Quick Start

## What Was Added

✅ **Professional minimal sound system** integrated across the entire app with user preferences, caching, and smart cooldowns.

---

## For Users

Sound effects are now available throughout the app with a toggle in **Profile → Settings**.

- 🎵 Button clicks: Soft tap sound
- 💬 Messaging: Send/receive sounds
- 🎮 Game events: Win/loss feedback
- 🔇 All sounds respect your preference

---

## For Developers

### Import & Use

```typescript
// Direct usage (respects sound preference automatically)
import { playSound } from '../utils/sound';

playSound('tap');      // Button clicks
playSound('send');     // Message sent
playSound('receive');  // Message received
playSound('success');  // Game won
playSound('fail');     // Game lost
```

### Or with Hook (Recommended)

```typescript
import { useSoundPlay } from '../hooks/useSoundPlay';

function MyComponent() {
  const playSound = useSoundPlay();
  
  return (
    <button onClick={() => playSound('tap')}>
      Click me
    </button>
  );
}
```

### Files Created/Modified

| File | Type | Purpose |
|------|------|---------|
| `src/app/context/SoundContext.tsx` | 📄 New | Global sound preferences |
| `src/app/hooks/useSoundPlay.ts` | 📄 New | Custom hook for sound |
| `src/app/components/SoundToggle.tsx` | 📄 New | UI toggle component |
| `src/app/utils/sound.ts` | ✏️ Enhanced | Better caching, localStorage integration |
| `src/app/components/GameLayout.tsx` | ✏️ Updated | Added sound toggle button |
| `src/app/pages/Profile.tsx` | ✏️ Updated | Added sound toggle in settings |
| `src/main.tsx` | ✏️ Updated | Added SoundProvider wrapper |
| `public/sounds/` | 📁 New | (Create audio files here) |
| `SOUND_SYSTEM.md` | 📄 New | Full documentation |

---

## Audio Files Needed

Add these to `public/sounds/`:

```
tap.wav         - Soft UI click (50-100ms, 0.25 volume)
send.wav        - Message send pop (100-200ms, 0.45 volume)
receive.wav     - Message notification (100-300ms, 0.45 volume)
success.wav     - Win/reward (200-400ms, 0.55 volume)
fail.wav        - Loss/failure (200-400ms, 0.50 volume)
```

**Don't have audio files?** Use free resources:
- https://freesound.org
- https://pixabay.com/sound-effects
- https://www.zapsplat.com

---

## How It Works

### 1. Sound Context Provider (src/main.tsx)
Wraps the app to provide sound preferences globally.

### 2. Sound Utility (src/app/utils/sound.ts)
- Caches Audio elements to prevent repeated instantiation
- Checks localStorage for `soundEnabled` before playing
- Implements cooldown system to prevent spam
- Handles errors gracefully

### 3. Optional Sound Hook (src/app/hooks/useSoundPlay.ts)
Components can use this hook for automatic preference checking.

### 4. Sound Toggle (src/app/components/SoundToggle.tsx)
- Full version (with label) for settings
- Compact icon version for game header
- Updates localStorage and UI seamlessly

---

## Smart Features

✅ **Automatic Caching**: First sound is created, rest reuse same element  
✅ **Cooldown System**: Prevents overlapping/spammy sounds  
✅ **User Preference**: Respects toggle across full session  
✅ **Graceful Fallback**: Works even if audio files missing  
✅ **No SSR Issues**: Hydration-safe context  
✅ **Type Safe**: Full TypeScript support  

---

## Examples

### Message Events (Already Integrated)
```typescript
// Send
const sendMessage = () => {
  playSound('send');
  api.sendMessage(text);
};

// Receive
socket.on('message', (msg) => {
  if (msg.senderId !== userId) playSound('receive');
});
```

### Game Events (Already Integrated)
```typescript
// Win
if (match.winner === userId) playSound('success');

// Loss
if (match.winner && match.winner !== userId) playSound('fail');
```

### UI Clicks (Already Integrated in GameLayout)
```typescript
// All button clicks in games automatically play 'tap'
// No code needed - onClickCapture handles it!
```

---

## Customization

### Change Volume
Edit `SOUND_VOLUME` in `src/app/utils/sound.ts`:
```typescript
const SOUND_VOLUME: Record<SoundType, number> = {
  tap: 0.25,      // Lower = quieter
  send: 0.45,
  receive: 0.45,
  success: 0.55,  // Higher = louder
  fail: 0.5,
};
```

### Change Cooldown
Edit `SOUND_COOLDOWN_MS` in `src/app/utils/sound.ts`:
```typescript
const SOUND_COOLDOWN_MS: Record<SoundType, number> = {
  tap: 50,        // Minimum gap between sounds
  send: 80,
  receive: 120,
  success: 180,   // Longer cooldown = less frequent
  fail: 180,
};
```

### Add New Sound Type
1. Add to `SoundType`:
```typescript
type SoundType = 'tap' | 'send' | 'receive' | 'success' | 'fail' | 'newSound';
```

2. Add paths, volumes, cooldowns:
```typescript
const SOUND_PATHS = { ..., newSound: '/sounds/new.wav' };
const SOUND_VOLUME = { ..., newSound: 0.4 };
const SOUND_COOLDOWN_MS = { ..., newSound: 100 };
```

3. Use it:
```typescript
playSound('newSound');
```

---

## Testing

### Console Test
```typescript
// Test all sounds
playSound('tap');
playSound('send');
playSound('receive');
playSound('success');
playSound('fail');

// Check preference
localStorage.getItem('soundEnabled'); // 'true' or 'false'

// Toggle off
localStorage.setItem('soundEnabled', 'false');
playSound('tap'); // Silent
```

### Manual Test
1. Go to Profile
2. Toggle "Sound Effects" on/off
3. Play games and verify sounds play/don't play
4. Click buttons and hear tap sounds
5. Send/receive messages in games

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| No sound playing | Check Profile→Settings toggle |
| Sound when disabled | Hard refresh browser cache |
| Silent on mobile | Requires user tap first (browser restriction) |
| Overlapping sounds | Cooldown system prevents this - report bug if happens |
| Missing files warning | Add audio files to `public/sounds/` |

---

## Next Steps (Optional)

- [ ] Add sound volume slider in settings
- [ ] Create custom sound pack selector
- [ ] Add haptic feedback for mobile
- [ ] Implement per-sound toggles
- [ ] Track popular sounds in analytics

---

## Support

See `SOUND_SYSTEM.md` for detailed documentation, API reference, and advanced usage.
