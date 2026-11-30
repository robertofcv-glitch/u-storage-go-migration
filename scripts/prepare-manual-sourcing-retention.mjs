// Text generation only: no database access or installation.
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createManualSourcingRetentionPackage } from "../server/adminDeletion/manualSourcingRetentionPackage.ts";

const directory = "generated-artifacts/manual-sourcing-retention";
const sql = createManualSourcingRetentionPackage();
const digest = createHash("sha256").update(sql).digest("hex");
await mkdir(directory, { recursive: true });
await writeFile(`${directory}/retain-manual-history.sql`, sql);
await writeFile(`${directory}/README.txt`, `CONSERVAR COMPROBANTES DE ASIGNACION MANUAL

Preparado, NO aplicado en produccion. No requiere publicar otra vez.
No repetir install-guards.sql ni repair-retention.sql.
1. Copiar TODO retain-manual-history.sql.
2. Abrir un editor NUEVO en la consola SQL de PRODUCCION de este proyecto.
3. Habilitar edicion, pegar y ejecutar TODO el archivo.
4. Ante cualquier error: detenerse y compartirlo; no quitar comprobaciones.
5. Deshabilitar edicion y avisar para verificar mediante lecturas independientes.

Este paquete solo reconoce manual_sourcing_commands.quote_id como historial
conservado y actualiza su huella esperada, en una sola operacion atomica.
No elimina ni modifica cotizaciones, comprobantes, pagos, roles o servicios.
No cambia triggers ni autoriza una eliminacion particular.
Se mantienen los bloqueos por dinero real, servicio realizado y relaciones
desconocidas. Solo Superadmin puede confirmar pruebas elegibles desde la app.
Publicar no instala estas funciones; el operador debe aplicar este archivo.

SHA-256: ${digest}
`);
console.log(`${directory}/retain-manual-history.sql: ${Buffer.byteLength(sql)} bytes; SHA-256 ${digest}`);
