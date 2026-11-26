import type { ReactNode } from "react";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import { formatQuantity } from "@shared/numberPresentation";
import { AncillarySelectionSummary } from "./AncillarySelectionSummary";
import { transferOriginMeasurements } from "@shared/storageTransfer";
import { restoredAddressPlaceId } from "@shared/quoteAddressSelection";

export type RecordSource = Record<string, any>;
export function RecordFacts({ source, fields, lang }: {
  source?: RecordSource | null; fields: Array<[string, string, string]>; lang: "es" | "en";
}) {
  const display = (value: unknown): ReactNode => value == null || value === ""
    ? lang === "es" ? "No documentado" : "Not documented"
    : typeof value === "boolean" ? value ? lang === "es" ? "Sí" : "Yes" : lang === "es" ? "No" : "No"
    : Array.isArray(value) ? value.map(display).join(" · ")
    : typeof value === "object" ? lang === "es" ? "Sin representación verificable" : "No verifiable representation"
    : String(value);
  return <dl className="grid gap-3 sm:grid-cols-2">{fields.map(([key, es, en]) =>
    <div key={key} className="min-w-0"><dt className="text-xs text-muted-foreground">{lang === "es" ? es : en}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{display(source?.[key])}</dd></div>)}</dl>;
}

export function RecordCustomer({ quote, lang }: { quote?: RecordSource; lang: "es" | "en" }) {
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  // Same contact-first resolution as the active review, without merging identities.
  const contact = {
    contactName: quote?.contactName?.trim() || quote?.user?.fullName?.trim(),
    contactEmail: quote?.contactEmail?.trim() || quote?.user?.email?.trim(),
    contactPhone: quote?.contactPhone?.trim() || quote?.user?.phone?.trim(),
  };
  return <div className="space-y-4" data-testid="record-customer">
    <h3 className="text-sm font-semibold">{tr("Contacto principal de la mudanza · vigente", "Primary moving contact · current")}</h3>
    <RecordFacts source={contact} lang={lang} fields={[["contactName", "Nombre", "Name"], ["contactEmail", "Correo de contacto", "Contact email"], ["contactPhone", "Teléfono", "Phone"]]} />
    <div className="border-t pt-3">
      <h3 className="mb-3 text-sm font-semibold">{tr("Cuenta vinculada · relación administrativa", "Linked account · administrative relationship")}</h3>
      {quote?.user ? <RecordFacts source={quote.user} lang={lang} fields={[["fullName", "Nombre de cuenta", "Account name"], ["email", "Correo de cuenta", "Account email"], ["phone", "Teléfono de cuenta", "Account phone"]]} />
        : <p className="text-sm">{tr("Sin cuenta vinculada. El contacto principal se conserva.", "No linked account. The primary contact is preserved.")}</p>}
    </div>
  </div>;
}

