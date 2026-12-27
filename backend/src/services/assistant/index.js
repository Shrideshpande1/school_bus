/**
 * The assistant (`M23`).
 *
 * One question in, one answer out, and the whole of the orchestration decision
 * is: how little can this cost?
 *
 *   resolver matched            -> run the tool, render a template. 0 model calls.
 *   resolver missed, budget ok  -> plan with the model, run the tool, render.  1.
 *   template declined to render -> narrate, if the budget is comfortable.      2.
 *   no key, or budget spent     -> say so, answer what the resolver can.       0.
 *
 * The tool always runs under the caller's own `ctx`, so the tenant boundary,
 * the relationship scope and every permission are enforced exactly where they
 * are enforced for a screen — in `tenantRepository.scope()` and in the
 * services. Nothing in this directory is a second implementation of any of it,
 * which is the point: a second implementation is a second thing to get wrong.
 */
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { ERROR_CODES } from '../../constants/errorCodes.js';
import { AppError, isAppError } from '../../errors/AppError.js';
import { scrubText } from '../../utils/redact.js';
import { AssistantThread } from '../../models/AssistantThread.js';

import { TOOLS, toolsFor } from './tools.js';
import { resolve, suggestionsFor } from './resolver.js';
import { plan } from './planner.js';
import { renderTemplate, narrate, collectLinks } from './composer.js';
import { spend, refund, mayNarrate, remaining } from './quota.js';
import { modelEnabled } from '../llm/geminiClient.js';

const log = logger.child({ module: 'assistant' });

/**
 * Which template renders which tool, when the model chose the tool.
 *
 * The resolver carries its own template because a shape knows what it asked
 * for — "who drives bus 7" and "tell me about bus 7" both call `get_bus` and
 * want different sentences. The planner has no such context, so a tool gets
 * its most generally useful rendering here.
 */
const TEMPLATE_FOR_TOOL = Object.freeze({
  search_anything: 'search',
  get_student: 'student_transport',
  students_on_bus: 'students_on_bus',
  get_bus: 'bus_detail',
  list_buses: 'list_buses',
  crew_contact: 'crew_contact',
  get_route: 'route_stops',
  trips_today: 'trips_today',
  get_trip: 'trip_detail',
  where_is_bus: 'where_is_bus',
  bus_capacity: 'bus_capacity',
  operations_today: 'operations_today',
  open_safety: 'open_safety',
  attendance_report: 'attendance',
  punctuality_report: 'punctuality',
  utilisation_report: 'utilisation',
  list_classes: 'list_classes',
  list_contractors: 'list_contractors',
  billing_status: 'billing',
});

/** Fire-and-forget: a failed audit write must not fail the user's question. */
function record(row) {
  AssistantThread.create(row).catch((err) =>
    log.warn({ err: err.message }, 'could not record assistant question'),
  );
}

/**
 * Run a tool for a caller.
 *
 * The permission is checked here as well as in the planner's declaration set.
 * Two checks for one rule is usually a smell; here it is deliberate, because
 * the two protect against different things — the declaration set stops the
 * model being *told* about a capability, and this stops anything that reached
 * the executor by another route from using one.
 */
function runTool(ctx, toolName, args) {
  const tool = TOOLS[toolName];
  if (!tool) throw new AppError(ERROR_CODES.NOT_FOUND, 'No such tool.');

  if (!toolsFor(ctx.actor).includes(toolName)) {
    /*
     * Not "forbidden". The caller never asked for a tool by name — they asked
     * a question — and telling them a capability exists but is withheld is a
     * disclosure they did not earn. From where they stand, the assistant
     * simply did not understand.
     */
    throw new AppError(ERROR_CODES.NOT_FOUND, 'I cannot answer that one.');
  }

  /*
   * Not `async`. The two guards above throw synchronously and the handler's
   * promise is returned as it is; every call site awaits inside a `try`, so a
   * synchronous throw and a rejected promise are caught identically. Marking
   * it async would only wrap the result in a second promise.
   */
  return tool.run(ctx, args ?? {});
}

/**
 * Answer a question.
 *
 * @param {object} ctx tenant context from `contextFrom(req)`
 * @param {{question: string, correlationId?: string}} params
 */
