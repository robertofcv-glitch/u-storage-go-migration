# Expediente compartido de cotizaciones y servicios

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
