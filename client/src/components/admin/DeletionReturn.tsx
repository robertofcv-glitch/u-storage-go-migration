import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { deletionReturnPath } from "@/lib/adminDeletion";

export function useDeletionReturn() {
  const [, navigate] = useLocation();
  const path = deletionReturnPath(new URLSearchParams(window.location.search).get("cleanupReturn"));
  return { path, returnToPreview: () => {
    if (path) navigate(`${path}?deletionPreview=${encodeURIComponent(path.split("/").at(-1)!)}`, { replace: true });
  } };
}

export function DeletionReturn() {
  const { i18n } = useTranslation();
  const { path, returnToPreview } = useDeletionReturn();
  return path ? <Button variant="outline" onClick={returnToPreview}>{i18n.language.startsWith("es")
    ? "Volver al registro y actualizar vista previa" : "Return to record and refresh preview"}</Button> : null;
}
