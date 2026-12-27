/**
 * Layer two: the model, used as narrowly as possible.
 *
 * The planner's whole job is turning a sentence the resolver did not recognise
 * into a tool call. It is given the question and a menu; it chooses from the
 * menu. It never sees a record, never sees `schoolId`, and never receives
 * anything it could use to widen its own reach — because the thing it is
 * choosing from has already been narrowed to what the asker may do.
 *
 * **The declaration set is the security boundary.** A tool whose permission
 * the caller does not hold is not described to the model at all. This is
 * stronger than refusing the call afterwards: the model cannot be talked into
 * asking for a capability it was never told exists, and an injected
 * instruction in a student's notes field cannot name one either.
 *
 * The returned call is then validated against the same list on the way back,
 * because a boundary you only enforce in one direction is a boundary you are
 * trusting the other side to respect.
 */
import { generate, functionCalls, textOf, GeminiError } from '../llm/geminiClient.js';
import { TOOLS, declarationsFor, toolsFor } from './tools.js';
import { logger } from '../../config/logger.js';

const log = logger.child({ module: 'assistant.planner' });

/**
 * What the model is told about its job.
 *
 * Short on purpose: every token here is spent on every call, and the free tier
 * is counted in calls *and* tokens. It says what the product is, what the
 * model is for, and the one thing it must not do.
 */
const SYSTEM = [
  'You are the question-answering assistant inside a school bus management system.',
  'A member of school office staff is asking about their own school: its students, buses, drivers, caretakers, routes, stops, trips, attendance and safety records.',
  '',
  'Your only job is to choose the function that would answer the question, and to fill its arguments from the question.',
  'Choose exactly one function. If several could apply, choose the most specific.',
  'If nothing fits, call search_anything with whatever name or identifier the question contains.',
  '',
  'Never ask the user a question back. Never explain your choice. Never invent an identifier that is not in the question.',
].join('\n');

/**
 * Ask the model which tool answers this.
 *
 * @param {object} params
 * @param {string} params.question
 * @param {object} params.principal the asker, for the declaration set
 * @returns {Promise<{tool: string, args: object, usage: object} | null>}
 */
export async function plan({ question, principal }) {
  const allowed = toolsFor(principal);
  if (allowed.length === 0) return null;

  const declarations = declarationsFor(principal);

  const { parts, usage } = await generate({
    system: SYSTEM,
    /*
     * The question is wrapped and labelled rather than dropped in bare. It is
     * user input going into a prompt, and the label is what lets the model
     * treat the following line as a thing to be answered rather than as a
     * continuation of its own instructions.
     */
    contents: [{ role: 'user', parts: [{ text: `Question: ${question}` }] }],
    tools: declarations,
    /*
     * ANY, not AUTO. The planner has exactly one acceptable output — a
     * function call — and AUTO lets the model answer in prose instead, which
     * would be an answer invented from nothing rather than read from the
     * database. Forcing a call means the worst case is the wrong tool, not a
     * fabricated fact.
     */
    toolMode: 'ANY',
    maxOutputTokens: 256,
  });

  const calls = functionCalls(parts);
  if (calls.length === 0) {
    log.debug({ text: textOf(parts).slice(0, 200) }, 'planner returned no call');
    return null;
  }

  const [call] = calls;

  /*
   * Validate on the way back. The model should only be able to name a tool it
   * was given, but "should only" is not a control — a future change that
   * widens the declaration set by accident, or a response crafted by anything
   * sitting between us and Google, would otherwise walk straight into the
   * executor.
   */
  if (!Object.hasOwn(TOOLS, call.name) || !allowed.includes(call.name)) {
    log.warn({ tool: call.name }, 'planner named a tool outside the declaration set');
    return null;
  }

  return {
    tool: call.name,
    args: call.args && typeof call.args === 'object' ? call.args : {},
    usage,
  };
}

export { GeminiError };
export default { plan };
