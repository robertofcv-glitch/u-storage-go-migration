type TruckPricingDraft = {
  baseRate: string; hourlyRate: string; perKmRate: string;
  baseServiceHours: string; includedMovers: string;
};

async function checkedSave(request: typeof fetch, url: string, method: string, value: unknown) {
  const response = await request(url, {
    method, headers: { "Content-Type": "application/json" }, credentials: "include",
    body: JSON.stringify(value),
  });
  if (response.ok) return;
  let message = `No se guardó la solicitud (${response.status}).`;
  try {
    const data = await response.json();
    if (typeof data.message === "string" && data.message.length <= 1000) message = data.message;
  } catch { /* Non-JSON failures still report a failed save, never success. */ }
  throw new Error(message);
}

export async function saveCityPricing(
  cityId: string, generalPricing: unknown,
  trucks: Record<string, TruckPricingDraft>, request: typeof fetch = fetch,
) {
  const base = `/api/admin/cities/${encodeURIComponent(cityId)}`;
  // A rejected general save must not fan out into repeated truck-write failures.
  const drafts = Object.entries(trucks);
  // Do not silently drop incomplete edits or coerce invalid mover counts.
  if (drafts.some(([, draft]) => !draft.baseRate || !draft.hourlyRate || !draft.perKmRate ||
    !draft.baseServiceHours || !/^\d+$/.test(draft.includedMovers) || Number(draft.includedMovers) < 1))
    throw new Error("Completa todas las tarifas y el número de mudanceros antes de guardar. No se guardaron cambios.");
  await checkedSave(request, `${base}/pricing`, "PUT", generalPricing);
  // Settle every request before re-enabling Save, including partial failures.
  const results = await Promise.allSettled(drafts.map(([truckTypeId, draft]) =>
    checkedSave(request, `${base}/truck-pricing`, "POST", {
      truckTypeId, baseRate: draft.baseRate, hourlyRate: draft.hourlyRate, perKmRate: draft.perKmRate,
      baseServiceHours: draft.baseServiceHours, includedMovers: Number(draft.includedMovers),
    })));
  const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failures.length) {
    const detail = failures[0].reason instanceof Error ? failures[0].reason.message : "Error de conexión.";
    throw new Error(`Guardado parcial: configuración general guardada; ${results.length - failures.length} de ${results.length} tarifas guardadas. ${detail}`);
  }
}
