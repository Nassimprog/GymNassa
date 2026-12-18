// Reactive singleton backing the PT drawer (spec 5.7/8) — lives outside any
// one screen's lifecycle (like auth.svelte.ts / sync.svelte.ts) so the
// conversation and drawer open/closed state survive navigating around the
// app. Chat messages themselves are persisted as `chat:*` PouchDB docs
// (queries.ts), so they also survive a kill-and-reopen and sync like
// everything else.
import {
  getAllChatMessages,
  saveChatMessage,
  clearChatHistory,
  updateToolCallStatus,
  getProfileSettings,
  getDeviceSettings,
  updateDeviceSettings,
  getReferenceNotes,
  getAllMuscles,
  getAllExercises,
  slugOf,
} from '../db/queries';
import { buildContextSummary } from './context';
import { todayStr, nowTimeStr, dayOfWeek, dateStr, dateStrDMY, addDays } from '../format';
import { streamChat, listModels, type ChatTurn, type LlmToolCall } from './llm';
import {
  TOOL_DEFINITIONS,
  buildToolContext,
  parseToolCall,
  formatMuscleVocabulary,
  extractFallbackAction,
  isToolName,
  mentionsUnexecutedTool,
} from './tools';
import type { ExerciseLinkTarget } from './exerciseLinks';
import type { ChatDoc, ToolCallRecord } from '../db/schema';

export type ReachableState = 'unknown' | 'checking' | 'online' | 'offline';

const BASE_PERSONA =
  'You are an experienced, knowledgeable personal trainer with direct access to this ' +
  "user's real training AND nutrition data below — including their individual logged " +
  "meals, not just daily totals. Use it to spot trends, suggest programming " +
  'changes, flag potential overtraining or plateaus, and ground your answers in ' +
  "their actual numbers — don't give generic advice when their data can answer the " +
  'question directly. You can also answer general fitness questions. Be concise and practical.';

const TOOL_INSTRUCTIONS_HEADER =
  '## Tools\n' +
  'IMPORTANT: you do NOT need a tool to read the user\'s existing data — their training history, PBs, ' +
  'cardio sessions, profile (height, age, sex), body metrics and measurements, goals, templates, favourite meals ' +
  'and nutrition (including each individual meal they\'ve logged, per day, for the last 7 days) are already given to you in the data sections below. Never say you "don\'t have a ' +
  'tool" to look something up or read logged data — just answer directly from the sections below; if what\'s ' +
  'asked about is outside the window given (e.g. further back than shown), say so rather than claiming you ' +
  'have no access at all. ' +
  'Tools are ONLY for taking new actions the app needs to actually write to the database: ' +
  TOOL_DEFINITIONS.map((t) => t.function.name).join(', ') +
  '. Use them when the user asks you to add/log/save/edit/delete something rather than just describing what ' +
  'they should do. Never ask the user to paste JSON, or tell them to "log it in the app" themselves, when a ' +
  'tool already exists for it — call the tool. ' +
  'Always confirm with the user before executing a tool — describe what you\'re about to do and why; ' +
  'the app itself will also show them a card to confirm or cancel before anything is written. ' +
  'IMPORTANT: only ever say something has been created/logged/updated/deleted if you actually made a real tool ' +
  'call for it in this same response — never say "I\'ve deleted it" or "done" as a substitute for actually ' +
  'calling the tool. If you cannot make a real tool call, say what you would do and ask the user to try again, ' +
  "rather than claiming it's already done. " +
  'When creating exercises, select primaryMuscles and secondaryMuscles ONLY from the muscle ID list below — ' +
  'use standard exercise science to assign them accurately (e.g. list all quad heads for quad-dominant exercises, ' +
  'both bicep heads for curl variations). ' +
  'If the user points out a mistake in an existing exercise (wrong muscles/category, a typo, an accidental ' +
  "duplicate) use update_exercise or delete_exercise on it rather than creating a new one. " +
  'When the user says they took or had something on their Supplements list, use log_supplement, not log_meal, ' +
  'so their saved dose and blend are used. If it has no dose set yet, or isn\'t on the list, ask what one dose ' +
  'is and save it with save_supplement first. Never make up supplement doses or nutrition figures. ' +
  'You have a reference document for persistent notes, included below — read it at the start of each session, ' +
  'and update it with save_reference_notes when you notice patterns, plateaus, or important changes; keep it ' +
  'concise and consolidate older entries when space is limited (it replaces the whole document, so include ' +
  'anything from the old notes still worth keeping). ' +
  'The user\'s custom instructions below take priority over your defaults. ' +
  'If your tool-calling mechanism seems unavailable, fall back to writing a line of the exact form ' +
  '`ACTION: tool_name {"arg": "value"}` (valid JSON arguments) instead of a native tool call.';

