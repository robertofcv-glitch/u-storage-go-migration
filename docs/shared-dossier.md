# Larger video copies

Activity explicitly accepts **photos, videos and PDFs/files** in both quotation
and linked service dossiers. Small supported videos still use the unchanged
10 MiB path; photos/documents, legacy JSON and adjacent upload systems retain
their existing limits.

Larger videos are available only when the existing explicitly approved private
binary store, the video mapping schema and local processing tools are ready.
The authorized dossier response reports `videoUpload.enabled` and a safe reason.
No provider is provisioned or activated by this feature. An unavailable check
fails closed and the interface explains that the current limit remains 10 MiB.

The dedicated video job endpoint accepts only MP4 H.264/AAC and WebM
VP8/VP9 with Opus/Vorbis, at most **250 MiB, five minutes, 1080p/60 fps**,
one video and optional audio track, square pixels. MIME and extensions are not
trusted: local container inspection, stream probing and strict decoding apply.
MOV, HEVC, generic MKV, subtitles/data tracks and other phone formats are not
new supported inputs; export an H.264/AAC MP4 copy first.

With explicit consent, the server creates an aspect-ratio-preserving,
non-upscaled MP4 H.264/AAC copy, no larger than 1280×720/30 fps or **50 MiB**.
Display rotation is applied, audio is retained when present, and the result is
fully decoded and checked for duration continuity. No trimming or silent audio
removal is used. An oversized, malformed, timed-out, or non-improving result is
an error, not a successful save. Some inputs cannot meet this policy.
Compression happens **after upload** and does not reduce initial upload traffic.
The original stays on the user's device; the received server copy is temporary.

Upload percentage covers receipt only. Processing has no invented percentage.
“Ready to save” shows original/result sizes and requires a separate save click.
Only that save creates the source row, mapping, provenance and one activity
event. It does not advance service completion. Saved entries are labeled
optimized copies in both dossier views and compact service evidence review.
Source size/hash, stored-result size/hash, profile, consent, receipt time and
server-captured original stage/review context are distinct evidence. Existing
sent PDFs, payment manifests and historical originals are never rewritten.

Jobs are actor-, record-, module- and section-bound. Admission and receipt check
current source/action authority before reading expensive bodies; final saving
checks current authentication, action authority, linkage, review version and
commercial safeguards again. The stable request UUID and deterministic source
identity reconcile lost responses without duplicate files/activity.
Private provider writes/read-back verification precede a short final database
transaction. A pending heavy intent has a bounded lease preventing approved
orphan cleanup while a save is active; provider uncertainty never redirects
bytes to PostgreSQL.

Temporary job state is process-local, not a distributed resumable upload
service. After restart or routing to another application instance, an unfinished
job can require selecting/reuploading the original with an explicit retry.
Already committed files remain in the durable dossier; inspect that before
starting another upload after a lost response. Deterministic object/source keys
still prevent reusing the same request identity for duplicate evidence.
Provider activation must account for instance routing and aggregate deployment
limits; this feature does not claim globally measured autoscale capacity.

# Expediente compartido de cotizaciones y servicios

## Revisión compacta de evidencia de servicio

`ServiceEvidenceReview` en
`client/src/components/quote/ServiceEvidenceReview.tsx` es el contrato para
montar la revisión en Preparación Operaciones. Requiere `serviceId`, `quoteId`,
`accessKey` (identidad/permisos efectivos actuales), `lang` y `onOpenHistory`;
`active` es opcional. El padre debe usar `onOpenHistory` para abrir **Actividad
e historial** del servicio autorizado, no una ficha comercial no autorizada.
Esta entrega no monta el componente ni modifica la ficha del servicio.

La vista es de solo consulta, muestra seis elementos por página y consulta
`GET /api/admin/services/:serviceId/dossier` sin `kind` para incluir tanto cargas
como documentos generados autorizados. Comparte presentación, filtros y fuentes
con `SharedDossier`; no copia bytes, filas ni hechos. La ausencia o fallo del
expediente solo afecta este componente: no es un requisito de preparación ni
debe bloquear guardar notas, aprobar o abrir otras secciones. No se proporciona
ningún callback de aprobación o de avance de etapa.

La autoridad de lectura del servicio permite consultar sus adjuntos de captura
y evidencias operativas vinculadas sin permiso Comercial o de bandeja. Los
PDFs originales de `quote_documents` todavía requieren acceso a cotizaciones;
las revisiones de oferta requieren además su autoridad comercial original.
Las fuentes denegadas se omiten antes de consultar nombres, procedencia o URLs,
y se vuelven a comprobar en cada solicitud de contenido, HEAD y rango. No se
incluyen conversaciones, documentos privados de Movers ni otros clientes.
La respuesta distingue `denied` (sin permiso), `unavailable` (dependencia
ausente) y `failed` (una fuente existente no pudo consultarse); una falla
parcial conserva las fuentes legibles y ofrece reintentar.

## Videos privados con límites

La ruta sin optimización conserva **10 MiB por archivo**, diez archivos y
**50 MiB por cola**, y cien cargas por expediente. La ruta de video grande
descrita arriba es independiente y requiere almacenamiento privado aprobado.
Las cargas pequeñas existentes admiten:

