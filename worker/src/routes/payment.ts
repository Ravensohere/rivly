/**
 * payment.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Cashfree payment routes.
 *
 * Two rules govern this file:
 *   1. The client names a plan. The server decides the price, the tier and the
 *      duration — all from PLAN_CATALOG.
 *   2. An entitlement is granted only after Cashfree confirms the money moved,
 *      either on the webhook or on a server-side order read. Never on the
 *      client's say-so.
 *
 * Storage moved from Supabase to D1 (APP_DB) this session - payment_orders,
 * user_subscriptions and user_preferences never existed on production
 * Supabase either (confirmed via direct inspection), so this is the same
 * pricing/entitlement logic from worker/src/config/plans.ts on new storage,
 * not an invented one.
 */

import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { getPlan, PLAN_CATALOG, type PlanDefinition } from '../config/plans';
import {
  createCashfreeOrder,
  fetchCashfreeOrder,
  isCashfreeConfigured,
  verifyWebhookSignature,
} from '../services/cashfree';

const paymentRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface OrderRecord {
  id: string;
  user_id: string;
  order_id: string;
  plan_id: string;
  amount: number;
  currency: string;
  status: string;
  payment_id: string | null;
  paid_at: string | null;
}

interface SubscriptionRecord {
  id: string;
  user_id: string;
  tier_id: string;
  plan_id: string;
  status: string;
  start_date: string;
  end_date: string;
}

/**
 * Grant a subscription for a paid order. Idempotent: an order already marked
 * paid is a no-op, so a webhook retry and a client-side verify cannot both
 * extend the same subscription. The claim is the single atomic UPDATE...
 * WHERE status != 'paid' - the same pattern as the credit ledger.
 */
async function grantSubscription(
  db: D1Database,
  orderRecord: OrderRecord,
  plan: PlanDefinition,
  paymentId: string | null
): Promise<{ granted: boolean }> {
  const paidAt = new Date().toISOString();
  const claim = await db
    .prepare(`UPDATE payment_orders SET status = 'paid', payment_id = ?, paid_at = ? WHERE id = ? AND status != 'paid'`)
    .bind(paymentId, paidAt, orderRecord.id)
    .run();

  if (!claim.meta.changes) return { granted: false };

  const now = Date.now();
  const endDate = new Date(now + plan.periodDays * 24 * 60 * 60 * 1000).toISOString();

  await db
    .prepare(
      `INSERT INTO user_subscriptions (id, user_id, tier_id, plan_id, status, start_date, end_date)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`
    )
    .bind(crypto.randomUUID(), orderRecord.user_id, plan.tierId, orderRecord.plan_id, new Date(now).toISOString(), endDate)
    .run();

  await db
    .prepare(
      `INSERT INTO user_preferences (user_id, tier, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET tier=excluded.tier, updated_at=excluded.updated_at`
    )
    .bind(orderRecord.user_id, plan.tierId, new Date().toISOString())
    .run();

  console.log('[Payment] Subscription granted:', { userId: orderRecord.user_id, planId: orderRecord.plan_id });

  return { granted: true };
}

/**
 * GET /api/payment/plans
 * The catalog the pricing page should render, straight from server truth.
 */
paymentRoutes.get('/plans', (c) => {
  return c.json({
    plans: Object.entries(PLAN_CATALOG).map(([id, plan]) => ({ id, ...plan })),
  });
});

/**
 * POST /api/payment/create-order
 * Creates a Cashfree order. The body carries a planId; everything else is
 * derived server-side.
 */