// Real-world testing surfaced the markdown renderer choking on list items the
// model indented by 4+ spaces (snarkdown's minimal parser treats that as an
// indented code block, not a list — see markdown.ts's dedentListLines for
// the matching tolerance fix on the rendering side; this instruction is the
// first line of defence, not a substitute for it).
const FORMATTING_INSTRUCTIONS =
  '## Formatting\n' +
  'Use plain markdown. Never indent lists by four or more spaces. No emojis. ' +
  "Use the user's actual numbers from the data below, not placeholder examples.";

// Also from real-world testing: left to its own defaults the model tended
// toward 2.2g/kg as THE protein target rather than a ceiling some trainees
// reach for — 1.6g/kg is the better default for most people most of the
// time (ISSN position stand range is ~1.4-2.0g/kg; 1.6 sits solidly in it).
const NUTRITION_GUIDANCE =
  '## Nutrition guidance\n' +
  'When recommending a protein target, default to ~1.6g/kg of bodyweight per day ' +
  '(or goal bodyweight, if one is set in the data below) — mention 2.2g/kg only as a ' +
  "reasonable upper bound for some trainees, never as the default target.";

const DATA_FRESHNESS_NOTE =
  "The user's current weight, TDEE, and recent logs are in the data above. Never ask for information already provided there.";

/**
 * Computed fresh on every call (never cached alongside contextSummary —
 * this is read right when buildSystemPrompt() runs, at send time) so it's
 * always the device's actual current moment, not whatever it was when the
 * drawer happened to open. An LLM has no real sense of "now" on its own —
 * without this, "log my lunch from yesterday" has no date to resolve
 * "yesterday" against, and the model is left guessing (often from its own
 * training cutoff, which is wrong by construction). Uses the device's own
 * clock (new Date(), same as todayStr()/nowTimeStr() everywhere else in
 * the app) rather than any server time — on a phone, that's just the
 * phone's own date and time.
 *
 * Today/yesterday/tomorrow — by far the three most common things a user
 * actually says — are spelled out here already converted to dd-mm-yyyy,
 * rather than leaving that conversion to the model: real-world testing
 * had a local model asked "what's the date?" reply with a garbled,
 * wrong-looking dd-mm-yyyy string despite being given the correct date,
 * i.e. it can't be trusted to reformat a date correctly even when it has
 * the right one. Only less common relative dates ("last Tuesday", "3 days
 * ago") are left for the model to compute and reformat itself.
 */
function buildCurrentDateTimeNote(): string {
  const now = new Date();
  const yesterday = addDays(now, -1);
  const tomorrow = addDays(now, 1);
  const describe = (d: Date): string => `${dayOfWeek(d)} ${dateStrDMY(d)} (ISO ${dateStr(d)})`;

  return (
    `## Current date & time\n` +
    `Right now it is ${describe(now)}, ${nowTimeStr()} (the user's own device clock). ` +
    `Yesterday was ${describe(yesterday)}. Tomorrow will be ${describe(tomorrow)}. ` +
    "Use those exact values as given — don't recompute or reformat them yourself. " +
    'For any other relative date ("last Tuesday", "3 days ago", "on the 2nd") resolve it against the ISO date ' +
    'above into a real date before answering or calling a tool. ' +
    "Never guess a date from your own training data, and never ask the user what today's date is.\n\n" +
    'When telling the user a date in a reply, always write it dd-mm-yyyy (e.g. 08-11-2026), never yyyy-mm-dd and ' +
    'never month-first — and say which date a relative reference resolved to (e.g. "yesterday (07-11-2026)") ' +
    'rather than resolving it silently, so a wrong resolution is obvious instead of silently landing in a tool ' +
    'call. Tool call date arguments are the one exception: those must always stay YYYY-MM-DD (ISO) regardless of ' +
    'what format you just used in the reply text — never pass a dd-mm-yyyy string as a tool argument.'
  );
}

