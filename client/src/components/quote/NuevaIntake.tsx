import { Activity, MapPin, Package2, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { formatQuantity } from "@shared/numberPresentation";
import { ancillarySummarySelections } from "@shared/ancillaryServices";
import { primaryAcquisition } from "@shared/quoteAttribution";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import { storageTransfer } from "@shared/storageTransfer";
import { TruckSizeNotice } from "./TruckSizeNotice";

type Lang = "es" | "en";
type Props = { quoteId: string; quote?: any; lang: Lang };
const copy = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const present = (value: unknown) => value !== null && value !== undefined && value !== "" ? String(value) : null;
const positiveInteger = (value: unknown): number | null =>
  Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;

function Group({ title, icon: Icon, children, className = "" }: {
  title: string; icon: typeof UserRound; children: ReactNode; className?: string;
}) {
  return <section className={`min-w-0 rounded-xl border border-[#ded4df] bg-[#fffdfa] p-4 sm:p-5 ${className}`}>
    <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#34233d]">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#f4edf5] text-[#562d66]"><Icon className="h-4 w-4" /></span>
      {title}
    </h2>
    {children}
  </section>;
}

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="min-w-0 rounded-lg bg-[#f8f4f7] px-3 py-2.5">
    <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#796d7d]">{label}</dt>
    <dd className="mt-1 break-words text-sm font-semibold text-[#34233d]">{value}</dd>
    {note && <p className="mt-0.5 text-[11px] leading-snug text-[#796d7d]">{note}</p>}
  </div>;
}

