# Corregir un cierre Programada por error

## Alcance y seguridad

Disponible únicamente para la identidad real activa de **superadministrador**,
sin suplantación. No depende de correos especiales ni cambia roles.

La revisión distingue el avance administrativo con advertencias de una
confirmación comercial real. Ambas pueden corregirse si no existe ejecución
ni obligación financiera. Cuando solo hubo avance administrativo, se restaura
la cola Enviada sin inventar una entrega al cliente. Los datos originales de
envío no cambian.

Se eliminan físicamente el USG seleccionado y sus registros propios de
preparación, comandos de ejecución no física, verificaciones, historial
operativo y cobro manual **pendiente sin evidencia**, así como una confirmación
suprimida que nunca tuvo intentos de envío. Las instantáneas originales de
estos registros quedan en una auditoría inmutable e independiente del servicio.

La asignación nació en la cotización: no es propiedad exclusiva del servicio.
Se retira la asignación vinculada y se liberan **solo sus** reservas de
vehículos y personal; se conservan la asignación, su historial de personal,
vehículos, condiciones comerciales del Mover y evidencia compartida.
No se elimina inventario de flota, cuentas, clientes, empresas ni archivos.
Al no existir el servicio, desaparece de las listas operativas que lo consultan.

Los pagos, reembolsos, ajustes, cargos, vínculos Toku y constancias de
realización bloquean la acción. También bloquean una confirmación pendiente,
en curso o con intentos/evidencia de proveedor, un cobro con evidencia,
solicitudes de vehículos abiertas o recordatorios sin resolver. Estos registros
no deben borrarse para desbloquear la corrección: requieren revisión individual.
Esta función no es un reembolso, una cancelación ni una anulación fiscal.

Un esquema faltante o distinto se informa como configuración incompleta, nunca
como cero dependencias. Cada confirmación revisa nuevamente el actor, la
cotización, el USG y todas las dependencias bajo bloqueo. Cambios concurrentes,
fallas o una revisión vencida abortan la transacción completa.

## Publicar y corregir, sin consultas

**Incidente actual:** consulta primero
[el diagnóstico y la lista de publicación](closed-quote-release.md).
La inspección actual encontró las protecciones de producción listas, pero
cuatro tablas de evidencia ausentes. Se prepararon en desarrollo administrado;
producción sigue pendiente de publicación aprobada y revisión autorizada.
No reinstales protecciones como solución a tablas faltantes. El propietario
no necesita ejecutar consultas ni corregir ningún servicio para validar el
despliegue: abre **Regresar a Enviada**, revisa y pulsa **Cancelar**.

**Primera instalación junto con el borrado de pruebas:** sigue primero
[la preparación combinada](closed-quote-release.md). Las tablas se llevan con
Publicar; las protecciones pendientes se instalan con el paquete revisado en la
consola de producción y se verifican antes de usar los botones. Publicar por sí
solo no resuelve prerrequisitos ausentes. No cambies estados directamente en SQL.

1. Después de integrar esta tarea, vuelve a publicar la aplicación por el
   procedimiento habitual. La instalación revisada prepara únicamente las
   protecciones, con las tablas de auditoría preparadas por el esquema administrado: **no selecciona ni corrige
   oportunidades automáticamente**.
2. Inicia sesión con tu cuenta existente y selecciona **Superadministrador**.
   Sal de cualquier suplantación.
3. Abre la oportunidad correcta en Ventas, en **Cerrada – Programada**.
4. Pulsa **Regresar a Enviada**.
5. Compara el folio de cotización y el folio **USG** con el incidente.
   Revisa cantidades, registros que se eliminarán, reservas que se liberarán
   e historial que permanecerá.
6. Si aparece un bloqueo, no borres evidencia ni cambies roles. Sigue la
   explicación mostrada. Si indica configuración incompleta después de publicar,
   solicita revisar la instalación de esta función; no necesitas ejecutar SQL.
7. Escribe el motivo, copia la frase exacta **ELIMINAR USG-…**, marca la
   confirmación de eliminación permanente y pulsa **Eliminar servicio**.
8. Comprueba que la oportunidad está en **Enviada al cliente**, que ya no existe
   ese USG en Servicios y que la actividad identifica el folio eliminado, actor,
   motivo y fecha. Las ofertas y los datos del cliente deben seguir presentes.
9. Repite separadamente para el segundo incidente, verificando sus propios folios.

Si otra persona modifica la oportunidad o cambia una dependencia durante la
revisión, cierra el diálogo y ábrelo nuevamente. Si pierdes la respuesta,
consulta primero el estado de la oportunidad; una solicitud repetida idéntica
devuelve la corrección original y no elimina una reserva posterior.

Una reserva legítima posterior crea un solo servicio nuevo con otro folio.
El folio anterior queda reservado por la auditoría y nunca se recicla.

## Instalación y evidencia de pruebas

El arranque utiliza `ensureScheduledCorrection` y el archivo revisado
`0096_scheduled_closure_correction.sql`, incluido en el paquete de publicación.
La instalación es atómica, usa un tiempo de espera corto y conserva los cuerpos
de las protecciones ordinarias detrás de una excepción limitada al registro
exacto, actor, auditoría y transacción. No usa el permiso de borrado de cotizaciones
de prueba, no desactiva triggers y no reproduce migraciones antiguas.
Una huella de funciones y definiciones de triggers rechaza cambios posteriores;
no los sobrescribe automáticamente.

Pruebas aisladas: `npm run test:scheduled-correction`. No conectan con
proveedores reales ni utilizan los dos incidentes. La validación en el navegador
usa identidades sintéticas; no afirma haber iniciado sesión con la cuenta real
del propietario ni haber corregido datos publicados.

Validación de esta entrega (2026-11-29): pasaron los 25 casos de la suite
específica, la revisión de tipos y la compilación. También pasaron
`server/services/quoteLifecycle.db.test.ts` y
`server/adminDeletionGuards.integration.test.ts`. Los archivos
`server/services/quoteFinance.db.test.ts` y
`server/services/serviceOperations.db.test.ts` conservaron respectivamente
3 y 20 fallas de preparación/asignación. Se reprodujeron las mismas fallas
retirando temporalmente los cambios de reserva de esta entrega; no se debilitó
la política de servicio para hacer pasar esos casos.
La captura anónima de la aplicación mostró la página pública, no la sesión
del propietario. El diálogo se verificó en un navegador con una identidad
sintética y las rutas reales se verificaron con autorización del servidor.
