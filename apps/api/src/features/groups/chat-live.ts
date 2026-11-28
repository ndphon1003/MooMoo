import { Client } from 'pg';

const WAIT_MS = 10_000;
const MAX_WAITERS = 64;
type Waiter = { scope: string; finish: (listening: boolean) => void };
type Listener = {
  client: Client;
  ready: Promise<boolean>;
  waiters: Set<Waiter>;
  idle?: ReturnType<typeof setTimeout>;
};

// One session-mode connection per warm API process, shared by its waiting requests.
let listener: Listener | undefined;
let retryAt = 0;

function startListener(connectionString: string): Listener {
  const endpoint = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) &&
    !endpoint.searchParams.has('sslmode')
  ) {
    endpoint.searchParams.set('sslmode', 'verify-full');
  }
  const client = new Client({
    connectionString: endpoint.toString(),
    application_name: 'moomoo-chat',
    connectionTimeoutMillis: 2000,
    query_timeout: 2000,
  });
  const waiters = new Set<Waiter>();
  const disconnect = () => {
    if (listener?.client !== client) return;
    clearTimeout(listener.idle);
    listener = undefined;
    retryAt = Date.now() + 5000;
    for (const waiter of waiters) waiter.finish(false);
    void client.end().catch(() => undefined);
  };
  client.on('error', disconnect);
  client.on('end', disconnect);
  client.on('notification', ({ channel, payload }) => {
    if (channel !== 'moomoo_chat') return;
    for (const waiter of waiters) {
      if (waiter.scope === payload) waiter.finish(true);
    }
  });
  const ready = client
    .connect()
    .then(async () => {
      await client.query('LISTEN moomoo_chat');
      return true;
    })
    .catch(() => {
      disconnect();
      return false;
    });
  return { client, waiters, ready };
}

function watch(scope: string, signal: AbortSignal) {
  const url = process.env.DIRECT_URL;
  if (!url || signal.aborted || Date.now() < retryAt) return undefined;
  let current: Listener;
  try {
    current = listener ??= startListener(url);
  } catch {
    retryAt = Date.now() + 5000;
    return undefined;
  }
  if (current.waiters.size >= MAX_WAITERS) return undefined;
  clearTimeout(current.idle);
  let finish!: Waiter['finish'];
  const change = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  const waiter = { scope, finish };
  current.waiters.add(waiter);
  const abort = () => finish(false);
  const timer = setTimeout(() => finish(true), WAIT_MS);
  signal.addEventListener('abort', abort, { once: true });
  return {
    ready: current.ready,
    change,
    dispose() {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      current.waiters.delete(waiter);
      if (current.waiters.size === 0 && listener === current) {
        current.idle = setTimeout(() => {
          listener = undefined;
          void current.client.end().catch(() => undefined);
        }, 1_000);
        current.idle.unref();
      }
    },
  };
}

export async function loadLiveChat<T extends { messages: unknown[] }>(
  scope: string,
  query: URLSearchParams,
  signal: AbortSignal,
  load: () => Promise<T>,
) {
  const first = await load();
  if (query.get('wait') !== '1' || query.has('before')) return first;
  if (first.messages.length) return { ...first, live: true };

  const subscription = watch(scope, signal);
  if (!subscription) return { ...first, live: false };
  try {
    if (!(await subscription.ready) || signal.aborted) return { ...first, live: false };
    // Listen before re-reading durable history so a commit in the setup gap is observed.
    const caughtUp = await load();
    if (caughtUp.messages.length) return { ...caughtUp, live: true };
    const listening = await subscription.change;
    if (signal.aborted) return { ...caughtUp, live: false };
    return { ...(await load()), live: listening };
  } finally {
    subscription.dispose();
  }
}
