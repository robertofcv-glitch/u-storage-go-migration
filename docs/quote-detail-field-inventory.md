# Todos los detalles: inventario verificable de campos

Este inventario describe el código implementado, no el diseño histórico de etapas.
El expediente es una lectura; no autoriza decisiones, nuevos envíos ni asociación
de identidades. Las acciones conservan sus propietarios y permisos existentes.

## Fuentes y destino

| Etapa / sección de origen | Campos guardados o visibles | Destino en el expediente y autoridad |
| --- | --- | --- |
| Nueva / Cliente; En revisión / Cliente | `contactName`, `contactEmail`, `contactPhone` | **Cliente**, contacto principal vigente, con la misma resolución contacto primero y cuenta como respaldo del flujo vigente. No se cambia ninguna fuente. |
| Cuenta administrativa | `userId`, `user.fullName`, `user.email`, `user.phone` | **Cliente**, cuenta vinculada, separada del contacto. Ausencia de cuenta nunca significa ausencia de cliente. La herramienta de reasignación autorizada se conserva separada. |
| Contactos históricos | `offers[].snapshot.quote.contactName/contactEmail/contactPhone` | **Cliente**, por versión, indicando preparada, enviada o histórica. No se reemplazan con el usuario actual. No existe una copia original independiente del contacto de intake; se explica expresamente, sin reconstruirla de la cuenta. |
| Nueva / Ruta y bodega | `fromAddress`, `toAddress`, `homeSize`, `serviceMode`, `storageMoveType` | **Ruta y bodega**, direcciones vigentes y clasificación de servicio guardada. |
| En revisión / Ruta | `finalReview.details.originAccess/destinationAccess/specialRequirements`; ciudades revisadas y zonas horarias | **Ruta y bodega**. `routeCityReview` es la misma lectura del origen; problemas de verificación no se convierten en ciudades confirmadas. |
| Identidades de direcciones | Google Place / sucursal de cada extremo, instantáneas de sucursales de origen y destino | **Ruta y bodega**, identificadores y datos guardados. No se llama a Google ni se sustituye por el catálogo actual. |
| Bodega existente | `storageExistingAreaM2`, `storageExistingHeightM`; medidas de origen en `storageBranchSnapshot.transfer/originEvidence` | **Ruta y bodega**, m² y altura estimada; se distingue origen de transferencia de la unidad de destino. Ausentes: no documentadas, no cero. |
| Renta / bodega | `storageOption`, `storageContractStatus`, `storageRentalIntent`, `storageRentalStart`, `storageSizeLabel/M2`, `storageBranchDistanceKm`, `storageAccepted/At`, `storageAvailabilityStatus/CheckedAt`, `storageReservationStatus` | **Ruta y bodega**. Intención, aceptación, consulta y reserva son hechos distintos. |
| Unidad seleccionada | código, m² útiles, dimensiones, piso, renta mensual MXN, promoción y características de `storageSelectedUnitSnapshot` | **Ruta y bodega**; datos de la instantánea, no precio ni disponibilidad actual del proveedor. |
| Nueva / Inventario; En revisión / Inventario | artículo, cantidad, categoría, habitación, notas, largo/ancho/alto medidos | **Inventario y adicionales**, lista completa, sin editor ni lista colapsada adicional. |
| Mediciones y requisitos | `inventoryLoad` (base, volumen/peso unitario y total por fila); `requiredVehicleVolumeM3/WeightKg`, `requiredCrewCount` | **Inventario y adicionales / Mediciones y capacidad**, presentación compartida `IntakeOperationalDetails`, solo lectura. No se presentan estimaciones por categoría como medidas físicas. |
| Conversación de inventario | conversación local de `InventoryChat`; cambios aplicados al borrador y luego guardados en inventario | **Inventario y adicionales**, explicación explícita: no se persiste transcripción. Los mensajes no se inventan ni se usan para inferir cambios no guardados. |
| Servicios / adicionales | servicios y autores/responsables; selecciones de `ancillarySummarySelections`, incluidos artículos de catálogo, cantidades, descripciones, precio fijo/porcentaje/por revisar y selecciones retenidas; flags históricos de seguro/empaque/desempaque/cajas | **Inventario y adicionales**. `AncillarySelectionSummary` conserva la misma interpretación. La asignación de seguimiento de servicios existente permanece accesible solo para administración. |
| En revisión / Estimación | rango mostrado, moneda, aplicabilidad, rangos original/anterior preservados; valor heredado sin evidencia | **Estimación**, sin atribuir aplicabilidad al valor heredado ni convertirlo en precio final. |
| Cálculo guardado | referencia, fecha, resultado; vehículo recomendado, flota mixta/cantidades, personal, horas, artículos, volumen, peso; restricciones de tamaño; detalle camiones/cargadores/horas | **Estimación**, métricas guardadas, nunca recalculadas con el catálogo de hoy. El historial completo de eventos permanece en Actividad. |
| Asignación comercial | modalidad, Mover, estado e identificador de compromiso, ventana y zona; compromiso original de oferta congelada | **Asignación**, sourcing vigente separado del original de cada oferta. Términos aceptados no significan recursos reservados. |
| Método manual | razones, autores e instantes de recibos `manual_sourcing_commands` de tipo `assignment` | **Asignación**, antecedentes de notas guardadas, no una nueva autorización ni confirmación inferida. |
| Nueva / Disponibilidad | ventanas, fechas preferidas, candidatos, vehículo, capacidad, adecuación/tamaño, antigüedad, consulta, zona y truncamiento | **Asignación / Disponibilidad consultada** conserva `IntakeOperationalDetails` en Nueva. Es una consulta actual, no un resultado histórico persistido ni reserva. |
| Asignación operativa | identificador, Mover, estado, intervalo; vehículos y matrículas; personal, función, vehículo vinculado y estado de reserva documentado | **Asignación**, lectura existente de dispatch. No se deducen personas ni recursos de una cantidad requerida. |
| Selección previa de vehículos | versión, referencias de unidades y Mover, intervalo, motivo, autor y fecha de `quote_vehicle_selections.selection` | **Asignación**, selección guardada; no es reserva ni revalidación actual. Se excluyen fingerprints técnicos. |
| Plantilla de servicio | borrador, última plantilla confirmada, referencias de persona/vehículo, función explícita, versión, confirmación y autor | **Asignación**, solo con el permiso existente `SERVICE_READ`. El perfil habitual del personal no se presenta como su función asignada. Sin permiso se señala la restricción; no se exponen credenciales ni se infieren nombres de IDs. |
| Fechas solicitadas | `moveDate`, `preferredMoveDates`, `blockedMoveDates`, `moveAvailabilityStart/End` | **Precio y fecha**, fechas solicitadas separadas de disponibilidad de Mover y cita acordada. |
| Acuerdo / preparación | total, moneda, `guidedPriceEvidence`, cita con ciudad/zona, horario heredado; preparación posterior a un envío | **Precio y fecha**, acuerdo verificado y oferta enviada separados del borrador guardado. |
| Condiciones | términos, exclusiones, política y revisión histórica; vigencia, excepción/motivo/evidencia, justificación de precio, diferencia de horario, instrucciones de pago | **Precio y fecha** y **Contrato histórico · archivo**, sin copiar texto histórico a un contrato nuevo. Desgloses guardados de preparación se identifican expresamente como históricos, no se calculan nuevos. |
| Vista previa / envío | ID/versión, preparado, aceptado por proveedor, estado de entrega, idioma, destinatario, canal y referencia de proveedor, sustitución y vigencia | **Vista previa y envío**, proyección permitida de estado de oferta. Aceptación del proveedor no acredita entrega/lectura. Abrir WhatsApp no acredita un envío. Tokens, claves de idempotencia, payment bindings y blobs PDF se excluyen. |
| Oferta congelada | contacto, ruta/accesos/bodega, inventario, servicios/adicionales, precio/moneda, términos/exclusiones, desglose realmente guardado, política, cita, decisión del cliente, vigencia efectiva | **Ofertas y pagos · hechos guardados**, cada revisión y alcance congelado por separado, mediante la misma lista de presentación permitida del resumen existente. Las operaciones continúan en Ofertas y pagos. |
| Finanzas | comprobantes: oferta, importe/moneda, estado/excepción, origen, referencia, evidencia, fecha efectiva/verificada, verificador, cargo y evidencia del cargo; cargos suplementarios y sus pagos | **Ofertas y pagos · hechos guardados**, filas y referencias sin sumar monedas ni equiparar recibido con verificado. |
| Ajustes | oferta base, estado, motivo, cambios, moneda, total original/acordado/revisado, diferencia, tipo, pendiente, enviado y creado | **Ofertas y pagos · hechos guardados**, registro de ajustes sin comandos ni documentos privados de preparación. |
| Confirmada / servicio | servicio y número, etapa, asignación, creado/actualizado, inicio/fin/cierre/cancelación y excepciones guardadas | **Confirmación, servicio y desenlace**, sin inferir realización de pago o confirmación comercial. |
| Comunicación de confirmación | estado, servicio, referencia/versión de oferta, importe/moneda, inicio/zona, reserva y problemas registrados al confirmar, fallo seguro | **Confirmación, servicio y desenlace**, evidencia histórica, no estado actual de flota ni nuevo reintento. |
| Cerrada / Cancelada / Perdida | realización: servicio, autor, fecha y evidencia; cancelación: motivo, solicitante, estado, evidencia y reembolso; reembolsos: importe/estado/referencias; pérdida: motivo, explicación y autor existente | **Confirmación, servicio y desenlace**, con pérdida en la proyección comercial. La línea de tiempo conserva el historial completo. Importes sin moneda guardada no reciben moneda inferida. |
| Herramientas únicas | editor contextual, administración de responsable, licitación heredada, notas, CRM, calificaciones, adjuntos | Secciones complementarias existentes; permisos sin cambios. No se duplican cobros, avance ni checklist. PDFs históricos y actividad siguen en Actividad e historial. |
| Origen / autoría | procedencia, creador, seguimiento, adquisición/UTM, notas internas/de cliente, archivos de intake | Secciones complementarias, información permitida por el mismo acceso a la cotización; no se inventa un origen de marketing para captura asistida. |

