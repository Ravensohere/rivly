import { useEffect, useRef, useState } from 'react';

export type AvatarState = 'idle' | 'listening' | 'processing' | 'error';

export type EyeShape = 'pill' | 'round' | 'almond';
const EYE_SHAPES: Record<EyeShape, number | string> = { pill: 8, round: 16, almond: '50% 50% 35% 35%' };

const KEYFRAMES = `
@keyframes nx-think { 0%{transform:translate(-5px,-3px)} 25%{transform:translate(0,-5px)} 50%{transform:translate(5px,-3px)} 75%{transform:translate(0,0)} 100%{transform:translate(-5px,-3px)} }
@keyframes nx-pulse { 0%,100%{filter:brightness(1)} 50%{filter:brightness(1.5)} }
@keyframes nx-shake { 0%,100%{transform:translateX(0)} 20%{transform:translateX(-3px)} 40%{transform:translateX(3px)} 60%{transform:translateX(-2px)} 80%{transform:translateX(2px)} }
`;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function Cross({ color }: { color: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" style={{ animation: 'nx-shake .4s ease-out', filter: `drop-shadow(0 0 5px ${color})` }}>
      <path d="M3 3 L15 15 M15 3 L3 15" stroke={color} strokeWidth="3.2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Nixi-style avatar, ported from Nova's own `Avatar.tsx` (F:\Personal Assistant\app\frontend\src\widget\Avatar.tsx):
 * two glowing eyes that react to state (listening = wide + pulsing, processing = eyes wander,
 * error = X eyes), blink at random, and follow the mouse while it's over the pill. Local
 * mouse-move tracking here instead of Nova's OS-wide cursor IPC - this only needs to react while
 * actually hovered, not from anywhere on screen.
 */
export function NotchAvatar({ state, eyeColor = '#f4f6ff', shape = 'pill' }: { state: AvatarState; eyeColor?: string; shape?: EyeShape }) {
  const [blink, setBlink] = useState(false);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        setBlink(true);
        setTimeout(() => setBlink(false), 130);
        schedule();
      }, 2200 + Math.random() * 3800);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);

  function onMouseMove(e: React.MouseEvent) {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    setGaze({ x: clamp(dx / 60, -1, 1) * 6, y: clamp(dy / 60, -0.5, 1) * 3 });
  }

  const isError = state === 'error';
  const color = isError ? '#ff5a5a' : eyeColor;
  const listening = state === 'listening';
  const thinking = state === 'processing';

  let content: React.ReactNode;
  if (isError) {
    content = (
      <>
        <Cross color={color} />
        <Cross color={color} />
      </>
    );
  } else {
    const eye: React.CSSProperties = {
      width: listening ? 13 : 10,
      height: blink ? 2 : listening ? 22 : thinking ? 13 : 18,
      borderRadius: EYE_SHAPES[shape],
      background: color,
      boxShadow: `0 0 ${listening ? 14 : 8}px ${color}`,
      transition: 'height .09s ease, width .2s ease',
    };
    const motion: React.CSSProperties = thinking
      ? { animation: 'nx-think 1.8s ease-in-out infinite' }
      : { transform: `translate(${gaze.x}px, ${gaze.y}px)`, transition: 'transform .12s ease-out', ...(listening ? { animation: 'nx-pulse 1s ease-in-out infinite' } : {}) };
    content = (
      <div style={{ display: 'flex', alignItems: 'center', gap: listening ? 14 : 12, ...motion }}>
        <div style={eye} />
        <div style={eye} />
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      onMouseMove={onMouseMove}
      style={{ height: 24, minWidth: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <style>{KEYFRAMES}</style>
      {content}
    </div>
  );
}
