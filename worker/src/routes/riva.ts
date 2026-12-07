import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { generateMorningBriefing, generatePlanWithCorrection, createEmptyMemory, groqChat } from '../services/ai/groq';
import type { UserMemory } from '../services/ai/groq';
import { getWeather, searchWeb, searchYouTube, getNews } from '../services/tools';
import { generateLearningPath } from '../services/ai/learningPath';
import { parseCommandHeuristically, cleanTaskTitlesInResponse } from '../utils/heuristic-parser';
import { reserveCredits } from '../services/credits';
import { resolveModel } from '../services/modelConfig';
import { logActivityEvent } from '../services/activity';

const rivaRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

async function loadUserMemory(db: D1Database, userId: string): Promise<UserMemory> {
  try {
    const row = await db.prepare('SELECT riva_memory FROM profiles WHERE user_id = ?').bind(userId).first<{ riva_memory: string }>();
    if (row?.riva_memory) return JSON.parse(row.riva_memory) as UserMemory;
  } catch (e) {
    console.warn('[Memory] Failed to load:', e);
  }
  return createEmptyMemory();
}

async function saveUserMemory(db: D1Database, userId: string, memory: UserMemory): Promise<void> {
  try {
    await db.prepare('UPDATE profiles SET riva_memory = ? WHERE user_id = ?').bind(JSON.stringify(memory), userId).run();
  } catch (e) {
    console.warn('[Memory] Failed to save:', e);
  }
}

/**
 * Flat, non-idempotency-keyed charge - matches the original Supabase RPC
 * calls' own semantics exactly (they had no retry protection either; this
 * is not a regression, just the same charge now going through a single
 * atomic UPDATE...WHERE instead of the old separate-select-then-update
 * race). Returns the resulting balance, or null if insufficient.
 */
async function chargeCredits(db: D1Database, userId: string, amount: number, feature: string): Promise<number | null> {
  const result = await reserveCredits(db, userId, amount, null, feature, null);
  if (result.status !== 'reserved' || !result.transactionId) return null;
  // Immediate settle - there's no follow-up provider call whose failure would
  // need a refund here; the charge corresponds to work already completed.
  await db.prepare(`UPDATE credit_transactions SET status='settled', settled_at=? WHERE id=?`).bind(new Date().toISOString(), result.transactionId).run();
  const row = await db.prepare('SELECT credits_balance FROM profiles WHERE user_id = ?').bind(userId).first<{ credits_balance: number }>();
  return row?.credits_balance ?? null;
}