## Actualización, fallos y permisos

`record-evidence` usa `requireQuoteViewing`, igual que la cotización y el resumen.
Solo proyecta campos permitidos: no reutiliza autorización de gestión para
autorizar comandos ni expone las respuestas completas de pagos/SDK.
Cada fuente indica disponible o no verificable. Una consulta fallida oculta su
respuesta retenida; una lista vacía disponible se muestra como no documentada.
Los guardados existentes invalidan la proyección mediante la caché compartida.
La misma presentación se utiliza en administración y consulta; solo difieren
las herramientas autorizadas. Los editores de etapa se mantienen montados al
cambiar de espacio para no perder borradores.

## Registro verificado

Se conserva `quote-access/claim`: referencia de una solicitud enviada, sesión
verificada y correo verificado coincidente con el recibo original. La
coincidencia en un contacto mutable no concede propiedad. No reemplaza a un
propietario existente ni crea autoridad de empresa. Reclamar el perfil prospecto
no reclama automáticamente sus cotizaciones. Las mudanzas y el servicio asociado
se recuperan por la cotización autorizada mediante las lecturas existentes; no se
duplican ni se reasignan desde este expediente.

Pruebas enfocadas: matriz ES/EN de etapas y anchuras, lectura restringida,
contacto/propagación, proyección real con fallos parciales, registro verificado,
reclamación idempotente y rechazo de terceros. Los fixtures son aislados y no
contactan proveedores.
