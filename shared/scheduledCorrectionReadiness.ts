/** Public classifications only: never include database errors or record values. */
export const correctionSetupMessages = {
  managed_schema_missing: "Faltan las estructuras de auditoría de esta versión. Requiere preparar el esquema administrado y publicar la versión revisada; no reinstales protecciones todavía.",
  predecessor_missing: "Faltan protecciones previas. Se requiere revisar y aprobar la instalación del paquete combinado para este entorno; publicar sin esa revisión no lo resuelve.",
  installation_missing: "El esquema está disponible, pero falta instalar las protecciones. Se requiere aprobar el paquete combinado y el entorno exactos; no es un bloqueo financiero.",
  partial_installation: "La instalación de protecciones está incompleta. Requiere revisión técnica; no se sobrescribirá automáticamente.",
  fingerprint_changed: "Las protecciones instaladas cambiaron. Requieren revisión técnica antes de corregir; volver a publicar no autoriza sobrescribirlas.",
  binding_disabled: "Una protección instalada está deshabilitada. Requiere revisión técnica; no se habilitará automáticamente.",
  dependency_schema_missing: "Faltan estructuras para verificar evidencia financiera u operativa. Requiere preparar el esquema administrado y publicar la versión revisada. No significa que no existan pagos o ejecución.",
  signing_unavailable: "No se pudo preparar la revisión segura. Se requiere revisar la configuración de firma del servidor.",
  inspection_failed: "No se pudo verificar la instalación. Reintenta la revisión; si persiste, solicita revisar el diagnóstico del servidor.",
} as const;
export type CorrectionSetupCode = keyof typeof correctionSetupMessages;
