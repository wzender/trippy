import postgres from "postgres";
import { listenDatabaseUrl } from "@/lib/db/config";
import { CHANNEL, emitLocal, parseNotification } from "./bus";

/**
 * One LISTEN connection per server instance, shared by all the live-update streams that the
 * instance is serving. Opened when the first stream starts and closed a little after the last
 * one ends, so the database can go to sleep when nobody has a trip open.
 */
interface ListenerState {
  client: postgres.Sql | null;
  ready: Promise<void> | null;
  users: number;
  closeTimer: ReturnType<typeof setTimeout> | null;
}

const g = globalThis as unknown as { __trippyListener?: ListenerState };
const st: ListenerState = g.__trippyListener ?? (g.__trippyListener = { client: null, ready: null, users: 0, closeTimer: null });

/** Starts listening if needed. Resolves once notifications will arrive; returns a release function. */
export async function acquireListener(): Promise<() => void> {
  st.users++;
  if (st.closeTimer) { clearTimeout(st.closeTimer); st.closeTimer = null; }
  if (!st.ready) {
    const url = listenDatabaseUrl();
    if (!url) throw new Error("No direct database address for live updates");
    const client = postgres(url, { max: 1, prepare: false, idle_timeout: 0, connect_timeout: 15, onnotice: () => {} });
    st.client = client;
    st.ready = client.listen(CHANNEL, (payload) => {
      const e = parseNotification(payload);
      if (e) emitLocal(e);
    }).then(() => undefined);
    st.ready.catch(() => { st.ready = null; st.client = null; void client.end({ timeout: 1 }).catch(() => undefined); });
  }
  try {
    await st.ready;
  } catch (e) {
    st.users--;
    throw e;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    st.users--;
    if (st.users > 0) return;
    st.closeTimer = setTimeout(() => {
      if (st.users > 0 || !st.client) return;
      const c = st.client;
      st.client = null;
      st.ready = null;
      void c.end({ timeout: 5 }).catch(() => undefined);
    }, 30_000);
  };
}
