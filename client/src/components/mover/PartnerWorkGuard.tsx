import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { installNavigationBlocker } from "@/lib/navigationGuard";

/** Company changes intentionally unmount forms, but never without a warning. */
export function PartnerWorkGuard({ children }: { children: ReactNode }) {
  const [edited, setEdited] = useState(false);
  const { i18n } = useTranslation();
  useEffect(() => {
    if (!edited) return;
    const remove = installNavigationBlocker(navigate => {
      if (window.confirm(i18n.language.startsWith("es")
        ? "¿Descartar los cambios del formulario antes de salir?"
        : "Discard form changes before leaving?")) {
        setEdited(false);
        navigate();
      }
    });
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", unload);
    return () => { remove(); window.removeEventListener("beforeunload", unload); };
  }, [edited, i18n.language]);
  return <div onChangeCapture={event => {
    const element = event.target as HTMLElement;
    if (element.matches("input,textarea") || element.closest("[role=dialog],form")) setEdited(true);
  }}>{children}</div>;
}
