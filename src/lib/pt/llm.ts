// Talks directly to any OpenAI-compatible server (Ollama, LM Studio,
// llama.cpp, vLLM, LocalAI) from the browser: no backend proxy. Replies are
// streamed as server-sent events from /v1/chat/completions. No Svelte runes or
// database access here.
//
// The API has no way to ask for a context window size, so the server has to be
// set up with a large enough one (see the README's PT section). Some servers,
// Ollama among them, silently drop the start of a prompt that doesn't fit.
export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** A tool call once its streamed pieces have been put back together and its JSON arguments parsed. */
export interface LlmToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

interface ToolCallDelta {
  index?: number;
  function?: { name?: string; arguments?: string | Record<string, unknown> };
}

interface StreamChunk {
  choices?: { delta?: { content?: string | null; tool_calls?: ToolCallDelta[] } }[];
  error?: { message?: string } | string;
}

/** Accepts a server root (`http://host:11434`) or an API base (`https://host/v1`). */
export function normalizeBaseUrl(baseUrl: string): string {
  const url = baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  try {
    return new URL(url).pathname === '/' ? `${url}/v1` : url;
  } catch {
    return url;
  }
}

function headers(apiKey: string | undefined, json: boolean): Record<string, string> {
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

/** The server's model ids, or null if it can't be reached or refuses. Also the reachability check. */
export async function listModels(baseUrl: string, apiKey?: string): Promise<string[] | null> {
  try {
    const res = await fetch(`${normalizeBaseUrl(baseUrl)}/models`, {
      headers: headers(apiKey, false),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { id?: unknown }[] };
    return (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string');
  } catch {
    return null;
  }
}

export interface StreamChatOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  systemPrompt: string;
  /** Prior user/assistant turns only — the system prompt is added separately, always first. */
  history: ChatTurn[];
  userMessage: string;
  signal: AbortSignal;
  onToken: (delta: string) => void;
  /** OpenAI-style tool definitions — omit for a plain chat turn. */
  tools?: readonly unknown[];
}

export interface StreamChatResult {
  text: string;
  toolCalls: LlmToolCall[];
}

async function post(opts: StreamChatOptions, tools: readonly unknown[] | undefined): Promise<Response> {
  const messages: ChatTurn[] = [
    { role: 'system', content: opts.systemPrompt },
    ...opts.history,
    { role: 'user', content: opts.userMessage },
  ];
  return fetch(`${normalizeBaseUrl(opts.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: headers(opts.apiKey, true),
    body: JSON.stringify({ model: opts.model, messages, stream: true, ...(tools ? { tools } : {}) }),
    signal: opts.signal,
  });
}

function parseArguments(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {}; // the tool's own validation then reports what's missing
  }
}

/** Streams a reply, calling `onToken` for each piece of text. Resolves with the full text and any tool calls. */
export async function streamChat(opts: StreamChatOptions): Promise<StreamChatResult> {
  let res = await post(opts, opts.tools);
  let detail = res.ok ? '' : await res.text().catch(() => '');
  // Models without tool support are refused outright if tools are sent. Ask
  // again without them; the system prompt's ACTION: line covers tool use.
  if (!res.ok && opts.tools && res.status !== 401 && /tool/i.test(detail)) {
    res = await post(opts, undefined);
    detail = res.ok ? '' : await res.text().catch(() => '');
  }
  if (res.status === 401 || res.status === 403) throw new Error('The LLM server rejected the API key.');
  if (!res.ok || !res.body) {
    throw new Error(`The LLM server returned HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  // Name and arguments can arrive over several events, keyed by index.
  const calls = new Map<number, { name: string; args: string }>();

  const finish = (): StreamChatResult => ({
    text: full,
    toolCalls: [...calls.values()].filter((c) => c.name).map((c) => ({ name: c.name, arguments: parseArguments(c.args) })),
  });

  const handle = (line: string): boolean => {
    if (!line.startsWith('data:')) return false; // blank lines, comments, other SSE fields
    const data = line.slice(5).trim();
    if (data === '[DONE]') return true;
    let chunk: StreamChunk;
    try {
      chunk = JSON.parse(data) as StreamChunk;
    } catch {
      return false; // one malformed event shouldn't abort an otherwise-good stream
    }
    if (chunk.error) {
      throw new Error(typeof chunk.error === 'string' ? chunk.error : (chunk.error.message ?? 'The LLM server reported an error.'));
    }
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) {
      full += delta.content;
      opts.onToken(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      // Without an index, a named part starts a new call and the rest extend the last one.
      const index = part.index ?? (part.function?.name ? calls.size : Math.max(calls.size - 1, 0));
      const call = calls.get(index) ?? { name: '', args: '' };
      if (part.function?.name) call.name = part.function.name;
      const args = part.function?.arguments;
      if (typeof args === 'string') call.args += args;
      else if (args) call.args = JSON.stringify(args);
      calls.set(index, call);
    }
    return false;
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? ''; // the last element may be a partial line — hold it for the next read
    for (const line of lines) {
      if (handle(line.trim())) return finish();
    }
  }
  handle(buffer.trim());
  return finish();
}
