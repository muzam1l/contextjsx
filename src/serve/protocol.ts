import type { Icon } from '../define';

export const PROTOCOL = '2025-11-25';
const VERSIONS = [PROTOCOL, '2025-06-18', '2025-03-26', '2024-11-05'];

type Id = string | number;
export type Params = Record<string, unknown>;
export type Message = {
  jsonrpc: '2.0';
  id?: Id;
  method?: string;
  params?: Params;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};
export type McpTool = {
  name: string;
  description?: string;
  inputSchema: Params;
  annotations?: { readOnlyHint?: boolean };
};
/** The signal aborts on `notifications/cancelled` or when the HTTP request does. */
export type Handler = (params: Params, signal: AbortSignal, authInfo?: unknown) => unknown;
/** MCP `Implementation`, the `serverInfo` of `initialize`. */
export type Implementation = {
  name: string;
  title?: string;
  version: string;
  description?: string;
  websiteUrl?: string;
  icons?: Icon[];
};
export type Server = {
  info: Implementation;
  instructions?: string | undefined;
  capabilities: Params;
  handlers: Record<string, Handler>;
};

const failure = (id: Id | undefined, code: number, text: string): Message => ({
  jsonrpc: '2.0',
  ...(id === undefined ? {} : { id }),
  error: { code, message: text },
});

const valid = (msg: unknown): msg is Message => {
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return false;
  const { jsonrpc, method, id } = msg as Record<string, unknown>;
  return (
    jsonrpc === '2.0' &&
    (method === undefined || typeof method === 'string') &&
    (id === undefined || typeof id === 'string' || typeof id === 'number')
  );
};

const idOf = (msg: unknown) => {
  const id = (msg as { id?: unknown } | null)?.id;
  return typeof id === 'string' || typeof id === 'number' ? id : undefined;
};

/** `scope` keeps request ids of different sessions apart. */
export function dispatch(server: Server) {
  const sessions = new Map<string, Map<Id, AbortController>>();
  return async (
    { id, method, params = {} }: Message,
    scope = '',
    authInfo?: unknown,
    cancel?: AbortSignal,
  ): Promise<Message | undefined> => {
    if (method === undefined) return;
    if (id === undefined) {
      if (method === 'notifications/cancelled')
        sessions
          .get(scope)
          ?.get(params.requestId as Id)
          ?.abort();
      return;
    }
    let running = sessions.get(scope);
    if (!running) sessions.set(scope, (running = new Map<Id, AbortController>()));
    const ac = new AbortController();
    cancel?.addEventListener('abort', () => ac.abort(), { once: true });
    running.set(id, ac);
    try {
      if (method === 'initialize') {
        const asked = params.protocolVersion as string;
        const result = {
          protocolVersion: VERSIONS.includes(asked) ? asked : PROTOCOL,
          capabilities: server.capabilities,
          serverInfo: server.info,
          ...(server.instructions ? { instructions: server.instructions } : {}),
        };
        return { jsonrpc: '2.0', id, result };
      }
      const handler =
        method === 'ping'
          ? () => ({})
          : Object.hasOwn(server.handlers, method)
            ? server.handlers[method]
            : undefined;
      if (!handler) return failure(id, -32601, `Method not found: ${method}`);
      return { jsonrpc: '2.0', id, result: await handler(params, ac.signal, authInfo) };
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      return failure(
        id,
        typeof code === 'number' ? code : -32603,
        String((e as Error)?.message ?? e),
      );
    } finally {
      running.delete(id);
      if (!running.size) sessions.delete(scope);
    }
  };
}

/** Streamable HTTP, POST and JSON only; authentication, routing and the Origin check stay with the caller. */
export function httpHandler(server: Server) {
  const handle = dispatch(server);
  const reply = (status: number, body?: Message, session?: string) =>
    new Response(body ? JSON.stringify(body) : null, {
      status,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(session ? { 'mcp-session-id': session } : {}),
        ...(status === 405 ? { allow: 'POST' } : {}),
      },
    });

  return async (request: Request, extra: { authInfo?: unknown } = {}): Promise<Response> => {
    if (request.method !== 'POST') return reply(405);
    const version = request.headers.get('mcp-protocol-version');
    if (version !== null && !VERSIONS.includes(version))
      return reply(400, failure(undefined, -32600, `Unsupported protocol version: ${version}`));

    let msg: unknown;
    try {
      msg = JSON.parse(await request.text());
    } catch {
      return reply(400, failure(undefined, -32700, 'Parse error'));
    }
    if (!valid(msg)) return reply(400, failure(idOf(msg), -32600, 'Invalid request'));

    const initialize = msg.method === 'initialize' && msg.id !== undefined;
    // Without a session id a request gets its own scope, so no other caller can cancel it.
    const session = (!initialize && request.headers.get('mcp-session-id')) || crypto.randomUUID();
    const out = await handle(msg, session, extra.authInfo, request.signal).catch(() =>
      failure(msg.id, -32603, 'Internal error'),
    );
    if (!out) return reply(202);
    return reply(200, out, initialize ? session : undefined);
  };
}

/** Newline-delimited JSON; `done` resolves when stdin ends. */
export function serveStdio(server: Server) {
  const handle = dispatch(server);
  const write = (m: Message) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const done = new Promise<void>(resolve => process.stdin.once('end', resolve));
  let buf = '';
  const onData = (chunk: string) => {
    buf += chunk;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        write(failure(undefined, -32700, 'Parse error'));
        continue;
      }
      if (!valid(msg)) {
        write(failure(idOf(msg), -32600, 'Invalid request'));
        continue;
      }
      const { id } = msg;
      void handle(msg)
        .catch(() => (id === undefined ? undefined : failure(id, -32603, 'Internal error')))
        .then(out => out && write(out));
    }
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', onData);
  return {
    close: async () => {
      process.stdin.off('data', onData);
      process.stdin.pause();
    },
    done,
  };
}