export function RecordRoute({ quote, lang }: { quote?: RecordSource; lang: "es" | "en" }) {
  const context = getStorageMoveContext(quote || {});
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  const homes: Record<string, [string, string]> = { studio: ["Estudio", "Studio"], "1br": ["1 habitación", "1 bedroom"],
    "2br": ["2 habitaciones", "2 bedrooms"], "3br": ["3 habitaciones", "3 bedrooms"],
    "4br": ["4+ habitaciones", "4+ bedrooms"], house: ["Casa", "House"], office: ["Oficina", "Office"] };
  return <div className="space-y-3">
    <RecordFacts source={{ ...quote, fromAddress: quote?.fromAddress || tr("Origen no proporcionado", "Origin not provided"),
      toAddress: quote?.toAddress || tr("Destino no proporcionado", "Destination not provided"),
      homeSize: homes[quote?.homeSize]?.[lang === "es" ? 0 : 1] || quote?.homeSize,
      service: lang === "es" ? context.labels.serviceEs : context.labels.serviceEn,
      direction: lang === "es" ? context.labels.directionEs : context.labels.directionEn }}
      lang={lang} fields={[["fromAddress", "Origen", "Origin"], ["toAddress", "Destino", "Destination"],
        ["service", "Tipo de mudanza", "Move type"], ["direction", "Dirección del servicio", "Service direction"],
        ["homeSize", "Tamaño de vivienda", "Home size"]]} />
    <RecordFacts source={{ fromPlaceId: restoredAddressPlaceId(quote || {}, "from"), toPlaceId: restoredAddressPlaceId(quote || {}, "to") }} lang={lang} fields={[
      ["fromPlaceId", "Google Place ID de origen", "Pickup Google Place ID"], ["toPlaceId", "Google Place ID de destino", "Destination Google Place ID"],
    ]} />
    {[context.originBranch, context.destinationBranch, context.branch].filter((branch, index, all) =>
      branch && all.findIndex(b => b?.id === branch.id) === index).map((branch, index) =>
      <RecordFacts key={index} source={branch} lang={lang} fields={[["id", "Referencia de sucursal", "Branch reference"], ["brand", "Marca de bodega", "Storage brand"],
        ["name", "Sucursal guardada", "Saved branch"], ["address", "Dirección de sucursal", "Branch address"],
        ["googlePlaceId", "Google Place ID", "Google Place ID"]]} />)}
    <RecordFacts source={quote} lang={lang} fields={[
      ["storageOption", "Modalidad de bodega", "Storage option"], ["storageContractStatus", "Contrato de bodega", "Storage contract"],
      ["storageRentalIntent", "Intención de renta", "Rental intent"], ["storageRentalStart", "Inicio solicitado de renta", "Requested rental start"],
      ["storageExistingAreaM2", "Superficie existente · m²", "Existing area · m²"], ["storageExistingHeightM", "Altura estimada · m", "Estimated height · m"],
      ["storageSizeLabel", "Tamaño sugerido", "Suggested size"], ["storageSizeM2", "Superficie sugerida · m²", "Suggested area · m²"],
      ["storageBranchDistanceKm", "Distancia guardada · km", "Saved distance · km"], ["storageAccepted", "Aceptación de bodega", "Storage acceptance"],
      ["storageAcceptedAt", "Decisión registrada", "Decision recorded"], ["storageAvailabilityStatus", "Resultado de disponibilidad", "Availability outcome"],
      ["storageAvailabilityCheckedAt", "Disponibilidad consultada", "Availability checked"], ["storageReservationStatus", "Estado de reserva de unidad", "Unit reservation status"],
    ]} />
    <RecordFacts source={transferOriginMeasurements(quote?.storageBranchSnapshot)} lang={lang} fields={[
      ["storageOriginAreaM2", "Superficie de bodega de origen · m²", "Origin storage area · m²"],
      ["storageOriginHeightM", "Altura de bodega de origen · m", "Origin storage height · m"],
    ]} />
    {quote?.storageSelectedUnitSnapshot && <RecordFacts source={quote.storageSelectedUnitSnapshot} lang={lang} fields={[
      ["code", "Unidad seleccionada", "Selected unit"], ["usableSizeM2", "Superficie de unidad · m²", "Unit area · m²"],
      ["dimensions", "Dimensiones", "Dimensions"], ["floor", "Piso", "Floor"], ["priceMxn", "Renta mensual guardada · MXN", "Saved monthly rent · MXN"],
      ["promotion", "Promoción guardada", "Saved promotion"], ["characteristics", "Características", "Characteristics"],
    ]} />}
  </div>;
}

export function RecordInventory({ quote, lang, showServices = true }: { quote?: RecordSource; lang: "es" | "en"; showServices?: boolean }) {
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  return <div className="space-y-4">
    {quote?.inventoryItems?.length ? quote.inventoryItems.map((item: RecordSource, index: number) =>
      <div key={item.id || index} className="space-y-2 border-b pb-3">
        <p className="font-semibold">{item.itemName || item.name} · {formatQuantity(item.quantity, lang)}</p>
        <RecordFacts source={item} lang={lang} fields={[["room", "Habitación", "Room"], ["category", "Categoría", "Category"],
          ["notes", "Notas del artículo", "Item notes"], ["measuredLengthM", "Largo medido · m", "Measured length · m"],
          ["measuredWidthM", "Ancho medido · m", "Measured width · m"], ["measuredHeightM", "Alto medido · m", "Measured height · m"]]} />
      </div>) : <p>{tr("Sin artículos guardados", "No saved items")}</p>}
    <AncillarySelectionSummary quote={quote || {}} isSpanish={lang === "es"} includeUnavailable />
    {showServices && <div className="space-y-2"><h3 className="text-sm font-semibold">{tr("Servicios guardados", "Saved services")}</h3>
      {quote?.quoteServices?.length ? quote.quoteServices.map((row: RecordSource, index: number) => <div key={row.id || index}>
        <p className="text-sm">{lang === "es" ? row.service?.nameEs || row.service?.name : row.service?.nameEn || row.service?.name}</p>
        <RecordFacts source={{ creator: row.creator?.fullName || row.creator?.email, owner: row.followUpOwner?.fullName || row.followUpOwner?.email }} lang={lang}
          fields={[["creator", "Creador", "Creator"], ["owner", "Seguimiento", "Follow-up"]]} />
      </div>) : <p className="text-sm">{tr("No documentado", "Not documented")}</p>}</div>}
    <RecordFacts source={quote} lang={lang} fields={[["needsInsurance", "Seguro solicitado", "Insurance requested"],
      ["needsPacking", "Empaque solicitado", "Packing requested"], ["needsUnpacking", "Desempaque solicitado", "Unpacking requested"],
      ["needsBox", "Cajas solicitadas", "Boxes requested"]]} />
    <p className="text-xs text-muted-foreground">{tr("La conversación de inventario no se guarda como transcripción; sus cambios guardados se reflejan en la lista. El comentario de llamada está en Notas complementarias.", "Inventory conversation is not stored as a transcript; saved changes appear in the list. The saved call comment is in Supplementary notes.")}</p>
  </div>;
}
