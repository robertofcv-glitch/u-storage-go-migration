import { Component, Suspense, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

export function SectionLoading() {
  const { i18n } = useTranslation();
  return <div role="status" aria-live="polite" className="flex min-h-64 items-center justify-center gap-3">
    <span className="h-6 w-6 animate-spin rounded-full border-2 border-action border-t-transparent" />
    <span>{i18n.language.startsWith("es") ? "Cargando sección…" : "Loading section…"}</span>
  </div>;
}

class SectionBoundary extends Component<{ children: ReactNode; spanish: boolean }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="flex min-h-64 flex-col items-center justify-center gap-4 text-center">
      <h2>{this.props.spanish ? "No pudimos abrir esta sección." : "We couldn't open this section."}</h2>
      <p>{this.props.spanish ? "Puedes abrir otra sección o recargar para volver a intentar." : "You can open another section or reload to try again."}</p>
      <Button onClick={() => window.location.reload()}>{this.props.spanish ? "Recargar" : "Reload"}</Button>
    </div>;
  }
}

export function DashboardSection({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { i18n } = useTranslation();
  return <SectionBoundary key={location} spanish={i18n.language.startsWith("es")}>
    <Suspense fallback={<SectionLoading />}>{children}</Suspense>
  </SectionBoundary>;
}
