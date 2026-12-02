import { useRef } from 'react';

/**
 * Shared tap-vs-hold gesture: a short press opens the command bar, a hold (>500ms) starts
 * listening and stops it on release. Extracted from DayPlannerAvatar's original pointer
 * handlers (verbatim threshold/logic) so FloatingNav's Riva pill uses the identical
 * interaction instead of a second hand-rolled copy.
 */
export function useHoldToTalk(opts: {
  isListening: boolean;
  startListening: () => void;
  stopListening: () => void;
  openCommandBar: () => void;
  onHoldStart?: () => void;
}) {
  const pointerDownTime = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function onPointerDown() {
    pointerDownTime.current = Date.now();
    timerRef.current = setTimeout(() => {
      if (!opts.isListening) {
        opts.startListening();
        opts.onHoldStart?.();
      }
    }, 500);
  }

  function onPointerUp() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const holdDuration = Date.now() - pointerDownTime.current;
    if (holdDuration > 500) {
      if (opts.isListening) opts.stopListening();
    } else {
      opts.openCommandBar();
      if (opts.isListening) opts.stopListening();
    }
    pointerDownTime.current = 0;
  }

  function onPointerLeave() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pointerDownTime.current > 0 && opts.isListening) {
      const holdDuration = Date.now() - pointerDownTime.current;
      if (holdDuration > 500) opts.stopListening();
      pointerDownTime.current = 0;
    }
  }

  return { onPointerDown, onPointerUp, onPointerLeave, onPointerCancel: onPointerLeave };
}