- MP4 con H.264 de 8 bits y audio AAC opcional.
- WebM con VP8/VP9 de 8 bits y audio Opus/Vorbis opcional.
- Un video y como máximo un audio, hasta cinco minutos, 1920 × 1080 píxeles
  totales (también orientación vertical) y 60 fps. Otros codecs, adjuntos
  internos, subtítulos y pistas adicionales se rechazan, sin transcodificar.

El servidor comprueba estructura de contenedor, metadatos y decodificación
completa con `ffprobe`/`ffmpeg` (dependencia de sistema ya declarada). Usa archivos
temporales privados, protocolos locales solamente, dos validaciones simultáneas,
un hilo por decodificador y veinte segundos por proceso; limpia los temporales
en éxito o fallo. No registra nombres ni salida del decodificador. No genera
miniaturas de video ni activa proveedores. Los formatos previos conservan sus
validaciones.

Solo las cargas que tienen contrato de validación de video y evidencia binaria
coincidente se ofrecen inline. Un video histórico sin validación no se vuelve a
escribir ni se anuncia reproducible: conserva descarga autenticada como adjunto.
El reproductor no existe hasta **Cargar reproductor**, usa `preload="none"` y
controles explícitos, sin autoplay; un error ofrece descargar el original.
Cambiar filtros/página/contexto o desactivar la vista retira el reproductor.

Los videos admiten un único rango `bytes` autenticado por solicitud, con
respuestas 206 de hasta 1 MiB, sufijos y rangos abiertos. Rangos inválidos o
múltiples devuelven 416 con tamaño total. La descarga explícita entrega el
archivo guardado completo (10 MiB sin optimización; hasta 50 MiB para una copia
optimizada privada). Antes de recortar el rango se lee y
verifica el original completo: no es streaming directo del proveedor. Esto
conserva los controles de integridad y evita enlaces públicos o credenciales
del proveedor en el navegador. Una lectura privada fallida nunca cambia a otra
fuente de bytes.

## Fuentes y límites

- Adjuntos persistidos de captura: se consultan en su registro original.
- PDFs guardados: se abre el binario guardado, sin regenerarlo al consultar.
- Ofertas finales: se consulta cada revisión que tiene PDF persistido. Preparada,
  enviada y sustituida son estados distintos; la fecha por defecto de `sent_at`
  no prueba ni generación ni envío.
- Evidencias nuevas del servicio: flujo aditivo independiente del inventario y
  de los términos congelados. No crea pagos, comunicaciones ni avances.
- No incluye archivos transitorios de chat, adjuntos generales del buzón ni
  documentos privados corporativos del Mover.

El módulo de origen, sección, etapa comercial almacenada, colocación
administrativa, etapa operativa, autor y fecha proceden del servidor. La
procedencia se conserva al cambiar la etapa. La descripción opcional del origen
material no identifica al autor de la carga.

Las cargas generales se identifican como `Actividad e historial / Fotos y
archivos`; únicamente el punto contextual de inventario identifica `Inventario
y adicionales`. Los documentos registran su punto de generación (vista previa
cuando se guardan). No se reconstruye procedencia histórica con la etapa actual.
El resumen dinámico de Todos los detalles conserva su contrato de consulta:
no se transforma esa descarga de solo lectura en una carga o documento
persistido. Esta entrega reúne los documentos ya persistidos, sin reconstruir
Todos los detalles ni introducir una nueva operación de guardado allí.

## Instalación al iniciar la aplicación

`migrations/0093_shared_dossier.sql` es aditiva e idempotente. El arranque usa
`ensureDossier` con una transacción y límites de bloqueo/ejecución. No necesita
consultas manuales del propietario. Si no puede instalarse, los registros
principales siguen disponibles y el expediente muestra almacenamiento no
disponible; las fuentes anteriores que existen siguen siendo consultables.

La migración no cambia permisos ni activa proveedores. Si ya existe el registro
de limpieza de pruebas, clasifica únicamente estas dos fuentes nuevas:
procedencia retenida y bytes del servicio eliminables por la limpieza ya
autorizada de la cotización. No instala ni activa la limpieza. Si su definición
ha cambiado sin conservar el punto de extensión reconocido, revierte la
instalación para revisión. El archivo original de instalación de limpieza
también contiene las clasificaciones para instalaciones posteriores.

La procedencia es append-only y usa referencias blandas, igual que la historia
retenida: eliminar una cuenta no elimina su autoría registrada. Los bytes nuevos
del servicio siguen la relación de limpieza de la cotización, sin crear una
acción de borrado en la biblioteca.

## Comprobación tras integrar y publicar

No se realizó ningún despliegue ni prueba con proveedores reales durante esta
implementación. Cuando el propietario decida publicar:

1. Abrir una cotización administrativa conocida, después su servicio vinculado.
2. Comprobar el expediente en ambos módulos; las fuentes coinciden según los
   permisos de cada fuente, sin duplicar archivos.
