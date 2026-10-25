/** A session-scoped transport boundary. Never retries the original read/write. */
export type RecoveryState = "ready" | "checking" | "signing-out" | "unavailable";
let logoutHandler: (() => Promise<void>) | null = null;
export function installSessionLogout(handler: () => Promise<void>) {
  logoutHandler = handler;
  return () => { if (logoutHandler === handler) logoutHandler = null; };
}
export function sessionLogout() { return logoutHandler?.(); }
type Options = {
  session: () => string | null;
  revalidate: () => Promise<Response>;
  signOut: (session: string) => Promise<void>;
  retire: () => void;
  home: () => void;
  broadcast: (session: string) => void;
};

export async function authenticationRequired(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  const payload = await response.clone().json().catch(() => ({}));
  // These are local-account restrictions, not evidence that Clerk expired.
  return !["ACCOUNT_UNAVAILABLE", "ACCOUNT_RESTRICTED", "IDENTITY_CONFLICT"].includes(payload.code);
}

export class SessionRecovery {
  state: RecoveryState = "ready";
  private listeners = new Set<() => void>();
  private flight: Promise<void> | null = null;
  private revision = 0;
  private retiredSession: string | null = null;
  private action: "check" | "logout" = "check";
  private healthyCheckUntil = 0;
  constructor(private options: Options) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;
  private set(state: RecoveryState) {
    this.state = state;
    this.listeners.forEach(listener => listener());
  }
  newSession() {
    this.revision++;
    this.flight = null;
    this.retiredSession = null;
    this.healthyCheckUntil = 0;
    this.set("ready");
  }
  private current(session: string | null, revision: number) {
    return this.options.session() === session && revision === this.revision;
  }
  private retire(session: string | null) {
    this.retiredSession = session;
    this.options.retire();
  }
  signedOut() {
    this.revision++;
    this.flight = null;
    this.retire(null);
    this.set("ready");
    this.options.home();
  }
  recover(session: string, logout = false, broadcast = true): Promise<void> {
    if (this.options.session() !== session) return Promise.resolve();
    if (this.flight) return this.flight;
    if (this.retiredSession === session && this.state === "signing-out") return Promise.resolve();
    // Retire work from the old tree even if revalidation later proves the
    // provider healthy and a new private tree mounts for the same session.
    const revision = ++this.revision;
    this.action = logout ? "logout" : "check";
    this.set(logout ? "signing-out" : "checking");
    this.retire(session);
    this.flight = (async () => {
      try {
        if (!logout) {
          const response = await this.options.revalidate();
          if (!this.current(session, revision)) return;
          const required = await authenticationRequired(response);
          if (!this.current(session, revision)) return;
          if (!required) {
            if (response.status >= 500) throw new Error("Session check unavailable");
            // A fresh success or authorization/verification denial is not expiry.
            this.retiredSession = null;
            // A consistently unauthorized data endpoint with a healthy
            // identity must show its own error, not cause a remount loop.
            this.healthyCheckUntil = Date.now() + 5000;
            this.set("ready");
            return;
          }
        }
        if (!this.current(session, revision)) return;
        this.action = "logout";
        this.set("signing-out");
        if (broadcast) this.options.broadcast(session);
        await this.options.signOut(session);
        if (!this.current(session, revision)) return;
        // Supported provider sign-out resolved. A full replacement destroys
        // pending callbacks, forms and all nested/private query clients.
        this.options.home();
      } catch {
        if (this.current(session, revision)) this.set("unavailable");
      } finally {
        if (revision === this.revision) this.flight = null;
      }
    })();
    return this.flight;
  }
  retry = () => {
    const session = this.options.session();
    if (session) return this.recover(session, this.action === "logout");
    this.signedOut();
    return Promise.resolve();
  };
  /** Observe raw fetches too, including custom polling and mutation functions. */
  wrapFetch(raw: typeof fetch, origin: string): typeof fetch {
    return async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), origin);
      const privateApi = url.origin === origin && /\/api(?:\/|$)/.test(url.pathname);
      const session = this.options.session();
      const revision = this.revision;
      if (privateApi && session && this.retiredSession === session) {
        throw new DOMException("Session recovery in progress", "AbortError");
      }
      const response = await raw(input, init);
      if (!privateApi || !session) return response;
      if (!this.current(session, revision) || this.retiredSession === session) {
        throw new DOMException("Retired session response", "AbortError");
      }
      if (await authenticationRequired(response) && Date.now() >= this.healthyCheckUntil) {
        void this.recover(session);
        throw new DOMException("Session requires revalidation", "AbortError");
      }
      const ensureCurrent = () => {
        if (!this.current(session, revision) || this.retiredSession === session)
          throw new DOMException("Retired session response", "AbortError");
      };
      ensureCurrent();
      // Headers may resolve before a body. Guard body readers as well so a
      // late mutation success cannot navigate or open details in a new tree.
      for (const method of ["json", "text", "blob", "arrayBuffer", "formData"] as const) {
        const read = response[method].bind(response);
        Object.defineProperty(response, method, { value: async () => {
          ensureCurrent();
          const result = await read();
          ensureCurrent();
          return result;
        } });
      }
      return response;
    };
  }
}

export const isPrivateSessionPath = (path: string) =>
  /^\/(?:dashboard|mover\/dashboard|admin(?:\/dashboard)?|account)(?:\/|$)/.test(path)
  && path !== "/admin-invitation";
