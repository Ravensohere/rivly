import { Hono } from 'hono';
import { Bindings, Variables, WaitlistEntry } from '../types';

const waitlistRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface WaitlistRow {
  status: string;
}

// GET /waitlist/status?email=user@example.com - Check waitlist status (Public)
waitlistRoutes.get('/status', async (c) => {
  try {
    const email = c.req.query('email')?.toLowerCase().trim();

    if (!email || !email.includes('@')) {
      return c.json({ error: 'Invalid email address' }, 400);
    }

    const data = await c.env.APP_DB.prepare('SELECT status FROM waitlist WHERE email = ?')
      .bind(email)
      .first<WaitlistRow>();

    if (!data) {
      return c.json({
        inWaitlist: false,
        status: 'not_found',
        message: 'You need to join the waitlist to access the app',
      });
    }

    return c.json({
      inWaitlist: true,
      status: data.status,
      message:
        data.status === 'approved'
          ? 'You have been approved! You can now access the app.'
          : data.status === 'pending'
          ? "Your application is still pending review. We'll notify you once approved."
          : 'Your application was not approved at this time.',
    });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

// POST /waitlist - Public waitlist submission
waitlistRoutes.post('/', async (c) => {
  try {
    const { email, motivation, user_type, phone }: WaitlistEntry = await c.req.json();

    if (!email || !email.includes('@')) {
      return c.json({ error: 'Invalid email address' }, 400);
    }

    const normalizedEmail = email.toLowerCase().trim();
    const now = new Date().toISOString();

    await c.env.APP_DB.prepare(
      `INSERT INTO waitlist (id, email, status, motivation, user_type, phone, joined_at)
       VALUES (?, ?, 'pending', ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET motivation=excluded.motivation, user_type=excluded.user_type, phone=excluded.phone`
    )
      .bind(crypto.randomUUID(), normalizedEmail, motivation ?? null, user_type ?? null, phone ?? null, now)
      .run();

    return c.json({ success: true, message: 'Added to waitlist' });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

export default waitlistRoutes;
