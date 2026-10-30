import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";

type Content = { subjectEs: string; subjectEn: string; bodyHtmlEs: string; bodyHtmlEn: string; bodyTextEs?: string | null; bodyTextEn?: string | null };
export function CatalogTemplatePreview({ content, language }: { content: Content; language: "es" | "en" }) {
  const [mobile, setMobile] = useState(false);
  const { subjectEs, subjectEn, bodyHtmlEs, bodyHtmlEn, bodyTextEs, bodyTextEn } = content;
  const fields = { subjectEs, subjectEn, bodyHtmlEs, bodyHtmlEn, bodyTextEs, bodyTextEn };
  const preview = useQuery<{ subject: string; body: string; text: string }>({
    queryKey: ["/api/admin/email-templates/preview-content", language, fields],
    queryFn: async () => {
      const response = await fetch("/api/admin/email-templates/preview-content", { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: fields, language }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "No se pudo cargar la vista previa.");
      return result;
    },
    retry: false,
  });
  return <section className="min-w-0 space-y-3">
    <p className="text-sm text-muted-foreground">Datos sintéticos · sin envío. {language === "en" ? "English: idioma futuro, no habilitado para envíos." : "Español: idioma de envío."}</p>
    <div className="flex gap-2"><Button type="button" size="sm" variant={!mobile ? "secondary" : "outline"} onClick={() => setMobile(false)}>Escritorio</Button><Button type="button" size="sm" variant={mobile ? "secondary" : "outline"} onClick={() => setMobile(true)}>Móvil</Button></div>
    {preview.isLoading && <p>Cargando vista previa…</p>}
    {preview.error && <p role="alert" className="text-sm text-destructive">{preview.error.message}</p>}
    {preview.data && <>
      <p className="break-words text-sm font-medium">Asunto: {preview.data.subject}</p>
      <iframe title={`Vista previa ${language}`} sandbox="" referrerPolicy="no-referrer" srcDoc={preview.data.body}
        className={`mx-auto block h-[560px] max-w-full rounded border bg-white ${mobile ? "w-[390px]" : "w-full"}`} />
      <details><summary className="cursor-pointer text-sm">Texto sin formato</summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{preview.data.text}</pre></details>
    </>}
  </section>;
}