paymentRoutes.post('/create-order', async (c) => {
  try {
    const userId = c.get('userId');
    const userEmail = c.get('userEmail');
    const body = await c.req.json().catch(() => ({}));

    const plan = getPlan(body?.planId);
    if (!plan) {
      return c.json({ error: 'Unknown plan' }, 400);
    }

    if (!isCashfreeConfigured(c.env)) {
      console.error('[Payment] Cashfree credentials missing — refusing to create order');
      return c.json({ error: 'Payments are temporarily unavailable' }, 503);
    }

    const db = c.env.APP_DB;
    const profileData = await db.prepare('SELECT name FROM profiles WHERE user_id = ?').bind(userId).first<{ name: string | null }>();

    const email = (userEmail || '').trim().toLowerCase();
    if (!email) {
      return c.json({ error: 'Your account has no email address on file' }, 400);
    }

    const orderId = `order_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const orderRowId = crypto.randomUUID();

    // Record the order with the server's amount before going to Cashfree, so
    // verification later compares against a number the client never touched.
    await db
      .prepare(
        `INSERT INTO payment_orders (id, user_id, order_id, plan_id, amount, currency, status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`
      )
      .bind(orderRowId, userId, orderId, plan.id, plan.amount, plan.currency)
      .run();

    const orderRecord = await db.prepare('SELECT * FROM payment_orders WHERE id = ?').bind(orderRowId).first<OrderRecord>();
    if (!orderRecord) {
      console.error('[Payment] Failed to create order record');
      return c.json({ error: 'Failed to create order' }, 500);
    }

    const frontendUrl = c.env.FRONTEND_URL || 'https://vivly.app';

    let cashfreeOrder;
    try {
      cashfreeOrder = await createCashfreeOrder(c.env, {
        orderId,
        amount: plan.amount,
        currency: plan.currency,
        customerId: userId,
        customerEmail: email,
        customerPhone: '9999999999',
        customerName: profileData?.name || email.split('@')[0] || 'Customer',
        returnUrl: `${frontendUrl}/pricing?order_id={order_id}`,
        notifyUrl: `${new URL(c.req.url).origin}/api/payment/webhook`,
      });
    } catch (error: any) {
      await db.prepare(`UPDATE payment_orders SET status = 'failed' WHERE id = ?`).bind(orderRecord.id).run();
      console.error('[Payment] Cashfree order creation failed:', error);
      return c.json({ error: 'Could not start checkout. Please try again.' }, 502);
    }

    return c.json({
      orderId,
      orderAmount: plan.amount,
      orderCurrency: plan.currency,
      orderNote: plan.label,
      paymentSessionId: cashfreeOrder.payment_session_id,
    });
  } catch (error: any) {
    console.error('[Payment] Create order error:', error);
    return c.json({ error: 'Failed to create order' }, 500);
  }
});

/**
 * POST /api/payment/verify-payment
 * Confirms an order against Cashfree and grants the subscription if it is paid.
 * The webhook is the primary path; this exists so the UI can settle promptly
 * after checkout without waiting for the callback.
 */
paymentRoutes.post('/verify-payment', async (c) => {
  try {
    const userId = c.get('userId');
    const body = await c.req.json().catch(() => ({}));
    const { orderId } = body || {};

    if (!orderId || typeof orderId !== 'string') {
      return c.json({ error: 'Order ID is required' }, 400);
    }

    if (!isCashfreeConfigured(c.env)) {
      return c.json({ error: 'Payments are temporarily unavailable' }, 503);
    }

    const db = c.env.APP_DB;
    const orderRecord = await db.prepare('SELECT * FROM payment_orders WHERE order_id = ?').bind(orderId).first<OrderRecord>();

    if (!orderRecord) {
      return c.json({ error: 'Order not found' }, 404);
    }
    if (orderRecord.user_id !== userId) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const plan = getPlan(orderRecord.plan_id);
    if (!plan) {
      console.error('[Payment] Order references an unknown plan:', orderRecord.plan_id);
      return c.json({ error: 'Order references an unknown plan' }, 500);
    }

    // Already settled by the webhook — report success without re-granting.
    if (orderRecord.status === 'paid') {
      return c.json({ success: true, planId: plan.id, tierId: plan.tierId });
    }

    const remoteOrder = await fetchCashfreeOrder(c.env, orderId);
    if (!remoteOrder) {
      return c.json({ success: false, error: 'Could not confirm payment' }, 502);
    }

    const isPaid = remoteOrder.order_status === 'PAID' && Number(remoteOrder.order_amount) === plan.amount;

    if (!isPaid) {
      await db
        .prepare('UPDATE payment_orders SET status = ? WHERE id = ?')
        .bind(remoteOrder.order_status === 'PAID' ? 'mismatch' : 'failed', orderRecord.id)
        .run();

      if (remoteOrder.order_status === 'PAID') {
        console.error('[Payment] Amount mismatch', { orderId, expected: plan.amount, received: remoteOrder.order_amount });
      }
      return c.json({ success: false, error: 'Payment not confirmed' }, 400);
    }

    await grantSubscription(db, orderRecord, plan, body?.paymentId ?? null);

    return c.json({ success: true, planId: plan.id, tierId: plan.tierId });
  } catch (error: any) {
    console.error('[Payment] Verify payment error:', error);
    return c.json({ error: 'Failed to verify payment' }, 500);
  }
});

/**
 * POST /api/payment/webhook
 * Cashfree's server-to-server callback. Public by necessity — the signature is
 * the authentication, so an unsigned or missigned request is rejected outright.
 * Signature verification logic is UNCHANGED from the Supabase version.
 */
paymentRoutes.post('/webhook', async (c) => {
  const rawBody = await c.req.text();
  const signature = c.req.header('x-webhook-signature') || '';
  const timestamp = c.req.header('x-webhook-timestamp') || '';
  const secret = c.env.CASHFREE_WEBHOOK_SECRET || c.env.CASHFREE_SECRET_KEY || '';

  const valid = await verifyWebhookSignature(secret, timestamp, rawBody, signature);
  if (!valid) {
    console.warn('[Payment] Rejected webhook with invalid signature');
    return c.json({ error: 'Invalid signature' }, 401);
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return c.json({ error: 'Malformed payload' }, 400);
  }

  const orderId = event?.data?.order?.order_id;
  const paymentStatus = event?.data?.payment?.payment_status;
  const paymentId = event?.data?.payment?.cf_payment_id ?? null;
  const paidAmount = Number(event?.data?.order?.order_amount ?? NaN);

  if (!orderId) {
    return c.json({ received: true, ignored: 'no order id' });
  }
  if (paymentStatus !== 'SUCCESS') {
    return c.json({ received: true, ignored: `status ${paymentStatus}` });
  }

  const db = c.env.APP_DB;
  const orderRecord = await db.prepare('SELECT * FROM payment_orders WHERE order_id = ?').bind(orderId).first<OrderRecord>();

  if (!orderRecord) {
    console.error('[Payment] Webhook for unknown order:', orderId);
    return c.json({ received: true, ignored: 'unknown order' });
  }

  const plan = getPlan(orderRecord.plan_id);
  if (!plan) {
    console.error('[Payment] Webhook order references unknown plan:', orderRecord.plan_id);
    return c.json({ received: true, ignored: 'unknown plan' });
  }

  if (Number.isFinite(paidAmount) && paidAmount !== plan.amount) {
    console.error('[Payment] Webhook amount mismatch', { orderId, expected: plan.amount, received: paidAmount });
    await db.prepare(`UPDATE payment_orders SET status = 'mismatch' WHERE id = ?`).bind(orderRecord.id).run();
    return c.json({ received: true, ignored: 'amount mismatch' });
  }

  try {
    await grantSubscription(db, orderRecord, plan, paymentId ? String(paymentId) : null);
  } catch (error) {
    console.error('[Payment] Webhook grant failed:', error);
    return c.json({ error: 'Could not process webhook' }, 500);
  }

  return c.json({ received: true });
});

/**
 * GET /api/payment/status
 * Current entitlement for the signed-in user. This is the only source the
 * client should trust for what tier someone is on.
 */
paymentRoutes.get('/status', async (c) => {
  try {
    const userId = c.get('userId');
    const db = c.env.APP_DB;

    const subscription = await db
      .prepare("SELECT * FROM user_subscriptions WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1")
      .bind(userId)
      .first<SubscriptionRecord>();

    if (!subscription) {
      return c.json({ active: false, tier: 'free' });
    }

    if (new Date() > new Date(subscription.end_date)) {
      await db.prepare(`UPDATE user_subscriptions SET status = 'expired' WHERE id = ?`).bind(subscription.id).run();
      await db
        .prepare(
          `INSERT INTO user_preferences (user_id, tier, updated_at) VALUES (?, 'free', ?)
           ON CONFLICT(user_id) DO UPDATE SET tier='free', updated_at=excluded.updated_at`
        )
        .bind(userId, new Date().toISOString())
        .run();

      return c.json({ active: false, tier: 'free', expired: true });
    }

    return c.json({ active: true, tier: subscription.tier_id, planId: subscription.plan_id, endDate: subscription.end_date });
  } catch (error: any) {
    console.error('[Payment] Get status error:', error);
    return c.json({ error: 'Failed to get subscription status' }, 500);
  }
});

/**
 * POST /api/payment/cancel-subscription
 */
paymentRoutes.post('/cancel-subscription', async (c) => {
  try {
    const userId = c.get('userId');
    const db = c.env.APP_DB;

    const subscription = await db
      .prepare("SELECT * FROM user_subscriptions WHERE user_id = ? AND status = 'active'")
      .bind(userId)
      .first<SubscriptionRecord>();

    if (!subscription) {
      return c.json({ error: 'No active subscription found' }, 404);
    }

    await db
      .prepare(`UPDATE user_subscriptions SET status = 'cancelled', cancelled_at = ? WHERE id = ?`)
      .bind(new Date().toISOString(), subscription.id)
      .run();

    return c.json({ success: true });
  } catch (error: any) {
    console.error('[Payment] Cancel subscription error:', error);
    return c.json({ error: 'Failed to cancel subscription' }, 500);
  }
});

export default paymentRoutes;
