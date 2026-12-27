/**
 * The assistant's endpoints (`M23`).
 *
 * Its own module rather than a block in `resources.js`, because it is not a
 * collection: there is no list, no get by id, no create. `collection()` would
 * give it five methods it has no use for.
 */
import { api, unwrap } from './client.js';

export const assistant = {
  /** Ask a question. Resolves to `{ answer, links, data, path, degraded }`. */
  ask: (question, { signal } = {}) =>
    api.post('/assistant/ask', { question }, { signal }).then(unwrap),

  /** What it can answer for this account, and whether the model is configured. */
  status: () => api.get('/assistant/status').then(unwrap),

  /** This user's recent questions. */
  history: (limit) => api.get('/assistant/history', { params: { limit } }).then(unwrap),
};

export default assistant;
