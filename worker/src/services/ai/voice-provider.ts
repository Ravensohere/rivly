/**
 * VoiceLiveProvider — the pluggable interface behind real-time voice (catalogue C15).
 *
 * Context: Nova (the desktop app, `app/backend/voice/`) has its own real local-first voice
 * pipeline (faster-whisper STT + local Ollama LLM + Kokoro TTS, no network call). Rivly (this
 * repo, the web/phone product) runs in a browser tab that cannot load those native models, so
 * its only working real-time voice transport today is Gemini's Live API (`gemini-live.ts`).
 * That is NOT a second competing system — a browser tab was never going to run faster-whisper —
 * it is the one cloud provider that satisfies this interface today, picked explicitly (not a
 * silent default: it requires its own configured GEMINI_API_KEY, same as the master doc's
 * "optional explicitly-configured cloud providers" direction). `riva-live.ts` now calls this
 * resolver instead of importing `connectToGemini` directly, so a future local-first
 * implementation (e.g. relaying audio to the user's own paired desktop and using Nova's
 * pipeline there) can be added as a second case below with no change to any caller.
 */
import { Bindings } from '../../types';
import {
  connectToGemini,
  type GeminiLiveSession,
  type GeminiMessageHandler,
  type GeminiCloseHandler,
  type GeminiErrorHandler,
} from './gemini-live';

export type VoiceProviderId = 'gemini' | 'local-relay';

export interface VoiceLiveProvider {
  id: VoiceProviderId;
  connect(
    env: Bindings,
    onMessage: GeminiMessageHandler,
    onClose: GeminiCloseHandler,
    onError: GeminiErrorHandler,
    userName?: string,
    personalContext?: string,
  ): GeminiLiveSession;
}

const GEMINI_PROVIDER: VoiceLiveProvider = {
  id: 'gemini',
  connect: (env, onMessage, onClose, onError, userName, personalContext) =>
    connectToGemini(env.GEMINI_API_KEY, onMessage, onClose, onError, userName, personalContext),
};

/**
 * Resolves which implementation satisfies VoiceLiveProvider for this request. 'local-relay'
 * is the documented next implementation (desktop-paired, reuses Nova's pipeline) — not built
 * yet, so selecting it fails loudly rather than silently falling back to Gemini.
 */
export function getVoiceProvider(env: Bindings): VoiceLiveProvider {
  const wanted = env.VOICE_PROVIDER ?? 'gemini';
  if (wanted === 'gemini') return GEMINI_PROVIDER;
  throw new Error(
    `VOICE_PROVIDER='${wanted}' has no implementation yet — only 'gemini' is wired. ` +
      'Set VOICE_PROVIDER=gemini or leave it unset.',
  );
}
