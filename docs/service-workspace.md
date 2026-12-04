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
