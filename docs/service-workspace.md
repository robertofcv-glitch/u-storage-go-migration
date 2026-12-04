# Encuestas within Atención al cliente

Questionnaire publishing, immutable versions, inactive questions/options and
automatic trigger settings live exclusively at **Atención al cliente → Encuestas**.
Its authority is ratings management, not workspace visibility or technical
communication settings. En servicio and completed service details provide
independent survey actions/results and explicit sourced historical capture.
See [service surveys](service-surveys.md) for the browser-only release checklist.

# Servicios: navegación y expediente compartidos

La referencia visual actual es Comercial. Consulta
[la lista de paridad, capturas y revisión sin SQL](services-commercial-design.md)
para el recorrido de Servicios. La navegación y autoridad descritas aquí se
conservan; Lista y Kanban ahora aprovechan la altura disponible del mismo shell.

## Destinos

Operaciones y Atención al cliente comparten las mismas páginas con su contexto
explícito `workspace=admin-operations` o `workspace=admin-customer-care`:

- `/admin/dashboard/service-overview`: cantidades del conjunto accesible,
  preparación, asignación y alertas ya devueltas por el servidor. Cada cantidad
  abre el listado con el filtro correspondiente; desconocido no se descarta.
- `/admin/dashboard/services`: Lista y Kanban sobre el mismo conjunto autorizado.
  La URL conserva búsqueda, etapa, presentación y filtros de pendientes. Las
  fechas usan el conjunto filtrado por el servidor, no el reloj del navegador.
- `/admin/dashboard/service-stages`: referencia y personalización cosmética local.
  No cambia reglas, etapas guardadas, autoridad ni configuración global.

Los menús guardados se reconcilian con los tres destinos en ambos contextos;
la tabla histórica de navegación sigue almacenando una sola identidad por ruta.

## Detalle

`/admin/dashboard/services/:serviceId` abre Espacio de etapa. `space=details`,
`space=activity` y `space=finance` permiten enlazar/restaurar los otros espacios.
El regreso acepta únicamente la ruta local del listado y parámetros conocidos.

- **Espacio de etapa:** asignación, preparación, reportes del Mover, checklist y
  los comandos ya implementados. Las acciones heredadas que el servidor bloquea
  no se presentan como opciones disponibles.
- **Todos los detalles:** contacto actual, hechos operativos, copia congelada,
  inventario, ancillarios acordados, anexos y ajustes históricos. No es otro flujo.
- **Actividad e historial:** eventos propios del servicio, identificados por su
  fuente, y el espacio de actividad de la cotización cuando su contrato de acceso
  lo permite. La bandeja conserva su permiso independiente y necesita un cliente
  canónico. Un registro manual no envía comunicaciones.
- **Ofertas y pagos:** el mismo panel financiero de la cotización de origen.
  Cobros independientes admiten conceptos explícitos, incluidos ancillarios,
  importes revisados e instrucciones existentes. Una modificación contractual
  sigue requiriendo la propuesta versionada existente. No hay catálogo adicional
  ni reescritura de la oferta congelada.

Los adaptadores de Servicios y Comercial conservan sus propios datos y acciones;
solo comparten presentación de encabezado, navegación, selector, tabla y columnas
del tablero. Kanban es de lectura: arrastrar no cambia etapas.

## Autoridad y sincronización

### Un solo destino satisfactorio

**Servicio realizado** es el único destino final satisfactorio del tablero,
listado, filtros, resumen, configuración y expediente. Los registros guardados
como `closed`, `finished`, `completed` o `post_service` se agrupan ahí una sola
vez, sin modificar su etapa guardada, notas, evidencia de CX ni historial.
El expediente conserva la etapa original como referencia. Los filtros antiguos
se normalizan al grupo completo; las preferencias cosméticas no pueden restaurar
la columna Cerrado ni renombrar Servicio realizado.

Esta agrupación es solo lectura: no acredita ejecución ni cierra oportunidades
históricas RK. Solo el comando protegido de ejecución física conserva la
transacción que registra una realización inmutable y lleva la RK confirmada a
**Cerrada – Realizada**, con el mismo actor y evidencia, una sola vez.
Pendientes, incidentes y feedback siguen visibles sin otro cierre obligatorio,
sin habilitar el comando administrativo `close` ni enviar comunicaciones.

### Comprobación después de republicar

Después de fusionar y republicar por decisión del propietario:
1. En Operaciones → Servicios, abrir Kanban y comprobar una sola columna
   Servicio realizado, sin Cerrado; comparar su cantidad con el filtro del listado.
2. Abrir un realizado y un cerrado histórico: ambos están en ese grupo; en
   Todos los detalles se conserva la etapa original y en Actividad el historial.
3. Refrescar una dirección antigua con `stage=closed`: debe mostrar todo el
   grupo Servicio realizado y conservar búsqueda, vista y contexto.
4. Repetir en Atención al cliente; comprobar pendientes/feedback y que no exista
   una acción obligatoria adicional para cerrar ni una acción para reabrir.