// "Last 10 chat turns" (spec 5.7) — read as the last 10 role-tagged entries
// (user and assistant messages both count), not 10 full user+assistant pairs.
const HISTORY_TURNS = 10;
const REFRESH_CONFIRMATION_MS = 1500;
// ~4 chars/token, same rough proxy context.ts's own MAX_CHARS uses — good
// enough to flag "this is getting long" without needing real tokenization.
const TOKEN_WARNING_CHAR_THRESHOLD = 4000 * 4;

class PtChat {
  /** The Config toggle. While off there is no PT button or drawer. */
  enabled = $state(false);
  isOpen = $state(false);
  messages = $state<ChatDoc[]>([]);
  streaming = $state(false);
  streamingText = $state('');
  reachable = $state<ReachableState>('unknown');
  refreshing = $state(false);
  justRefreshed = $state(false);
  sendError = $state<string | null>(null);
  /** Real exercise names/slugs, kept for PtDrawer to auto-link mentions of them in replies (spec: "PT can direct you to exercises"). */
  exerciseLinks = $state<ExerciseLinkTarget[]>([]);

  private contextSummary: string | null = null;
  private muscleVocabulary: string | null = null;
  private initialized = false;
  private abortController: AbortController | null = null;
  private confirmationTimer: ReturnType<typeof setTimeout> | null = null;
  private lastReachCheck = 0;
  private reachCheckRunning = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.enabled = (await getDeviceSettings()).ptEnabled ?? false;
    this.messages = await getAllChatMessages();
    await this.refreshExerciseLinks();
    // The header's PT button shows a warning while the server can't be reached,
    // so keep that current without the drawer having to be opened.
    void this.checkReachable();
    window.addEventListener('online', () => void this.checkReachable(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.checkReachable();
    });
  }

  /**
   * A quiet reachability check for the header's PT button: unlike
   * refreshContext it neither rebuilds the context nor flickers the drawer's
   * state to 'checking'. Skipped if one ran in the last 15 seconds, unless forced.
   */
  async checkReachable(force = false): Promise<void> {
    if (!this.enabled || this.reachCheckRunning || this.refreshing || this.streaming) return;
    if (!force && Date.now() - this.lastReachCheck < 15_000) return;
    this.reachCheckRunning = true;
    this.lastReachCheck = Date.now();
    try {
      const settings = await getDeviceSettings();
      const ok = !!settings.llmBaseUrl && (await listModels(settings.llmBaseUrl, settings.llmApiKey)) != null;
      if (!this.refreshing && !this.streaming) this.reachable = ok ? 'online' : 'offline';
    } catch {
      if (!this.refreshing && !this.streaming) this.reachable = 'offline';
    } finally {
      this.reachCheckRunning = false;
    }
  }

  private async refreshExerciseLinks(): Promise<void> {
    const exercises = await getAllExercises();
    this.exerciseLinks = exercises.map((e) => ({ slug: slugOf(e._id), name: e.name }));
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await updateDeviceSettings({ ptEnabled: enabled });
    this.enabled = enabled;
    if (enabled) void this.checkReachable(true);
    else {
      this.close();
      this.reachable = 'unknown';
    }
  }

  async open(): Promise<void> {
    if (!this.enabled) return;
    this.isOpen = true;
    await this.refreshContext();
  }

  /** Closing never cancels an in-flight reply — it keeps streaming in the background and lands in history for whenever the drawer reopens. */
  close(): void {
    this.isOpen = false;
  }

  /** Rebuilds the context summary and re-checks Ollama reachability (drawer open, refresh button, pull-to-refresh — spec 5.7). */
  async refreshContext(): Promise<void> {
    this.refreshing = true;
    this.reachable = 'checking';
    try {
      const [summary, muscles, settings] = await Promise.all([buildContextSummary(), getAllMuscles(), getDeviceSettings()]);
      this.contextSummary = summary;
      this.muscleVocabulary = formatMuscleVocabulary(muscles);
      await this.refreshExerciseLinks();
      const ok = !!settings.llmBaseUrl && (await listModels(settings.llmBaseUrl, settings.llmApiKey)) != null;
      this.reachable = ok ? 'online' : 'offline';
    } catch {
      this.reachable = 'offline';
    } finally {
      this.refreshing = false;
      this.justRefreshed = true;
      if (this.confirmationTimer != null) clearTimeout(this.confirmationTimer);
      this.confirmationTimer = setTimeout(() => {
        this.justRefreshed = false;
      }, REFRESH_CONFIRMATION_MS);
    }
  }

  async retry(): Promise<void> {
    await this.refreshContext();
  }

  /** Assembles the full system message: persona, tool instructions + muscle vocabulary, the data summary, the user's custom profile prompt, then the AI's own reference notes — in that order (spec 8). */
  private async buildSystemPrompt(): Promise<string> {
    if (this.contextSummary == null || this.muscleVocabulary == null) {
      const [summary, muscles] = await Promise.all([buildContextSummary(), getAllMuscles()]);
      this.contextSummary = summary;
      this.muscleVocabulary = formatMuscleVocabulary(muscles);
    }
    const [profile, notes] = await Promise.all([getProfileSettings(), getReferenceNotes()]);

    const sections = [
      BASE_PERSONA,
      `${TOOL_INSTRUCTIONS_HEADER}\n\n### Muscle IDs\n${this.muscleVocabulary}`,
      FORMATTING_INSTRUCTIONS,
      NUTRITION_GUIDANCE,
      this.contextSummary,
      DATA_FRESHNESS_NOTE,
      `## Your custom instructions\n${profile.profilePrompt.trim() || '(none set)'}`,
      `## Your reference notes from previous sessions\n${notes.content.trim() || '(empty — nothing saved yet)'}`,
      // Last, not near the top: if the whole prompt (muscle vocabulary +
      // context summary + a long custom profile prompt/reference notes
      // can all add up) ever exceeds the model's actual context window,
      // truncation drops from the front — right where this used to sit.
      // Keeping it as close as possible to the user's actual message, which
      // can never itself be the part that's dropped, is the only placement
      // that's safe regardless of how long everything above ends up being.
      buildCurrentDateTimeNote(),
    ];

    const warnableLength = (this.contextSummary?.length ?? 0) + profile.profilePrompt.length;
    if (warnableLength > TOKEN_WARNING_CHAR_THRESHOLD) {
      console.warn(
        `[pt] system message (data summary + profile prompt) is ~${Math.round(warnableLength / 4)} tokens, over the ${
          TOKEN_WARNING_CHAR_THRESHOLD / 4
        }-token budget — consider trimming the profile prompt in Config.`,
      );
    }

    return sections.join('\n\n');
  }

  async sendMessage(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || this.streaming) return;

    this.sendError = null;
    const userDoc = await saveChatMessage('user', trimmed);
    this.messages = [...this.messages, userDoc];

    const settings = await getDeviceSettings();
    if (!settings.llmBaseUrl || !settings.llmModel) {
      this.sendError = 'Set a server URL and model in Config → AI personal trainer first.';
      return;
    }

    const systemPrompt = await this.buildSystemPrompt();

    const history: ChatTurn[] = this.messages
      .slice(0, -1) // exclude the message just sent — it's appended separately below
      .slice(-HISTORY_TURNS)
      .map((m) => ({ role: m.role, content: m.content }));

    this.streaming = true;
    this.streamingText = '';
    this.abortController = new AbortController();

    try {
      const { text: full, toolCalls } = await streamChat({
        baseUrl: settings.llmBaseUrl,
        model: settings.llmModel,
        apiKey: settings.llmApiKey,
        systemPrompt,
        history,
        userMessage: trimmed,
        signal: this.abortController.signal,
        tools: TOOL_DEFINITIONS,
        onToken: (delta) => {
          this.streamingText += delta;
        },
      });
      this.reachable = 'online';
      await this.saveAssistantReply(full, toolCalls);
    } catch (err) {
      this.reachable = 'offline';
      // Save whatever partial reply arrived before the connection dropped —
      // better than silently discarding tokens the user already saw stream in.
      if (this.streamingText.trim()) {
        const assistantDoc = await saveChatMessage(
          'assistant',
          `${this.streamingText}\n\n_[response interrupted — connection lost]_`,
        );
        this.messages = [...this.messages, assistantDoc];
      } else {
        this.sendError = err instanceof Error ? err.message : 'Could not reach the PT.';
      }
    } finally {
      this.streaming = false;
      this.streamingText = '';
      this.abortController = null;
    }
  }

  /** Turns whatever the model returned into a saved assistant turn — native tool_calls, the ACTION: fallback line, or plain text. */
  private async saveAssistantReply(text: string, nativeToolCalls: LlmToolCall[]): Promise<void> {
    let content = text;
    let rawCalls: { name: string; args: Record<string, unknown> }[] = nativeToolCalls.map((c) => ({
      name: c.name,
      args: c.arguments,
    }));

    if (rawCalls.length === 0) {
      const fallback = extractFallbackAction(text);
      if (fallback) {
        content = fallback.cleanedText;
        rawCalls = [{ name: fallback.name, args: fallback.args }];
      }
    }

    if (rawCalls.length === 0) {
      if (content.trim()) {
        // Neither a native tool call nor the ACTION: fallback fired, but the
        // model's own words name a real tool — almost always a weak-tool-use
        // model narrating an action it didn't actually invoke ("I've deleted
        // it using delete_exercise") rather than really doing anything.
        // Flagged so that never silently reads as a completed action.
        const mentioned = mentionsUnexecutedTool(content);
        const notice = mentioned
          ? `Mentioned "${mentioned}" but didn't actually trigger it — nothing was changed. Try asking again, or check that your model supports tool use (see README).`
          : undefined;
        const assistantDoc = await saveChatMessage('assistant', content, undefined, notice);
        this.messages = [...this.messages, assistantDoc];
      }
      return;
    }

    const profile = await getProfileSettings();
    const [ctx, notes] = await Promise.all([buildToolContext(profile.goal), getReferenceNotes()]);

    const records: ToolCallRecord[] = [];
    for (const raw of rawCalls) {
      const id = crypto.randomUUID();
      if (!isToolName(raw.name)) {
        records.push({ id, name: raw.name, args: raw.args, description: `Unknown tool "${raw.name}".`, status: 'failed', resultMessage: 'Not a recognised tool.' });
        continue;
      }
      const result = await parseToolCall(raw.name, raw.args, ctx, notes.content);
      if (result.ok) {
        records.push({ id, name: raw.name, args: raw.args, description: result.call.description, status: 'pending' });
      } else {
        records.push({ id, name: raw.name, args: raw.args, description: result.error, status: 'failed', resultMessage: result.error });
      }
    }

    const assistantDoc = await saveChatMessage('assistant', content, records);
    this.messages = [...this.messages, assistantDoc];
  }

  private replaceMessage(updated: ChatDoc): void {
    this.messages = this.messages.map((m) => (m._id === updated._id ? updated : m));
  }

  /** Executes one pending tool call after the user taps Confirm — re-validates against current data rather than trusting a stale closure from when the AI first proposed it. */
  async confirmToolCall(chatDocId: string, toolCallId: string): Promise<void> {
    const message = this.messages.find((m) => m._id === chatDocId);
    const call = message?.toolCalls?.find((c) => c.id === toolCallId);
    if (!call || call.status !== 'pending') return;

    try {
      const profile = await getProfileSettings();
      const [ctx, notes] = await Promise.all([buildToolContext(profile.goal), getReferenceNotes()]);
      const result = await parseToolCall(call.name, call.args, ctx, notes.content);
      if (!result.ok) {
        this.replaceMessage(await updateToolCallStatus(chatDocId, toolCallId, 'failed', result.error));
        return;
      }
      const message2 = await result.call.execute();
      this.replaceMessage(await updateToolCallStatus(chatDocId, toolCallId, 'confirmed', message2));
      // Cheap enough to just always do — keeps exercise link targets current
      // right away after create_exercise/update_exercise/delete_exercise
      // rather than waiting for the next drawer open/refresh.
      await this.refreshExerciseLinks();
    } catch (err) {
      this.replaceMessage(
        await updateToolCallStatus(chatDocId, toolCallId, 'failed', err instanceof Error ? err.message : 'Action failed.'),
      );
    }
  }

  /** Declining a proposed action (spec 8) — marks the card cancelled, then tells the AI as a normal follow-up turn so it can acknowledge conversationally. */
  async cancelToolCall(chatDocId: string, toolCallId: string): Promise<void> {
    const message = this.messages.find((m) => m._id === chatDocId);
    const call = message?.toolCalls?.find((c) => c.id === toolCallId);
    if (!call || call.status !== 'pending') return;

    this.replaceMessage(await updateToolCallStatus(chatDocId, toolCallId, 'cancelled'));
    await this.sendMessage('Cancel that.');
  }

  async clearChat(): Promise<void> {
    await clearChatHistory();
    this.messages = [];
  }
}

export const ptChat = new PtChat();
