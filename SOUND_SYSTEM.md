# Sound System Documentation

## Overview

A professional, minimal sound system that provides subtle audio feedback across the app. The system is built with performance in mind and respects user preferences.

## Features

- **Preset Sound Types**: tap, send, receive, success, fail
- **Smart Caching**: Audio elements are cached to prevent repeated instantiation
- **Cooldown System**: Prevents sound overlap and spam
- **User Preference**: Sound can be toggled on/off globally
- **Graceful Degradation**: Handles autoplay restrictions and missing audio files
- **Low Volume**: Default volumes (0.25–0.55) for premium, non-intrusive feel

---

## Architecture

### 1. **Sound Utility** (`src/app/utils/sound.ts`)

Core sound playback engine with caching and cooldown management.

```typescript
import { playSound, type SoundType } from '../utils/sound';

// Play a sound
playSound('tap');
playSound('send');
playSound('success');
```

**Sound Types**:
- `tap` - Button clicks (0.25 volume, 50ms cooldown)
- `send` - Message sent (0.45 volume, 80ms cooldown)
- `receive` - Message received (0.45 volume, 120ms cooldown)
- `success` - Game won/positive outcome (0.55 volume, 180ms cooldown)
- `fail` - Game lost/negative outcome (0.5 volume, 180ms cooldown)

### 2. **Sound Context** (`src/app/context/SoundContext.tsx`)

Global state management for sound preferences.

```typescript
import { SoundProvider } from '../context/SoundContext';
import { useSoundContext } from '../context/SoundContext';

// In your component
const { soundEnabled, setSoundEnabled } = useSoundContext();
```

**Features**:
- Persists preference to `localStorage`
- Auto-loads on app startup
- Prevents SSR issues with hydration check

### 3. **Sound Play Hook** (`src/app/hooks/useSoundPlay.ts`)

Custom hook that respects user sound preference.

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

### 4. **Sound Toggle Component** (`src/app/components/SoundToggle.tsx`)

Pre-built UI component for sound preferences.

```typescript
import { SoundToggle } from '../components/SoundToggle';

// Full version (with label)
<SoundToggle showLabel={true} />

// Compact icon button
<SoundToggle compact={true} className="w-10 h-10" />
```

---

## Usage Guide

### ✅ DO: Using Sounds Correctly

#### 1. Button Clicks (Already Integrated)

GameLayout automatically plays tap sounds on button clicks:

```typescript
// This already plays 'tap' sound via onClickCapture
<button onClick={handleClick}>Click me</button>
```

#### 2. Message Events

```typescript
import { playSound } from '../utils/sound';

// When sending a message
const sendMessage = (msg) => {
  playSound('send');
  api.sendMessage(msg);
};

// When receiving a message
socket.on('receiveMessage', (msg) => {
  if (msg.senderId !== currentUserId) {
    playSound('receive');
  }
  addMessageToUI(msg);
});
```

#### 3. Game Events

```typescript
import { playSound } from '../utils/sound';

// Game won
if (gameResult.winner === currentUserId) {
  playSound('success');
}

// Game lost
if (gameResult.winner !== currentUserId && gameResult.winner !== 'draw') {
  playSound('fail');
}
```

#### 4. Using with Sound Preference

```typescript
import { useSoundPlay } from '../hooks/useSoundPlay';

function GameComponent() {
  const playSound = useSoundPlay(); // Automatically respects user preference
  
  useEffect(() => {
    playSound('success'); // Will only play if sound is enabled
  }, []);
}
```

### ❌ DON'T: Common Mistakes

❌ **DON'T** create Audio objects in render/loop:
```typescript
// BAD
const audio = new Audio('/sounds/tap.wav'); // Creates new instance every render!
audio.play();
```

❌ **DON'T** play sounds on rapid repeated actions without cooldown:
```typescript
// BAD - plays sound multiple times rapidly
for (let i = 0; i < 10; i++) {
  playSound('tap'); // Sounds will overlap
}
```

❌ **DON'T** forget to import sound functionality:
```typescript
// BAD
playSound('tap'); // ReferenceError if not imported
```

❌ **DON'T** play sounds during app initialization:
```typescript
// BAD - plays sound before app is fully loaded
useEffect(() => {
  playSound('tap');
}, []); // When mounting
```

✅ **DO** play sounds only on user interactions or game events

---

## Sound Files Setup

Audio files should be placed in `/public/sounds/`:

```
public/sounds/
├── tap.wav          (~1-2 KB, very short beep)
├── send.wav         (~3-5 KB, subtle pop)
├── receive.wav      (~3-5 KB, notification sound)
├── success.wav      (~5-8 KB, reward/win sound)
└── fail.wav         (~5-8 KB, failure/loss sound)
```

**Specifications**:
- Format: WAV or MP3 (keep sizes small for fast loading)
- Duration: 100-500ms (short and punchy)
- Sample Rate: 44.1 kHz
- Volume: Normalized to avoid clipping
- Purpose: Premium, minimal, non-intrusive

---

## Integration Checklist