5. Cuando se realice un servicio real elegible, usar Registrar servicio realizado
   una sola vez con evidencia y consultar su RK: debe quedar Cerrada – Realizada.
   Abrir un histórico por sí solo nunca debe cambiar la RK.

Las capturas de `docs/images/service-completion-*.jpg` y las pruebas automatizadas
usan registros y sesiones sintéticos aislados. No equivalen a aceptación en
producción ni a comprobar una sesión real del proveedor. No se publicó producción.

Verificación de la simplificación: pasaron `npm run check` y los archivos
`shared/serviceLifecycle.test.ts`, `shared/workflowStages.test.ts`,
`client/src/lib/serviceWorkspaceNavigation.test.ts`,
`server/serviceCompletionGrouping.browser.test.ts`,
`server/services/serviceExecution.db.test.ts`,
`server/serviceWorkspace.browser.test.ts`, `server/serviceListStates.browser.test.ts`,
`server/serviceBoardScroll.browser.test.ts`, `server/servicePreparation.browser.test.ts`
y `server/serviceJourneyDesign.browser.test.ts`, con el ejecutor aislado en lotes
acotados y bloqueo de navegador. La regresión de ejecución conserva el caso
concurrente/idempotente de una realización y un cierre comercial.

La vista previa arrancó y la entrada sin sesión conservó su redirección pública.
El arranque también notificó guardas de roles/pérdidas y corrección histórica
pendientes en este entorno; estas pruebas aisladas no validan ni reparan esa
configuración. La captura interna procede de la sesión sintética, no de esa
entrada pública ni de una cuenta real.

No se conceden permisos nuevos. La lectura de servicios no concede gestión de
cotizaciones, ejecución, preparación de otro equipo, bandeja ni autoridad para
verificar pagos o aprobar devoluciones. Las rutas del servidor conservan sus
guardas, versiones y claves de reintento. Los formularios y consultas de Servicios
se retiran al cambiar identidad/contexto. Las mutaciones financieras invalidan
las proyecciones de Comercial y Servicios, sin adoptar automáticamente cambios
de fecha, recursos, alcance o preparación.

Esto organiza las etapas **vigentes** de `shared/serviceLifecycle.ts`; no aprueba
el ciclo alternativo de cinco etapas ni los avisos temporizados de la propuesta
operativa. Los históricos se proyectan con la resolución canónica y se conserva
el valor original cuando no se puede clasificar.

## Validación acotada

`npm run check` y `npm run test:service-workspace`, complementados por los tests
afectados de navegación, Comercial, finanzas y ancillarios. Los tests usan datos
sintéticos, transporte aislado y el bloqueo de navegador existente. No se hacen
cargos, envíos reales, publicación ni consultas SQL solicitadas al propietario.

### Resultado de la comprobación

Pasaron typecheck/auditoría de selectores, navegación y acceso compartidos,
compatibilidad del listado, errores/reintento, los recorridos nuevos de Servicios
(ambos contextos, filtros/regreso, cuatro espacios, teclado, móvil y zoom),
preparación dual, entrega de venta a operación, actividad, finanzas, cobros
adicionales y ajustes/ancillarios. La matriz del expediente comercial pasó en
español/inglés y escritorio/móvil con `QUOTE_DETAILS_MATRIX_ONLY=true`.

Antes de sincronizar con la versión principal se detectaron dos aserciones
fallidas de las baterías ampliadas del **listado comercial**:

- `server/quoteDynamicList.browser.test.ts`: columnas centrales cubiertas por las
  columnas fijas en pantallas estrechas.
- `server/quoteSalesWorkspace.browser.test.ts`: el botón de pérdida se sale de
  tarjetas a 320 px en español.

Ambas se reprodujeron entonces sustituyendo la tabla y el tablero por sus
renderizadores originales de `HEAD`, sin modificar la aplicación ni desactivar
las aserciones. Después de incorporar las mejoras recientes de Comercial se
volvieron a ejecutar `server/serviceWorkspace.browser.test.ts` y
`server/quoteSalesWorkspace.browser.test.ts`: **ambas pasaron**. Se conservaron las
nuevas agrupaciones comerciales de cierres satisfactorios y pérdidas dentro de
las columnas compartidas. El desbordamiento del botón de pérdida ya no se
reproduce en la versión combinada.

La incidencia previa de columnas fijas de `quoteDynamicList` queda documentada;
no se modificó ese comportamiento ajeno a la extracción de presentación.
El modo diagnóstico es `QUOTE_PRESENTATION_BASELINE=true`; el ejecutor aislado
acepta únicamente ese valor booleano y sigue aislando datos y transporte. Las
pruebas predeterminadas conservan todas sus aserciones.

La vista previa se inició y su entrada protegida se comprobó sin sesión; redirige
a la página pública. La interfaz interna se verificó con sesiones sintéticas,
no con una cuenta real del propietario.
