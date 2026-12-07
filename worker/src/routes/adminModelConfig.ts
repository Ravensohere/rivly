import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { requireAdmin } from '../middleware/admin';
import { MODEL_FOR_TASK, AVAILABLE_MODELS } from '../config/constants';

const adminModelConfigRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

/**
 * Real model-configuration control, connected to the actual execution path:
 * worker/src/services/modelConfig.ts's resolveModel() is what
 * riva.ts/orb.ts/insights.ts/learningPath.ts actually call before invoking
 * Groq - a row written here changes which model the NEXT real request for
 * that task uses. Never a free-text model id: both GET and PUT are bounded
 * to AVAILABLE_MODELS, the deployment's real model catalog. Provider API
 * keys are never read or returned here.
 */

// GET /admin/model-config - current routing: default + any live override
adminModelConfigRoutes.get('/', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  const { results: overrides } = await c.env.APP_DB
    .prepare('SELECT task_name, model, updated_by, updated_at FROM model_config_overrides')
    .all<{ task_name: string; model: string; updated_by: string | null; updated_at: string }>();

  const overrideByTask = new Map(overrides.map((o) => [o.task_name, o]));

  const tasks = Object.entries(MODEL_FOR_TASK).map(([taskName, defaultModel]) => {
    const override = overrideByTask.get(taskName);
    return {
      task: taskName,
      defaultModel,
      activeModel: override?.model ?? defaultModel,
      isOverridden: !!override,
      updatedBy: override?.updated_by ?? null,
      updatedAt: override?.updated_at ?? null,
    };
  });

  return c.json({ availableModels: AVAILABLE_MODELS, tasks });
});

// PUT /admin/model-config/:task - set or clear an override for one task
adminModelConfigRoutes.put('/:task', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  const task = c.req.param('task');
  if (!(task in MODEL_FOR_TASK)) {
    return c.json({ error: `Unknown task. Valid tasks: ${Object.keys(MODEL_FOR_TASK).join(', ')}` }, 400);
  }

  const body = await c.req.json().catch(() => ({}));
  const { model } = body as { model?: string | null };

  if (model === null || model === undefined) {
    // Clear the override - task goes back to its hardcoded default.
    await c.env.APP_DB.prepare('DELETE FROM model_config_overrides WHERE task_name = ?').bind(task).run();
    return c.json({ task, activeModel: MODEL_FOR_TASK[task as keyof typeof MODEL_FOR_TASK], isOverridden: false });
  }

  if (!AVAILABLE_MODELS.includes(model)) {
    return c.json({ error: `Unknown model. Available: ${AVAILABLE_MODELS.join(', ')}` }, 400);
  }

  const updatedBy = c.get('userEmail') ?? 'admin';
  await c.env.APP_DB.prepare(
    `INSERT INTO model_config_overrides (task_name, model, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(task_name) DO UPDATE SET model=excluded.model, updated_by=excluded.updated_by, updated_at=excluded.updated_at`
  )
    .bind(task, model, updatedBy, new Date().toISOString())
    .run();

  return c.json({ task, activeModel: model, isOverridden: true, updatedBy });
});

export default adminModelConfigRoutes;