// POST /riva/plan - AI command planning
rivaRoutes.post('/plan', async (c) => {
  const { transcript, context } = await c.req.json();
  const text = (transcript || '').toLowerCase();
  const userId = c.get('userId');
  const db = c.env.APP_DB;

  const profile = await db.prepare('SELECT credits_balance FROM profiles WHERE user_id = ?').bind(userId).first<{ credits_balance: number }>();
  // Profile is created by the Better Auth signup hook (worker/src/auth/) for
  // every new user - a missing row here would be a real bug, not a case to
  // paper over with an auto-create-with-arbitrary-credits fallback the way
  // the Supabase version did.
  const currentBalance = profile?.credits_balance ?? 0;

  if (currentBalance < 10) {
    return c.json({
      message: "You've run out of credits. Please top up to continue using Riva.",
      action: 'unknown',
      data: { error: 'insufficient_credits' },
    });
  }

  const afterBase = await chargeCredits(db, userId, 10, 'riva_plan');
  if (afterBase === null) {
    return c.json({
      message: "You've run out of credits. Please top up to continue using Riva.",
      action: 'unknown',
      data: { error: 'insufficient_credits' },
    });
  }

  const errors: string[] = [];

  if (c.env.GROQ_API_KEY) {
    console.log('[Riva] Using Groq Llama 3 with transcript correction...');
    try {
      const userMemory = await loadUserMemory(db, userId);

      const [commandParseModel, transcriptFixModel] = await Promise.all([
        resolveModel(db, 'command_parse'),
        resolveModel(db, 'transcript_fix'),
      ]);

      const { response: result, correction, updatedMemory } = await generatePlanWithCorrection(
        c.env.GROQ_API_KEY,
        text,
        context,
        userMemory,
        { commandParse: commandParseModel, transcriptFix: transcriptFixModel }
      );

      saveUserMemory(db, userId, updatedMemory);
      void logActivityEvent(db, userId, 'riva_command', { action: result?.action, model: commandParseModel });

      if (correction.wasChanged) {
        c.header('X-Riva-Corrected', correction.corrected);
        c.header('X-Riva-Original', correction.original);
        console.log(`[Riva] STT correction: "${correction.original}" → "${correction.corrected}"`);
      }

      if (result && result.action === 'create_learning_path' && result.data?.topic) {
        const surcharge = 50;
        if (afterBase < surcharge) {
          return c.json({
            message: 'You need 60 credits to create a learning path. Please top up.',
            action: 'unknown',
            data: { error: 'insufficient_credits' },
          });
        }
        if (!c.env.YOUTUBE_API_KEY) {
          return c.json({ message: "Learning paths need YouTube search; it's not configured right now.", action: 'unknown', data: {} });
        }
        try {
          const learningPathModel = await resolveModel(db, 'learning_path');
          const pathResult = await generateLearningPath(c.env.GROQ_API_KEY, result.data.topic, c.env.YOUTUBE_API_KEY, learningPathModel);
          await chargeCredits(db, userId, surcharge, 'learning_path');
          return c.json({
            message: `I've created a learning path for ${result.data.topic} with ${pathResult.checkpoints.length} checkpoints and videos. Open it to start.`,
            action: 'create_learning_path',
            data: pathResult,
          });
        } catch (e: any) {
          console.error('[Riva] Learning path error:', e);
          return c.json({ message: "I couldn't generate the learning path right now. Try again later.", action: 'unknown', data: { error: e.message } });
        }
      }

      if (result && (result.action === 'search_web' || result.action === 'get_weather' || result.action === 'search_youtube' || result.action === 'get_news')) {
        console.log(`[Riva] Tool required: ${result.action}`);

        let toolResult = '';
        let surcharge = 0;
        let surchargeFeature = '';

        if (result.action === 'search_web' && c.env.TAVILY_API_KEY) {
          if (afterBase < 190) {
            toolResult = 'You do not have enough credits for Web Search (Requires 200 credits).';
          } else {
            toolResult = await searchWeb(result.data.query, c.env.TAVILY_API_KEY);
            surcharge = 190;
            surchargeFeature = 'web_search';
          }
        } else if (result.action === 'get_weather' && c.env.OPENWEATHER_API_KEY) {
          toolResult = await getWeather(result.data.location, c.env.OPENWEATHER_API_KEY);
        } else if (result.action === 'search_youtube' && c.env.YOUTUBE_API_KEY) {
          if (afterBase < 40) {
            toolResult = 'You do not have enough credits for YouTube Search (Requires 50 credits).';
          } else {
            toolResult = await searchYouTube(result.data.query, c.env.YOUTUBE_API_KEY);
            surcharge = 40;
            surchargeFeature = 'youtube_search';
          }
        } else if (result.action === 'get_news') {
          toolResult = await getNews();
        } else {
          toolResult = "I'm sorry, I don't have the keys to check that right now.";
        }

        if (surcharge > 0) {
          await chargeCredits(db, userId, surcharge, surchargeFeature);
        }

        console.log('[Riva] Tool Result:', toolResult);

        const finalPrompt = `
            User asked: "${text}"
            Tool Result: "${toolResult}"

            Task: Synthesize a friendly, spoken answer based on the tool result.
            - If it's a video, mentioning "I found a video: [Title]" is enough.
            - If it's news, summarize the top 3 points.
            - Keep it short (1-2 sentences).

            **LANGUAGE**: Reply in the SAME language the user used. If the user spoke Hindi/Hinglish, reply in Hindi/Hinglish. If the user spoke English, reply in English. Do NOT default to Hindi.
          `;

        let finalMessage = toolResult;
        try {
          const toolAnswerModel = await resolveModel(db, 'tool_answer');
          finalMessage = (await groqChat(c.env.GROQ_API_KEY, [{ role: 'user', content: finalPrompt }], { model: toolAnswerModel, max_tokens: 300 })) || toolResult;
        } catch (e) {
          console.warn('[Riva] Tool answer synthesis failed, returning raw result:', e);
        }

        let structuredData = {};
        try {
          if (result.action === 'search_youtube') structuredData = JSON.parse(toolResult);
        } catch (e) {
          console.error('Failed to parse tool result for frontend', e);
        }

        return c.json({
          message: finalMessage,
          action: 'online_response',
          data: { original_action: result.action, tool_data: structuredData },
        });
      }

      if (result) {
        return c.json(cleanTaskTitlesInResponse(result));
      }
    } catch (e: any) {
      console.error('Groq Plan Failed:', e);
      errors.push(`Groq: ${e.message}`);
      void logActivityEvent(db, userId, 'error', { error_type: 'riva_plan_groq_failure', message: e.message });
    }
  } else {
    errors.push('No GROQ_API_KEY found');
  }

  console.log('[Riva] Using Heuristic Parser due to errors:', errors);
  const heuristicResult = parseCommandHeuristically(text);

  c.header('X-Riva-Errors', JSON.stringify(errors));

  if (heuristicResult.action === 'unknown' && errors.length > 0) {
    return c.json({ message: `I'm having trouble connecting. Errors: ${errors.join(', ')}`, action: 'unknown', data: { errors } });
  }

  return c.json(cleanTaskTitlesInResponse(heuristicResult));
});

