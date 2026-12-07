import { MODEL_FOR_TASK, AVAILABLE_MODELS } from '../config/constants';

/**
 * Resolves which model a task actually uses at request time: an admin
 * override in D1 (model_config_overrides) if one exists and is still a
 * model this deployment can route to, otherwise the hardcoded default in
 * worker/src/config/constants.ts. Called from the route layer (which has
 * APP_DB access) and threaded into the services/ai/groq.ts functions as an
 * explicit parameter - those functions have no env access of their own.
 */
export async function resolveModel(db: D1Database, taskName: keyof typeof MODEL_FOR_TASK): Promise<string> {
  const row = await db
    .prepare('SELECT model FROM model_config_overrides WHERE task_name = ?')
    .bind(taskName)
    .first<{ model: string }>();

  if (row?.model && AVAILABLE_MODELS.includes(row.model)) {
    return row.model;
  }
  return MODEL_FOR_TASK[taskName];
}