3. Si aparece almacenamiento no disponible, revisar el arranque y volver a
   publicar una vez resuelta la incompatibilidad; no habilitar cargas mediante
   SQL manual ni quitar bloqueos.
4. Verificar una carga de revisión con su versión vigente y una carga operativa.
   Cambiar la etapa después no debe modificar su procedencia.
5. Abrir PDFs históricos y ofertas guardadas. Consultarlos no debe crear otro
   hecho de generación ni evidencia de envío.

## Verificación aislada

### Continuidad RK / USG y comprobación visual

Las dos fichas usan **el mismo** `QuoteActivityWorkspace`, con el mismo orden:
actividad/conversaciones, expediente (Fotos y archivos / Documentos), gestión de
registros manuales y línea de tiempo. Los enlaces al inicio permiten llegar
directamente a las secciones inferiores, también con Tab y Enter. El historial
usa el desplazamiento normal de la página, sin una segunda zona de scroll.

La falta de identidad canónica solo impide abrir conversaciones. No indica que
falten fotos, documentos o hechos. Una fuente denegada, un fallo de consulta y
almacenamiento no disponible se anuncian por separado. La falta de la tabla de
procedencia no oculta los archivos operativos existentes: siguen sujetos a los
mismos permisos y su procedencia queda explícitamente sin registrar. No se
reconstruye. Si falla el historial compartido, o su fuente de servicio, la ficha
USG conserva el historial independiente recibido del servicio actual, no el
snapshot comercial.

**Lo demostrado por las pruebas no es una consulta del registro publicado.**
Se ejercitan datos sintéticos aislados, sin envíos externos. No se verificó
USG-000002 / RK-000058 en una sesión real autorizada ni se publicó la aplicación.

Cuando el propietario integre los cambios y decida volver a publicar:

1. Iniciar sesión con acceso a cotizaciones y servicios. Abrir RK-000058 y su
   USG-000002 si ese par está disponible para esa cuenta. Si no, elegir otro par
   vinculado accesible; no cambiar permisos ni asociar clientes para la prueba.
2. En ambos abrir **Actividad e historial**, con el mismo ancho de ventana.
   Comparar nombres, orden, filtros y controles. Usar el enlace **Fotos,
   archivos y documentos**: comprobar una foto anterior a la creación del
   servicio, su original y los documentos existentes. Comparar autor, fecha,
   etapa, sección y registro de origen; no deben cambiar entre pantallas.
3. Con un caso de prueba autorizado, subir un archivo identificable desde USG.
   Debe aparecer una sola vez en el expediente y en el historial de RK, sin
   volver a subirlo. Su módulo de origen debe seguir siendo Servicio. No usar
   archivos reales adicionales solo para comprobar el par reportado.
4. Registrar una nota manual en ese caso de prueba. Debe aparecer tras guardar
   y al abrir el otro módulo; corregirla conserva la original y su autoría.
   La nota no envía comunicaciones ni cambia etapas.
5. Probar un cliente sin identidad canónica y una cuenta sin permiso de bandeja:
   solo conversaciones debe mostrar la limitación; expediente e historial
   autorizados siguen accesibles. Una cuenta sin acceso a RK solo debe ver el
   historial independiente autorizado del servicio, sin contenido del RK.
6. Repetir a ancho móvil y con zoom de 200 %. Usar Tab/Enter en los enlaces y
   desplazarse hasta el último hecho. Ningún panel debe quedar recortado.
7. Si aparece un error o una fuente no disponible, conservar el mensaje y usar
   **Reintentar**. No interpretar esa respuesta como “sin archivos”, no volver
   a cargarlos ni ejecutar SQL. Escalar el mensaje concreto para investigar.

Regresión enfocada de esta entrega (las siete suites pasaron, además de
`npm run check`; Chromium sintético, no Safari/Firefox ni sesión publicada):

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/dossier.integration.test.ts \
  server/opportunityTimeline.integration.test.ts \
  server/services/opportunityTimeline.test.ts \
  server/sharedServiceAccess.integration.test.ts \
  server/serviceWorkspace.browser.test.ts \
  client/src/components/quote/QuoteActivityWorkspace.browser.test.ts \
  client/src/components/quote/SharedDossier.browser.test.ts
```

Se usa el ejecutor `scripts/run-isolated-tests.mjs`, con bases sintéticas nuevas,
proveedores simulados y salida externa pausada. Las pruebas específicas abarcan
permisos, origen autorizado, continuidad, concurrencia, reintentos, formato,
esquema ausente y acceso al contenido; las pruebas de navegador cubren la
biblioteca integrada. Ejecutar únicamente las regresiones afectadas y
`npm run check`, no todas las suites de la plataforma.

Durante esta entrega, la suite `server/services/finalOffers.db.test.ts` pasó
78 de 83 casos; cinco pruebas de vinculación de Toku fallaron también al ejecutar
la misma suite sobre el código base anterior, con los mismos recursos PDF y sin
estos cambios. No se alteraron controles financieros para eludir esos fallos.
Los casos nuevos del expediente verifican por separado los originales y el PDF
con vínculo de pago mediante datos sintéticos, sin llamar a proveedores.