✅ Sound system is **already integrated** in:
- ✓ `GameLayout.tsx` - Tap sounds on buttons
- ✓ `MindMatch.tsx` - Send/receive/success sounds
- ✓ `WouldYouRather.tsx` - Send/receive/success sounds
- ✓ `GuessTheNo.tsx` - Win/fail/receive sounds
- ✓ `EmojiGuess.tsx` - Guess/win/fail sounds
- ✓ `TruthOrDare.tsx` - Receive sounds

✅ UI toggles available in:
- ✓ Profile page - Full toggle with label
- ✓ GameLayout header - Compact icon toggle

✅ Core infrastructure:
- ✓ `SoundProvider` - Added to main.tsx
- ✓ `SoundContext` - Global state management
- ✓ `useSoundPlay` hook - Component-level usage
- ✓ `SoundToggle` component - UI element

---

## Performance Considerations

### Audio Caching
Sounds are cached after first play to prevent repeated instantiation:

```typescript
// First play: creates Audio element
playSound('tap'); // Creates and caches

// Subsequent plays: reuses cached element
playSound('tap'); // Reuses cached element (much faster)
```

### Cooldown System
Built-in cooldowns prevent sound spam:

| Sound | Cooldown | Purpose |
|-------|----------|---------|
| tap | 50ms | Rapid UI interactions |
| send | 80ms | Message sending |
| receive | 120ms | Multiple messages |
| success | 180ms | Large reward events |
| fail | 180ms | Large penalty events |

### Volume Levels
Adjusted for optimal mixing:

| Sound | Volume | Reason |
|-------|--------|--------|
| tap | 0.25 | Very subtle, UI feedback only |
| send | 0.45 | Noticeable but not loud |
| receive | 0.45 | Similar to send |
| success | 0.55 | Reward should feel rewarding |
| fail | 0.50 | Failure feedback |

---

## Testing

### Local Testing

1. Open DevTools Console
2. Test sounds:

```typescript
// Test individual sounds
import { playSound } from './src/app/utils/sound';

playSound('tap');
playSound('send');
playSound('receive');
playSound('success');
playSound('fail');
```

3. Check sound preference:

```typescript
// View localStorage
localStorage.getItem('soundEnabled'); // 'true' or 'false'

// Toggle sound
localStorage.setItem('soundEnabled', 'false');
playSound('tap'); // Will be silent
```

### Browser Compatibility

- ✓ Chrome/Edge (88+)
- ✓ Firefox (78+)
- ✓ Safari (14+)
- ✓ Mobile browsers

**Note**: Some browsers restrict autoplay. Sounds require user interaction first.

---

## Troubleshooting

### Sounds Not Playing

1. **Check localStorage**: `localStorage.getItem('soundEnabled')`
   - If 'false', toggle in Profile settings
   
2. **Check browser console for errors**:
   - CORS issues
   - Missing audio files
   - Autoplay restrictions

3. **Verify audio files exist**:
   - Check `/public/sounds/` directory

4. **Test with DevTools**:
```typescript
const audio = new Audio('/sounds/tap.wav');
audio.play();
```

### Sounds Playing Multiple Times

- This is prevented by the cooldown system
- If still occurring, check for multiple component renders
- Use React DevTools Profiler to debug

### Silent on Mobile

- Requires user interaction first (native browser restriction)
- First tap/click will enable audio context
- Subsequent sounds will play normally

---

## Future Enhancements

- [ ] Sound volume slider (instead of fixed levels)
- [ ] Sound categories (UI, game, messaging, rewards)
- [ ] Custom sound packs
- [ ] Haptic feedback on mobile
- [ ] Sound analytics (which sounds are popular)
- [ ] Per-sound toggle
- [ ] Audio ducking (reduce volume when playing game audio)

---

## API Reference

### `playSound(type: SoundType)`

Plays a sound if sound is enabled.

```typescript
playSound('tap'); // Returns void, errors are silent
```

### `isSoundEnabled(): boolean`

Checks if sound is enabled in localStorage.

```typescript
const enabled = isSoundEnabled();
```

### `setSoundEnabledStorage(enabled: boolean)`

Updates sound preference in localStorage.

```typescript
setSoundEnabledStorage(false); // Disable sound
```

### `useSoundContext()`

Hook to access sound context.

```typescript
const { soundEnabled, setSoundEnabled } = useSoundContext();
```

### `useSoundPlay()`

Hook that returns a sound play function respecting user preference.

```typescript
const playSound = useSoundPlay();
playSound('tap');
```

---

## File Structure

```
src/
├── app/
│   ├── components/
│   │   └── SoundToggle.tsx          # UI component
│   ├── context/
│   │   └── SoundContext.tsx         # Global state
│   ├── hooks/
│   │   └── useSoundPlay.ts          # Custom hook
│   └── utils/
│       └── sound.ts                 # Core engine
└── main.tsx                         # Provider integration

public/
└── sounds/
    ├── tap.wav
    ├── send.wav
    ├── receive.wav
    ├── success.wav
    └── fail.wav
```

---

## License & Attribution

Sound system built with focus on UX and performance. All components follow React best practices and TypeScript strict mode.