export function NuevaIntake({ quote, lang }: Props) {
  const missing = copy(lang, "No registrado", "Not recorded");
  const qtyText = (value: number | null | undefined) => value == null
    ? copy(lang, "Pendiente", "Pending")
    : formatQuantity(value, lang);
  const inventory: Array<{ itemName?: string; quantity?: number | null; category?: string | null }> =
    Array.isArray(quote?.inventoryItems) ? quote.inventoryItems : [];
  const load = quote?.inventoryLoad;
  const estimate = quote?.customerEstimate;
  const creator = quote?.creator || quote?.createdBy || quote?.creatorUser;
  const linkedCustomer = quote?.quoteOrigin === "assisted" && quote?.user?.id &&
    [quote?.createdByAdminId, creator?.id].includes(quote.user.id) ? null : quote?.user;
  const customerName = present(quote?.contactName) || present(linkedCustomer?.fullName);
  const email = present(quote?.contactEmail) || present(linkedCustomer?.email);
  const phone = present(quote?.contactPhone) || present(linkedCustomer?.phone);

  const unitsFromItems = inventory.reduce((total, item) => total + (positiveInteger(item.quantity) || 0), 0);
  const totalUnits = Number.isFinite(load?.totalUnits) ? load.totalUnits : unitsFromItems;
  const categoryCounts = new Map<string, number>();
  for (const item of inventory) {
    const category = present(item.category) || copy(lang, "Sin categoría", "Uncategorized");
    categoryCounts.set(category, (categoryCounts.get(category) || 0) + (positiveInteger(item.quantity) || 0));
  }
  const volume = load?.volumeM3;
  const weight = load?.weightKg;
  const volumeNote = load?.volumeComplete
    ? copy(lang, "Cobertura completa · estimado por categoría", "Complete coverage · category estimate")
    : volume != null ? copy(lang, "Cobertura parcial · estimado incompleto", "Partial coverage · incomplete estimate")
      : copy(lang, "Medición pendiente", "Measurement pending");
  const weightNote = load?.weightComplete
    ? copy(lang, "Cobertura completa · estimado por categoría", "Complete coverage · category estimate")
    : weight != null ? copy(lang, "Cobertura parcial · estimado incompleto", "Partial coverage · incomplete estimate")
      : copy(lang, "Medición pendiente", "Measurement pending");

  const storage = quote ? getStorageMoveContext(quote) : null;
  const storageRelated = !!storage && (
    storage.serviceMode === "branch_connected" || !!storage.direction ||
    ["existing", "needs_unit", "need", "rental"].includes(String(quote?.storageContractStatus || quote?.storageRentalIntent || "").toLowerCase())
  );
  const selectedUnit = quote?.storageSelectedUnitSnapshot;
  const reportedArea = present(quote?.storageExistingAreaM2);
  const transfer = storageTransfer(quote?.storageBranchSnapshot);
  const selectedSize = selectedUnit && Number.isFinite(Number(selectedUnit.usableSizeM2)) && Number(selectedUnit.usableSizeM2) > 0
    ? `${qtyText(Number(selectedUnit.usableSizeM2))} m²${present(selectedUnit.dimensions) ? ` · ${selectedUnit.dimensions}` : ""}`
    : null;
  const branchEndpoints = storage ? [
    { label: copy(lang, "Bodega de origen", "Origin branch"), branch: storage.originBranch },
    { label: copy(lang, "Bodega de destino", "Destination branch"), branch: storage.destinationBranch },
  ].filter(row => row.branch) : [];
  const partialBranch = quote?.storageBranchSnapshot?.name || quote?.storageBranchName;
  const estimateCostObject = estimate?.estimatedCost && typeof estimate.estimatedCost === "object"
    ? estimate.estimatedCost : null;
  const rangeLow = estimateCostObject?.low ?? estimate?.estimatedCost ?? quote?.estimatedCost;
  const rangeHigh = estimateCostObject?.high ?? estimate?.estimatedCostHigh ?? quote?.estimatedCostHigh;
  const rangeCurrency = estimateCostObject?.currency || estimate?.currency || quote?.estimatedCurrency;
  const hasRange = rangeLow != null || rangeHigh != null;
  const money = (value: unknown) => {
    if (value == null || !Number.isFinite(Number(value))) return missing;
    return `${rangeCurrency ? `${rangeCurrency} ` : ""}${formatQuantity(Number(value), lang)}`;
  };

  const truck = estimate?.truckRecommendation || {};
  const pricingDetails = estimate?.pricingBreakdown?.baseTruckCostDetails;
  const rawTruckRows = Array.isArray(truck?.trucks) ? truck.trucks
    : Array.isArray(truck?.breakdown) ? truck.breakdown
      : Array.isArray(pricingDetails) ? pricingDetails : null;
  const customerTruckRows: Array<{ name: string; count: number | null }> = rawTruckRows
    ? rawTruckRows.map((row: any) => ({
      name: present(row.truckType) || present(row.type) || present(row.name) || present(row.truckName) || copy(lang, "Camión", "Truck"),
      count: positiveInteger(row.quantity ?? row.count ?? row.truckCount ?? row.recommendedCount),
    }))
    : truck && (present(truck.recommendedTruck) || positiveInteger(truck.truckCount ?? truck.recommendedTruckCount))
      ? [{ name: present(truck.recommendedTruck) || copy(lang, "Tipo sin registrar", "Type not recorded"), count: positiveInteger(truck.truckCount ?? truck.recommendedTruckCount) }]
      : [];
  const estimateItemCount = estimate?.totalItems ?? estimate?.input?.itemCount ?? truck?.totalItems;
  const estimateWeight = estimate?.totalWeightKg ?? estimate?.loadRequirements?.totalWeightKg ?? truck?.totalWeightKg;
  const estimateVolume = estimate?.totalVolumeM3 ?? estimate?.loadRequirements?.totalVolumeM3 ?? truck?.totalVolumeM3;
  const savedSnapshotItems = Array.isArray(estimate?.inventoryItems) ? estimate.inventoryItems : null;
  const sameInventorySnapshot = savedSnapshotItems ? JSON.stringify(
    savedSnapshotItems.map((item: any) => [item.itemName, item.quantity ?? null, item.category ?? null])
      .sort((a: any[], b: any[]) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ) === JSON.stringify(
    inventory.map(item => [item.itemName, item.quantity ?? null, item.category ?? null])
      .sort((a: any[], b: any[]) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ) : true;
  const estimateDiffers = savedSnapshotItems !== null && !sameInventorySnapshot;
  const savedMetricDiffers = (estimateItemCount != null && Number(estimateItemCount) !== totalUnits) ||
    (estimateWeight != null && (weight == null || !load?.weightComplete || Number(estimateWeight) !== Number(weight))) ||
    (estimateVolume != null && (volume == null || !load?.volumeComplete || Number(estimateVolume) !== Number(volume)));
  const showSnapshotTotals = estimateDiffers || savedMetricDiffers;

  const acquisition = quote?.acquisition;
  const primary = acquisition ? primaryAcquisition(acquisition) : null;
  const acquisitionSource = primary?.utmSource || primary?.source || present(quote?.utmSource);
  const acquisitionMedium = primary?.utmMedium || primary?.channel || present(quote?.utmMedium);
  const acquisitionCampaign = primary?.utmCampaign || present(quote?.utmCampaign);
  const landingPage = primary?.landingPage || present(quote?.landingPage);
  const referrer = primary?.referringHost || present(quote?.referrerUrl);
  const acquisitionAvailable = quote?.acquisitionAvailable;
  const captureLabel = quote?.quoteOrigin === "assisted"
    ? copy(lang, "Venta asistida", "Assisted sale")
    : quote?.quoteOrigin === "public" ? copy(lang, "Cotizador público", "Public quote")
      : quote?.quoteOrigin === "self_service" ? copy(lang, "Autoservicio", "Self-service") : null;
  const partner = present(quote?.partner);
  const hasLeadEvidence = !!(acquisitionSource || acquisitionMedium || acquisitionCampaign || landingPage || referrer || partner);

  return <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere] lg:grid-cols-2" data-testid="nueva-intake">
    <Group title={copy(lang, "Cliente", "Customer")} icon={UserRound}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label={copy(lang, "Nombre", "Name")} value={customerName || missing} />
        <Metric label={copy(lang, "Correo", "Email")} value={email || missing} />
        <Metric label={copy(lang, "Teléfono", "Phone")} value={phone || missing} />
      </div>
    </Group>

    <Group title={copy(lang, "Resumen de solicitud", "Request summary")} icon={MapPin} className="lg:row-span-3">
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 border-l-2 border-[#ec6c2e] pl-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#796d7d]">{copy(lang, "Recoger en", "Pickup")}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm font-medium text-[#34233d]">{present(quote?.fromAddress) || missing}</p>
          </div>
          <div className="min-w-0 border-l-2 border-[#b7a2be] pl-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#796d7d]">{copy(lang, "Entregar en", "Deliver to")}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm font-medium text-[#34233d]">{present(quote?.toAddress) || missing}</p>
          </div>
        </div>

        {storageRelated && <div className="rounded-lg border border-[#e8e0e9] px-3 py-2.5">
          <p className="text-xs font-bold text-[#4d3c55]">{copy(lang, "Servicio de bodega", "Storage service")}</p>
          <p className="mt-1 text-sm">{storage ? (lang === "es" ? storage.labels.serviceEs : storage.labels.serviceEn) : missing}
            {storage?.labels.directionEs && <span className="text-[#796d7d]"> · {lang === "es" ? storage.labels.directionEs : storage.labels.directionEn}</span>}
          </p>
          {branchEndpoints.length > 0 && <div className="mt-2 grid gap-2 sm:grid-cols-2">{branchEndpoints.map(({ label, branch }) =>
            <div key={label} className="text-xs text-[#594d60]"><span className="font-semibold">{label}:</span> {branch?.brand} · {branch?.name}{branch?.address ? `, ${branch.address}` : ""}</div>)}</div>}
          {!branchEndpoints.length && storage?.isBranchConnected && <p className="mt-1 text-xs text-[#796d7d]">{partialBranch
            ? `${storage.direction === "out_of_storage" ? copy(lang, "Bodega de origen", "Origin branch") : storage.direction === "into_storage" ? copy(lang, "Bodega de destino", "Destination branch") : copy(lang, "Bodega (extremo no registrado)", "Branch (endpoint not recorded)")}: ${partialBranch} · ${quote?.storageBranchSnapshot?.address || quote?.storageBranchAddress || missing} · ${copy(lang, "Datos históricos incompletos", "Incomplete historical details")}`
            : copy(lang, "Bodega asociada no disponible en los datos guardados.", "Associated branch is unavailable in saved data.")}</p>}
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 border-t border-[#eee8ef] pt-2 text-xs">
            <p><span className="font-semibold">{copy(lang, "Tamaño seleccionado", "Selected size")}:</span> {selectedSize || copy(lang, "No hay tamaño seleccionado guardado", "No selected size is saved")}</p>
            {selectedUnit?.code && <p><span className="font-semibold">{copy(lang, "Código", "Code")}:</span> {selectedUnit.code}</p>}
            {reportedArea && <p><span className="font-semibold">{transfer ? copy(lang, "Área reportada de destino existente", "Reported existing destination area") : copy(lang, "Área reportada de bodega existente", "Reported existing-storage area")}:</span> {qtyText(Number(reportedArea))} m²</p>}
            {transfer?.originAreaM2 != null && <p><span className="font-semibold">{copy(lang, "Área reportada de origen existente", "Reported existing origin area")}:</span> {qtyText(Number(transfer.originAreaM2))} m²</p>}
          </div>
          <p className="mt-1 text-[11px] text-[#796d7d]">{copy(lang, "El tamaño seleccionado y el área reportada son datos distintos; no implican una reserva.", "Selected size and reported area are distinct; neither implies a reservation.")}</p>
        </div>}

        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#594d60]">{copy(lang, "Inventario actual", "Current inventory")}</h3>
            <span className="text-xs text-[#796d7d]">{inventory.length} {copy(lang, "registros", "records")}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Metric label={copy(lang, "Artículos", "Items")} value={load ? qtyText(totalUnits) : (inventory.length ? qtyText(totalUnits) : copy(lang, "Pendiente", "Pending"))} note={load?.invalidQuantityRows ? `${load.invalidQuantityRows} ${copy(lang, "cantidades inválidas", "invalid quantities")}` : undefined} />
            <Metric label={copy(lang, "Volumen estimado", "Estimated volume")} value={volume == null ? copy(lang, "Pendiente", "Pending") : `${qtyText(volume)} m³`} note={volumeNote} />
            <Metric label={copy(lang, "Peso estimado", "Estimated weight")} value={weight == null ? copy(lang, "Pendiente", "Pending") : `${qtyText(weight)} kg`} note={weightNote} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="mr-1 font-semibold text-[#594d60]">{copy(lang, "Por categoría", "By category")}:</span>
            {!categoryCounts.size ? <span className="text-[#796d7d]">{copy(lang, "Sin categorías registradas", "No categories recorded")}</span>
              : [...categoryCounts.entries()].map(([category, count]) => <span key={category} className="rounded-full bg-[#f3edf4] px-2.5 py-1 text-[#55445d]">{category} · {qtyText(count)}</span>)}
          </div>
          {!load && <p className="mt-2 text-[11px] text-[#796d7d]">{copy(lang, "Las mediciones estimadas no están disponibles en los datos guardados.", "Estimated measurements are unavailable in saved data.")}</p>}
        </div>

        <div className="rounded-lg border border-[#ead9c9] bg-[#fff8f1] p-3" data-testid="intake-pricing">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#855a3c]">
                {estimate ? copy(lang, "Estimación guardada para el cliente", "Saved customer estimate")
                  : copy(lang, "Estimación guardada", "Saved estimate")}
              </p>
              <p className="mt-1 text-lg font-bold text-[#4b2c59]">
                {hasRange ? `${money(rangeLow)} – ${money(rangeHigh)}` : copy(lang, "Rango no registrado", "Range not recorded")}
              </p>
              {hasRange && !rangeCurrency && <p className="text-xs text-[#855a3c]">{copy(lang, "Moneda no registrada", "Currency not recorded")}</p>}
            </div>
           {quote?.customerEstimateUnavailable && <p role="status" className="mt-2 text-xs text-[#855a3c]">{copy(lang, "No se pudo verificar el historial del estimado. El rango guardado actual no acredita el rango original comunicado.", "Estimate history could not be verified. The current saved range is not evidence of the original communicated range.")}</p>}
            <p className="max-w-sm text-xs leading-relaxed text-[#76573f]">
              {estimate?.communicationVerified === true
                ? copy(lang, "Evidencia guardada del estimado dirigido al cliente.", "Saved evidence of the customer-facing estimate.")
                : copy(lang, "No hay evidencia verificada de que este rango se haya mostrado o enviado al cliente.", "There is no verified evidence that this range was shown or sent to the customer.")}
               {" "}{copy(lang, "El rango base excluye adicionales; es una estimación, no un precio acordado ni una asignación confirmada.", "The base range excludes add-ons; it is an estimate, not an agreed price or confirmed assignment.")}
            </p>
          </div>
          {estimate && <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[#ead9c9] pt-2 text-xs text-[#594d60]">
            {customerTruckRows.length > 0 && <p><span className="font-semibold">{copy(lang, "Camiones recomendados", "Recommended trucks")}:</span> {customerTruckRows.map(row => `${row.name}${row.count ? ` × ${qtyText(row.count)}` : ""}`).join(" · ")}</p>}
            <TruckSizeNotice evidence={truck?.sizeConstraint} lang={lang} testId="nueva-truck-size" />
            {estimate.includedMovers != null || truck?.includedMovers != null || pricingDetails?.some((row: any) => row.includedMovers != null)
              ? <p><span className="font-semibold">{copy(lang, "Cargadores incluidos", "Included movers")}:</span> {qtyText(estimate.includedMovers ?? truck.includedMovers ?? pricingDetails?.find((row: any) => row.includedMovers != null)?.includedMovers)}</p> : null}
            {estimate.estimatedHours != null || truck?.estimatedHours != null || estimate?.synchronizedHours != null
              ? <p><span className="font-semibold">{copy(lang, "Horas estimadas", "Estimated hours")}:</span> {qtyText(estimate.estimatedHours ?? truck.estimatedHours ?? estimate.synchronizedHours)} h</p> : null}
          </div>}
          {estimate && showSnapshotTotals && <p className="mt-2 border-t border-[#ead9c9] pt-2 text-xs text-[#594d60]">
            <span className="font-semibold">{estimateDiffers
              ? copy(lang, "Instantánea usada para el estimado (inventario anterior):", "Snapshot used for the estimate (older inventory):")
              : copy(lang, "Totales guardados de la instantánea del estimado:", "Saved estimate snapshot totals:")}</span>{" "}
            {[estimateItemCount != null && `${copy(lang, "artículos", "items")} ${qtyText(Number(estimateItemCount))}`,
              estimateWeight != null && `${qtyText(Number(estimateWeight))} kg`,
              estimateVolume != null && `${qtyText(Number(estimateVolume))} m³`].filter(Boolean).join(" · ") || copy(lang, "Totales históricos no disponibles", "Historical totals unavailable")}
          </p>}
          {estimate && savedSnapshotItems === null && !showSnapshotTotals && <p className="mt-2 border-t border-[#ead9c9] pt-2 text-[11px] text-[#796d7d]">
            {copy(lang, "La identidad del inventario usado para el estimado no está disponible; los totales coincidentes no verifican que fueran los mismos artículos.", "The identity of the inventory used for the estimate is unavailable; matching totals do not verify that it contained the same items.")}
          </p>}
          {estimate?.recordedAt && <p className="mt-1 text-[11px] text-[#796d7d]">{copy(lang, "Guardada", "Saved")} · {new Date(estimate.recordedAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")}</p>}
        </div>
      </div>
    </Group>

    <Group title={copy(lang, "Adicionales seleccionados", "Selected add-ons")} icon={Package2}>
      {(() => {
        const selected = ancillarySummarySelections(quote || {});
        return selected.length ? <ul className="flex flex-wrap gap-2">
          {selected.map(item => {
            const name = lang === "es" ? item.nameEs || item.name : item.name;
            const itemRows = Object.entries(item.itemQuantities || {}).filter(([, count]) => Number(count) > 0);
            return <li key={item.id} className="rounded-lg border border-[#e5dce6] bg-[#fbf8fb] px-3 py-2 text-sm">
              <span className="font-semibold text-[#493653]">{name}</span>
              {itemRows.length > 0 && <span className="mt-1 block text-xs text-[#796d7d]">
                {itemRows.map(([itemId, count]) => {
                  const catalogItem = item.items?.find(row => row.id === itemId);
                  return `${lang === "es" ? catalogItem?.nameEs || catalogItem?.name || itemId : catalogItem?.name || itemId} × ${qtyText(Number(count))}`;
                }).join(" · ")}
              </span>}
            </li>;
          })}
        </ul> : <p className="rounded-lg bg-[#f8f4f7] px-3 py-2.5 text-sm text-[#796d7d]">{copy(lang, "Sin adicionales seleccionados", "No add-ons selected")}</p>;
      })()}
    </Group>

    <Group title={copy(lang, "Origen del lead", "Lead origin")} icon={Activity}>
      <div className="flex flex-wrap gap-2">
        {captureLabel && <span className="rounded-full bg-[#f3edf4] px-3 py-1 text-xs font-semibold text-[#55445d]">{captureLabel}</span>}
        {acquisitionAvailable === false && !hasLeadEvidence && <span className="text-sm text-[#796d7d]">{copy(lang, "Evidencia de adquisición no disponible", "Acquisition evidence unavailable")}</span>}
        {!hasLeadEvidence && acquisitionAvailable !== false && <span className="text-sm text-[#796d7d]">{copy(lang, "Canal de adquisición no registrado", "Acquisition channel not recorded")}</span>}
      </div>
      {hasLeadEvidence && <dl className="mt-3 grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-2">
        {[
          [copy(lang, "Fuente", "Source"), acquisitionSource],
          [copy(lang, "Medio", "Medium"), acquisitionMedium],
          [copy(lang, "Campaña", "Campaign"), acquisitionCampaign],
          [copy(lang, "Página de entrada", "Landing page"), landingPage],
          [copy(lang, "Referente", "Referrer"), referrer],
           ["Partner", partner],
           ["QR", primary?.qrId],
           [copy(lang, "Ubicación QR", "QR placement"), primary?.qrPlacement],
        ].filter(([, value]) => value).map(([label, value]) => <div key={String(label)} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#796d7d]">{label}</dt>
          <dd className="mt-0.5 break-words text-sm text-[#34233d]">{value}</dd>
        </div>)}
      </dl>}
      {quote?.quoteOrigin === "assisted" && <div className="mt-3 border-t border-[#eee8ef] pt-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#796d7d]">{copy(lang, "Asesor/a que creó la solicitud", "Original salesperson")}</p>
        <p className="mt-1 text-sm font-semibold text-[#34233d]">{present(creator?.fullName) || present(creator?.name) || missing}</p>
        {(present(creator?.email) || present(creator?.phone) || present(creator?.contactPhone)) && <p className="mt-0.5 break-words text-xs text-[#796d7d]">
          {[present(creator?.email), present(creator?.phone) || present(creator?.contactPhone)].filter(Boolean).join(" · ")}
        </p>}
      </div>}
      {primary && <p className="mt-3 text-[11px] text-[#796d7d]">{copy(lang, "Origen basado en evidencia de adquisición guardada; no es verificación de rendimiento.", "Based on saved acquisition evidence; this is not performance verification.")}</p>}
    </Group>
  </div>;
}

export default NuevaIntake;
