// Environment bindings
export type Bindings = {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  GEMINI_API_KEY: string;
  GROQ_API_KEY: string;
  /** Which live-voice implementation to use behind the VoiceLiveProvider interface
   * (worker/src/services/ai/voice-provider.ts). Defaults to 'gemini' (the only implementation
   * that exists today — it is an explicitly-configured cloud provider, not a silent fallback).
   * A future local-first option (desktop-relay voice, reusing Nova's whisper/Kokoro pipeline)
   * plugs in here as 'local-relay' without any caller (riva-live.ts) needing to change. */
  VOICE_PROVIDER?: 'gemini' | 'local-relay';
  SUPABASE_SERVICE_ROLE_KEY: string;
  TAVILY_API_KEY: string;
  OPENWEATHER_API_KEY: string;
  YOUTUBE_API_KEY: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  FRONTEND_URL?: string;
  /** Comma-separated admin allowlist. Overrides ADMIN_EMAILS_FALLBACK when set. */
  ADMIN_EMAILS?: string;
  /** Cashfree credentials — required for real payment processing. */
  CASHFREE_APP_ID?: string;
  CASHFREE_SECRET_KEY?: string;
  CASHFREE_WEBHOOK_SECRET?: string;
  CASHFREE_ENV?: 'sandbox' | 'production';
  /** D1 database for the Cloudflare-native phone-to-desktop relay (worker/src/routes/relay.ts) —
   * deliberately not Supabase, see MERGE_LOG.md. */
  DESKTOP_RELAY_DB: D1Database;
  /** D1 database for Better Auth (user/session/account/verification) and migrated application
   * data (profiles/tasks/events/focus_sessions/waitlist/credit_transactions) — worker/src/auth/. */
  APP_DB: D1Database;
  /** Better Auth session-signing secret. Distinct from any Supabase secret. */
  BETTER_AUTH_SECRET: string;
  /** Google OAuth client for Better Auth sign-in. Distinct from GOOGLE_CLIENT_ID/SECRET above,
   * which are the Calendar OAuth client (different app, different redirect URI). Secret is
   * optional at the type level because it's a genuine, human-only blocker (see worker/src/auth/)
   * — Google sign-in is omitted from the auth config until it's set, not faked. */
  AUTH_GOOGLE_CLIENT_ID: string;
  AUTH_GOOGLE_CLIENT_SECRET?: string;
  /** Resend API key for outbound email (feedback, and eventually magic-link/password-reset).
   * Not currently set - confirmed via Supabase project secrets this session, not assumed. */
  RESEND_API_KEY?: string;
};

// Context variables
export type Variables = {
  userId: string;
  userEmail?: string;
};

// AI Action types
export type AIAction = 
  | 'start_focus' 
  | 'stop_focus' 
  | 'create_task' 
  | 'create_tasks'
  | 'create_time_block' 
  | 'open_journal' 
  | 'set_theme'
  | 'navigate'
  | 'log_checkin'
  | 'log_sleep'
  | 'online_response'
  | 'search_web'
  | 'get_weather'
  | 'search_youtube'
  | 'get_news'
  | 'create_learning_path'
  | 'unknown';

// AI Response structure
export interface AIResponse {
  message: string;
  action: AIAction;
  data?: any;
}

// Task data
export interface Task {
  id?: string;
  user_id: string;
  title: string;
  status: 'todo' | 'done';
  date_key: string;
  tag?: string;
  created_at?: string;
  completed_at?: string;
}

// Focus session data
export interface FocusSession {
  id?: string;
  user_id: string;
  duration_min: number;
  date_key: string;
  created_at?: string;
}

// Waitlist entry
export interface WaitlistEntry {
  email: string;
  motivation?: string;
  user_type?: string;
  phone?: string;
  status?: 'pending' | 'approved' | 'rejected';
}
