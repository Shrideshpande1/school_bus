/**
 * The Gemini client, and the only file in the codebase that talks to Google.
 *
 * **No SDK.** Node 22 has `fetch`, and the two calls this product makes —
 * generate with tools, generate with tool results — are a POST each. A
 * dependency here would buy retry logic we want to control ourselves (the free
 * tier's 429 is a budget signal, not a transient fault) and a model-name
 * abstraction we specifically do not want, since Google re-routes those on
 * their own schedule.
 *
 * **The key travels in a header, never the query string.** Google accepts
 * `?key=`, and that is how most examples are written; it is also how an API
 * key ends up in a proxy log, an error message or a stack trace. `x-goog-api-key`
 * cannot leak that way.
 *
 * Nothing here knows what a school or a student is. It takes parts, returns
 * parts, and refuses to take longer than it was told to.
 */
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const log = logger.child({ module: 'gemini' });

/** Raised when Google said no. Carries whether trying again could help. */
export class GeminiError extends Error {
  constructor(message, { status, retryable = false, quota = false } = {}) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.retryable = retryable;
    this.quota = quota;
  }
}

export const modelEnabled = () => env.assistant.modelEnabled;

/**
 * One call to `generateContent`.
 *
 * @param {object} params
 * @param {Array}  params.contents       the conversation so far, Gemini's shape
 * @param {Array}  [params.tools]        function declarations, or omitted
 * @param {string} [params.system]       system instruction text
 * @param {'AUTO'|'ANY'|'NONE'} [params.toolMode]
 * @param {number} [params.maxOutputTokens]
 * @returns {Promise<{parts: Array, usage: object, finishReason: string}>}
 */
export async function generate({
  contents,
  tools,
  system,
  toolMode = 'AUTO',
  maxOutputTokens = 800,
  temperature = 0,
} = {}) {
  if (!env.assistant.modelEnabled) {
    throw new GeminiError('No model key is configured.', { status: 0 });
  }

  const body = {
    contents,
    generationConfig: { temperature, maxOutputTokens, candidateCount: 1 },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (tools?.length) {
    body.tools = [{ functionDeclarations: tools }];
    body.toolConfig = { functionCallingConfig: { mode: toolMode } };
  }

  /*
   * An abort controller rather than a `timeout` option, because `fetch` has
   * none and a hung request would otherwise hold the user's connection open
   * until something upstream gave up. The assistant is a convenience; it does
   * not get to be the slowest thing on the page.
   */
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.assistant.timeoutMs);

  let response;
  try {
    response = await fetch(`${ENDPOINT}/${encodeURIComponent(env.assistant.model)}:generateContent`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': env.assistant.apiKey,
      },
      body: JSON.stringify(body),
    });
  } catch (cause) {
    const aborted = cause?.name === 'AbortError';
    throw new GeminiError(
      aborted ? 'The model did not answer in time.' : 'The model could not be reached.',
      { status: 0, retryable: !aborted },
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    /*
     * The body is read for the status, not for the user. Google's error text
     * can echo the request, so it goes to the log at debug and never into an
     * API response.
     */
    const detail = await response.text().catch(() => '');
    log.debug({ status: response.status, detail: detail.slice(0, 500) }, 'gemini refused');

    if (response.status === 429) {
      throw new GeminiError('The model’s quota is exhausted.', {
        status: 429,
        quota: true,
      });
    }
    if (response.status === 404) {
      throw new GeminiError(
        `The model "${env.assistant.model}" is not available to this key. Google retires and re-routes model names — check GEMINI_MODEL.`,
        { status: 404 },
      );
    }
    throw new GeminiError('The model refused the request.', {
      status: response.status,
      retryable: response.status >= 500,
    });
  }

  const json = await response.json();
  const candidate = json?.candidates?.[0];

  return {
    parts: candidate?.content?.parts ?? [],
    finishReason: candidate?.finishReason ?? 'STOP',
    usage: {
      in: json?.usageMetadata?.promptTokenCount ?? 0,
      out: json?.usageMetadata?.candidatesTokenCount ?? 0,
    },
  };
}

/** The function calls in a response, if any. */
export const functionCalls = (parts = []) =>
  parts.filter((p) => p?.functionCall).map((p) => p.functionCall);

/** The plain text in a response, joined. */
export const textOf = (parts = []) =>
  parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();

export default { generate, functionCalls, textOf, modelEnabled, GeminiError };