// POST /riva/morning-briefing - Generate morning briefing (text only, TTS handled by Gemini Live)
rivaRoutes.post('/morning-briefing', async (c) => {
  try {
    const { checkIn, userName } = await c.req.json();
    const userId = c.get('userId');

    if (!c.env.GROQ_API_KEY) {
      return c.json({ error: 'Missing Groq API Key' }, 500);
    }

    const memory = await loadUserMemory(c.env.APP_DB, userId);
    const briefingModel = await resolveModel(c.env.APP_DB, 'morning_briefing');
    const script = await generateMorningBriefing(c.env.GROQ_API_KEY, checkIn, userName, memory, briefingModel);
    void logActivityEvent(c.env.APP_DB, userId, 'morning_briefing', { model: briefingModel });

    // task_suggestions (Inbox Radar's pending-suggestion count) never existed
    // on production Supabase either - confirmed via direct inspection this
    // session, same as the other dead-table features. Omitted, not faked.
    return c.json({ text: script, suggestionsLine: '' });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// POST /riva/session-end - charges the flat 5-credit Gemini Live voice-session
// fee. Ported from the frontend's own direct supabase.rpc('deduct_credits')
// call (useRivaLogic.ts) - that called the RACE-PRONE original deduct_credits
// function directly from the BROWSER with no server-side ownership check
// beyond whatever the client passed as p_user_id. Moving it here means the
// charge uses the atomic ledger and userId is the server-verified session's,
// not a client-supplied value.
rivaRoutes.post('/session-end', async (c) => {
  const userId = c.get('userId');
  const balance = await chargeCredits(c.env.APP_DB, userId, 5, 'gemini_live_session');
  void logActivityEvent(c.env.APP_DB, userId, 'voice_session');
  return c.json({ credits_balance: balance });
});

// POST /riva/search-video - Search YouTube for videos (used by replace_video in learning path editing)
rivaRoutes.post('/search-video', async (c) => {
  try {
    const { query, maxResults = 3 } = await c.req.json();
    const youtubeApiKey = c.env.YOUTUBE_API_KEY;
    if (!youtubeApiKey) return c.json({ error: 'YouTube API not configured' }, 500);

    const result = await searchYouTube(query, youtubeApiKey, maxResults);
    const parsed = JSON.parse(result);
    return c.json({ videos: Array.isArray(parsed) ? parsed : [parsed] });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

export default rivaRoutes;
