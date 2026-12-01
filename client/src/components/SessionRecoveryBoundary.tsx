import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth, useClerk } from "@clerk/react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { SessionRecovery, isPrivateSessionPath, installSessionLogout } from "@/lib/sessionRecovery";
import { CLAUDE_PAGE } from "@shared/claudeConnector";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const marker = "usg_retired_session";
const eventKey = "usg_session_retired";
const rawFetch = window.fetch.bind(window);

function retireContinuations() {
  try {
    for (const key of ["launch_return_to", "auth_back_to", "quote_access_pending"])
      sessionStorage.removeItem(key);
  } catch { /* Restricted storage cannot prevent retirement. */ }
}

function bounded<T>(operation: Promise<T>, ms = 12000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Session operation unavailable")), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export function SessionRecoveryBoundary({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const clerk = useClerk();
  const [path] = useLocation();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const session = auth.isSignedIn ? auth.sessionId ?? null : null;
  const live = useRef({ session, clerk });
  live.current = { session, clerk };
  const previous = useRef<string | null>(null);
  const navigatingHome = useRef(false);
  const [recovery] = useState(() => new SessionRecovery({
    session: () => live.current.session,
    revalidate: async () => {
      // Reload provider metadata, but keep the canonical cookie transport.
      // Revocation can make reload fail too; the fresh server check still
      // distinguishes expiry from an offline provider or account restriction.
      const providerSession = live.current.clerk.session;
      if (providerSession) await bounded<unknown>(providerSession.reload(), 6000).catch(() => undefined);
      return rawFetch(`${basePath}/api/impersonate/current`, {
        credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12000),
      });
    },
    signOut: async id => {
      try { sessionStorage.setItem(marker, id); } catch { /* Memory gate remains active. */ }
      // Target only this session. A delayed sign-out cannot revoke a new login.
      await bounded(live.current.clerk.signOut(() => {}, { sessionId: id }));
    },
    retire: retireContinuations,
    home: () => {
      if (navigatingHome.current) return;
      navigatingHome.current = true;
      retireContinuations();
      try { sessionStorage.removeItem(marker); } catch { /* No dependency on storage. */ }
      window.location.replace(`${basePath}/`);
    },
    broadcast: id => {
      try { localStorage.setItem(eventKey, JSON.stringify({ id, at: Date.now() })); } catch { /* Clerk also synchronizes sign-out. */ }
    },
  }));
  const state = useSyncExternalStore(recovery.subscribe, recovery.snapshot);

  useLayoutEffect(() => {
    const uninstallLogout = installSessionLogout(async () => {
      const id = live.current.session;
      if (id) await recovery.recover(id, true);
    });
    const wrapped = recovery.wrapFetch(rawFetch, window.location.origin);
    window.fetch = wrapped;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== eventKey || !event.newValue) return;
      try {
        const { id } = JSON.parse(event.newValue);
        // Revalidate rather than trusting a delayed event from a different tab.
        if (id === live.current.session) void recovery.recover(id, false, false);
      } catch { /* Ignore unrelated/malformed browser messages. */ }
    };
    const onResume = (event: PageTransitionEvent) => {
      // A BFCache restore must recheck cookies/provider state before private UI.
      if (event.persisted && live.current.session) void recovery.recover(live.current.session);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onResume);
    return () => {
      uninstallLogout();
      if (window.fetch === wrapped) window.fetch = rawFetch;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onResume);
    };
  }, [recovery]);

  useLayoutEffect(() => {
    if (!auth.isLoaded) return;
    if (session !== previous.current) {
      const hadSession = previous.current;
      previous.current = session;
      if (!session && hadSession) {
        // Explicit quote-access account switching owns its continuation.
        if (path.startsWith("/quote-access")) recovery.newSession();
        else recovery.signedOut();
      } else recovery.newSession();
    }
    if (session) {
      try {
        if (sessionStorage.getItem(marker) === session) void recovery.recover(session, true);
        else sessionStorage.removeItem(marker);
      } catch { /* No dependency on storage. */ }
    }
  }, [auth.isLoaded, session, recovery, path]);

  // Hide the old tree synchronously, before a provider-transition effect runs.
  const transition = !!previous.current && !session;
  if (state !== "ready" || (transition && !path.startsWith("/quote-access"))) return (
    <main className="usg-access-page">
      <header className="usg-access-header"><img src={`${basePath}/brand/v1/logos/official-color.svg`} alt="U-Storage Go" /></header>
      <section className="usg-access-card" role={state === "unavailable" ? "alert" : "status"}>
        <h1>{state === "unavailable"
          ? (es ? "No pudimos comprobar o cerrar tu sesión." : "We couldn’t check or sign out your session.")
          : (es ? "Comprobando tu sesión…" : "Checking your session…")}</h1>
        <p>{es ? "El contenido privado está cerrado. Si no hay conexión, vuelve a intentarlo cuando se restablezca. No se reenviará ninguna acción pendiente."
          : "Private content is closed. If you’re offline, retry when connected. No pending action will be resubmitted."}</p>
        {state === "unavailable" && <button className="usg-access-primary mt-6" onClick={() => void recovery.retry()}>{es ? "Reintentar" : "Try again"}</button>}
      </section>
    </main>
  );
  // This exact entry owns a sign-in continuation, not a business-data view.
  // Its route still requires authentication; all other private paths retire.
  if (auth.isLoaded && !session && isPrivateSessionPath(path) && path !== CLAUDE_PAGE) {
    return navigatingHome.current ? null : <SignedOutHome />;
  }
  return <>{children}</>;
}

function SignedOutHome() {
  useLayoutEffect(() => { retireContinuations(); window.location.replace(`${basePath}/`); }, []);
  return null;
}
