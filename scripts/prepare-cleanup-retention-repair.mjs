// Text generation only. No database module, connection or installation.
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createCleanupRetentionConsolePackage } from "../server/adminDeletion/cleanupRetentionConsolePackage.ts";

const directory = "generated-artifacts/cleanup-retention-repair";
const sql = createCleanupRetentionConsolePackage();
const sha256 = createHash("sha256").update(sql).digest("hex");
await mkdir(directory, { recursive: true });
await writeFile(`${directory}/repair-retention.sql`, sql);
await writeFile(`${directory}/README.txt`, `REPARACION LIMITADA DE CONSERVACION DE ARCHIVOS

Estado: paquete preparado; NO aplicado en produccion.
Destino: base de PRODUCCION de ESTE proyecto, neondb / neondb_owner.
No usar el paquete anterior install-guards.sql.

1. Abrir repair-retention.sql y copiar TODO su contenido.
2. En la consola SQL de PRODUCCION, abrir un editor nuevo y habilitar edicion.
3. Pegar y ejecutar el archivo completo, no una seleccion ni una sola linea.
4. Si aparece un error: detenerse y compartirlo. No quitar comprobaciones.
5. Deshabilitar edicion y avisar al agente para verificacion independiente.
6. Solo despues revisar el dialogo como Superadmin, sin suplantacion, y elegir
   "Eliminar prueba de produccion" solo si la cotizacion realmente es una prueba.
   La instalacion NO autoriza ni ejecuta la eliminacion.

Este paquete cambia una sola huella esperada en la funcion de seguridad.
No borra ni modifica cotizaciones, servicios, pagos, usuarios, roles o historial.
Conserva el inventario de archivos y rechaza cualquier otro cambio inesperado.
Repetirlo solo verifica el mismo estado; no reinstala las protecciones anteriores.
Publicar no aplica esta correccion de funcion: requiere ejecutar este SQL.
La correccion del estado ACTUAL no requiere volver a publicar.

SHA-256: ${sha256}
`);
console.log(`Prepared ${directory}/repair-retention.sql (${Buffer.byteLength(sql)} bytes)`);
console.log(`SHA-256 ${sha256}`);
console.log("No database connections or production changes.");
