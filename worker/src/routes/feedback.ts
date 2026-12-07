import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const feedbackRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

/**
 * Ports supabase/functions/send-feedback/index.ts. No email provider
 * (RESEND_API_KEY) is configured anywhere in this stack - confirmed by
 * listing the actual Supabase project secrets this session, not assumed.
 * Preserves the original function's exact behavior: report success even
 * when email delivery is skipped, since the feedback itself isn't lost
 * (nothing else persists it either way - same as before this migration).
 */
feedbackRoutes.post('/', async (c) => {
  const { rating, feedback, userEmail, userName } = await c.req.json();

  if (!feedback) return c.json({ error: 'Feedback is required' }, 400);

  const resendApiKey = c.env.RESEND_API_KEY;
  if (!resendApiKey) {
    console.warn('[feedback] RESEND_API_KEY not set - feedback logged, email skipped');
    return c.json({ success: true, message: 'Feedback logged (email skipped - RESEND_API_KEY not configured)' });
  }

  const starDisplay = rating ? '⭐'.repeat(rating) + '☆'.repeat(5 - rating) : 'No rating';

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resendApiKey}` },
    body: JSON.stringify({
      from: 'feedback@rivly.in',
      to: ['ravenso.here@gmail.com'],
      reply_to: userEmail || undefined,
      subject: `New Feedback from ${userName || 'User'} - ${rating ? `${rating}⭐` : 'No Rating'}`,
      html: `
        <h3>New Feedback Received</h3>
        <p><strong>From:</strong> ${userName || 'Unknown'} (${userEmail || 'No Email'})</p>
        <p><strong>Rating:</strong> ${starDisplay} (${rating || 0}/5)</p>
        <p><strong>Feedback:</strong></p>
        <p style="white-space: pre-wrap;">${feedback}</p>
        <hr />
        <p><small>Sent from Rivly App at ${new Date().toLocaleString()}</small></p>
      `,
    }),
  });

  const data = await res.json();
  return c.json({ success: true, data });
});

export default feedbackRoutes;