export async function ask(ctx, { question, correlationId } = {}) {
  const startedAt = Date.now();
  const text = scrubText(question, 500);

  if (!text) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Ask a question first.');
  }

  const allowed = toolsFor(ctx.actor);
  const base = {
    schoolId: ctx.schoolId,
    askedByUserId: ctx.actor?.id,
    askedByRole: ctx.actor?.role,
    question: text,
    correlationId,
  };

  if (allowed.length === 0) {
    record({ ...base, path: 'NONE', failure: 'NO_TOOLS' });
    return {
      answer: 'There is nothing I can look up for your account.',
      path: 'NONE',
      links: [],
      suggestions: [],
    };
  }

  /* ---- Layer 1: the resolver ------------------------------------------- */

  const matched = resolve(text, allowed);

  if (matched) {
    try {
      const result = await runTool(ctx, matched.tool, matched.args);
      const rendered = renderTemplate(matched.shape.template, result);

      /*
       * A template that declined is allowed to borrow the model, but only
       * when the budget is comfortable — a resolver hit that then spends a
       * call has lost most of what made it worth having.
       */
      let answer = rendered;
      let modelCalls = 0;
      let usage = { in: 0, out: 0 };

      if (!answer && modelEnabled() && (await mayNarrate(ctx.schoolId))) {
        const taken = await spend(ctx.schoolId);
        if (taken.allowed) {
          try {
            const narrated = await narrate({ question: text, tool: matched.tool, result });
            answer = narrated.text;
            modelCalls = 1;
            usage = narrated.usage;
          } catch (err) {
            await refund(ctx.schoolId);
            log.debug({ err: err.message }, 'narration failed after resolver hit');
          }
        }
      }

      record({
        ...base,
        path: 'RESOLVER',
        intent: matched.intent,
        tool: matched.tool,
        toolArgs: matched.args,
        modelCalls,
        tokensIn: usage.in,
        tokensOut: usage.out,
        latencyMs: Date.now() - startedAt,
      });

      return {
        answer: answer ?? 'Here is what I found.',
        path: 'RESOLVER',
        intent: matched.intent,
        tool: matched.tool,
        data: result,
        links: collectLinks(result).slice(0, 8),
        modelCalls,
        suggestions: [],
      };
    } catch (err) {
      /*
       * A resolver hit whose lookup failed is usually a misread entity — "bus
       * 7" when the fleet numbers are VAN-00n. Falling through to the planner
       * is the right recovery, and it only costs a call when there is one to
       * spend.
       */
      if (!isAppError(err)) throw err;
      log.debug({ intent: matched.intent, err: err.message }, 'resolver hit did not resolve');

      const ambiguous = err.details?.ambiguous;
      if (ambiguous?.length) {
        record({ ...base, path: 'RESOLVER', intent: matched.intent, failure: 'AMBIGUOUS', latencyMs: Date.now() - startedAt });
        return {
          answer: `Several records match that. Did you mean ${ambiguous
            .slice(0, 5)
            .map((a) => `${a.name}${a.admissionNumber ? ` (${a.admissionNumber})` : ''}`)
            .join(', ')}?`,
          path: 'RESOLVER',
          intent: matched.intent,
          links: [],
          suggestions: [],
          modelCalls: 0,
        };
      }
    }
  }

  /* ---- Layer 2: the planner -------------------------------------------- */

  if (!modelEnabled()) {
    record({ ...base, path: 'NONE', failure: 'NO_MODEL', latencyMs: Date.now() - startedAt });
    return {
      answer:
        'I did not recognise that one, and the language model is not configured on this deployment — so I can only answer the questions I know by shape.',
      path: 'NONE',
      degraded: ERROR_CODES.ASSISTANT_UNAVAILABLE,
      links: [],
      suggestions: suggestionsFor(allowed),
      modelCalls: 0,
    };
  }

  const taken = await spend(ctx.schoolId);
  if (!taken.allowed) {
    record({ ...base, path: 'NONE', failure: taken.reason, degraded: taken.reason, latencyMs: Date.now() - startedAt });
    return {
      answer:
        'I did not recognise that one, and today’s allowance for the language model is spent. Try one of the questions below, or rephrase using a bus or student name.',
      path: 'NONE',
      degraded: ERROR_CODES.ASSISTANT_QUOTA_EXHAUSTED,
      links: [],
      suggestions: suggestionsFor(allowed),
      modelCalls: 0,
    };
  }

  let planned;
  try {
    planned = await plan({ question: text, principal: ctx.actor });
  } catch (err) {
    await refund(ctx.schoolId);
    log.warn({ err: err.message, status: err.status }, 'planner failed');

    record({ ...base, path: 'PLANNER', failure: 'MODEL_ERROR', latencyMs: Date.now() - startedAt });
    return {
      answer: err.quota
        ? 'The language model has no quota left today. I can still answer the questions I know by shape.'
        : 'I could not reach the language model just now. I can still answer the questions I know by shape.',
      path: 'NONE',
      degraded: err.quota ? ERROR_CODES.ASSISTANT_QUOTA_EXHAUSTED : ERROR_CODES.ASSISTANT_UNAVAILABLE,
      links: [],
      suggestions: suggestionsFor(allowed),
      modelCalls: 0,
    };
  }

  if (!planned) {
    record({ ...base, path: 'PLANNER', failure: 'NO_PLAN', modelCalls: 1, latencyMs: Date.now() - startedAt });
    return {
      answer: 'I could not work out what to look up for that. Try naming a bus, a student or a route.',
      path: 'PLANNER',
      links: [],
      suggestions: suggestionsFor(allowed),
      modelCalls: 1,
    };
  }

  let result;
  try {
    result = await runTool(ctx, planned.tool, planned.args);
  } catch (err) {
    if (!isAppError(err)) throw err;
    record({
      ...base,
      path: 'PLANNER',
      tool: planned.tool,
      toolArgs: planned.args,
      failure: err.code ?? 'TOOL_ERROR',
      modelCalls: 1,
      latencyMs: Date.now() - startedAt,
    });
    return {
      answer: `I looked for that and found nothing. ${err.message}`,
      path: 'PLANNER',
      tool: planned.tool,
      links: [],
      suggestions: [],
      modelCalls: 1,
    };
  }

  let answer = renderTemplate(TEMPLATE_FOR_TOOL[planned.tool], result);
  let modelCalls = 1;
  let usage = planned.usage ?? { in: 0, out: 0 };

  if (!answer && (await mayNarrate(ctx.schoolId))) {
    const second = await spend(ctx.schoolId);
    if (second.allowed) {
      try {
        const narrated = await narrate({ question: text, tool: planned.tool, result });
        answer = narrated.text;
        modelCalls = 2;
        usage = { in: usage.in + narrated.usage.in, out: usage.out + narrated.usage.out };
      } catch (err) {
        await refund(ctx.schoolId);
        log.debug({ err: err.message }, 'narration failed after planning');
      }
    }
  }

  record({
    ...base,
    path: 'PLANNER',
    tool: planned.tool,
    toolArgs: planned.args,
    modelCalls,
    tokensIn: usage.in,
    tokensOut: usage.out,
    latencyMs: Date.now() - startedAt,
  });

  return {
    answer: answer ?? 'Here is what I found.',
    path: 'PLANNER',
    tool: planned.tool,
    data: result,
    links: collectLinks(result).slice(0, 8),
    modelCalls,
    suggestions: [],
  };
}

/**
 * What the box offers before anything is typed, and what state it is in.
 *
 * `modelEnabled` is reported so the UI can say "reduced mode" honestly rather
 * than leaving a user to work out why their phrasing suddenly matters.
 */
export async function status(ctx) {
  const allowed = toolsFor(ctx.actor);
  const left = env.assistant.modelEnabled ? await remaining(ctx.schoolId) : { school: 0, platform: 0 };

  return {
    enabled: allowed.length > 0,
    modelEnabled: env.assistant.modelEnabled,
    suggestions: suggestionsFor(allowed),
    budget: { school: left.school, platform: left.platform },
  };
}

/** Recent questions from this user, for the history pane. */
export async function history(ctx, { limit = 15 } = {}) {
  const rows = await AssistantThread.find({
    schoolId: ctx.schoolId,
    askedByUserId: ctx.actor?.id,
  })
    .select('publicId question intent path tool createdAt')
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(limit) || 15, 50))
    .lean();

  return rows.map((r) => ({
    publicId: r.publicId,
    question: r.question,
    at: r.createdAt,
  }));
}

export default { ask, status, history };
