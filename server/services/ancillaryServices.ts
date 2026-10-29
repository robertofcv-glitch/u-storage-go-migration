import { and, eq, sql } from "drizzle-orm";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { addOns, quoteAddOns, ancillaryServiceConfig, activityLogs } from "@shared/schema";
import { ancillaryConfigInput, fallbackAncillaryServices, legacyAncillaryServices, selectedAncillaryIds, LEGACY_ADD_ONS, BASELINE_ADD_ONS, addOnQuantitiesInput, type AncillaryService } from "@shared/ancillaryServices";
import { canonical } from "@shared/finalOffer";
import { hasAncillaryPrice, needsAncillaryActivationPrice } from "@shared/ancillaryServices";

const error = (message: string, status = 409) => Object.assign(new Error(message), { status, code: "ADD_ON_CONFIGURATION" });
export async function ancillaryReady(tx: any = db) {
  const r = await tx.execute(sql`select count(*)::int as n from information_schema.columns where table_schema='public'
    and table_name='ancillary_service_config' and column_name in ('id','identity','configuration','version','updated_by','updated_at')`);
  if (Number(r.rows[0]?.n) !== 6) return false;
  const mapped = await tx.execute(sql`select count(*)::int as n from ancillary_service_config
    where id in ('ancillary-insurance','ancillary-boxes','ancillary-disassembly-packing','ancillary-arranging')`);
  return Number(mapped.rows[0]?.n) === 4;
}
// A shared lock serializes selections/preparation against catalog edits.
export async function lockAncillaryCatalog(tx: any, write = false) {
  await tx.execute(write
    ? sql`select pg_advisory_xact_lock(hashtextextended('ancillary-catalog',0))`
    : sql`select pg_advisory_xact_lock_shared(hashtextextended('ancillary-catalog',0))`);
}
export async function ancillaryCatalog(tx: any = db): Promise<{ addOns: AncillaryService[]; currentServices: AncillaryService[]; ready: boolean }> {
  const ready = await ancillaryReady(tx);
  const present = ready || (await tx.execute(sql`select to_regclass('public.ancillary_service_config') is not null as present`)).rows[0]?.present;
  const [rows, originals] = await Promise.all([
    present ? tx.select().from(ancillaryServiceConfig) : Promise.resolve([]), tx.select().from(addOns),
  ]);
  const configured = new Map<string, AncillaryService>([...legacyAncillaryServices(), ...fallbackAncillaryServices()].map(s => [s.id, s]));
  const currentServices: AncillaryService[] = [];
  for (const r of rows) {
    const configuration = ancillaryConfigInput.parse(r.configuration);
    if (configuration.identity !== r.identity) throw error("Catalog identity configuration is inconsistent", 503);
    const retired = r.id === "ancillary-packing" || r.id === "ancillary-unpacking";
    currentServices.push({ ...configuration, id: r.id, identity: r.identity, version: r.version,
      ...(retired ? { active: false, customerVisible: false, retired: true } : {}) });
    // Match the reviewed transition's untouched-default rename on reads too.
    // Publishing new code must not require a data migration just to show the
    // agreed working list. Custom labels, prices and stored history stay intact.
    const defaultInsurance = r.id === "ancillary-insurance" &&
      configuration.name === "Insurance" && configuration.nameEs === "Seguro";
    configured.set(r.id, { ...configuration, id: r.id, identity: r.identity, version: r.version,
      ...(defaultInsurance ? { name: "Additional insurance", nameEs: "Seguro adicional" } : {}),
      ...(retired ? { active: false, customerVisible: false, retired: true } : {}) });
  }
  for (const legacy of BASELINE_ADD_ONS) {
    const current = configured.get(legacy.id);
    if (current?.identity !== legacy.identity || current.legacyFlag !== legacy.legacyFlag)
      throw error(`Canonical mapping requires review: ${legacy.id}`, 503);
  }
  const mappedFlags = new Set<string>();
  const aliasOwners = new Set<string>();
  for (const service of configured.values()) {
    if (service.legacyFlag) {
      if (mappedFlags.has(service.legacyFlag)) throw error("Duplicate legacy flag mapping; exact-ID review required", 503);
      mappedFlags.add(service.legacyFlag);
    }
    for (const alias of service.legacyAliases || []) {
      if (aliasOwners.has(alias) || configured.has(alias)) throw error("Conflicting exact-ID aliases; review required", 503);
      aliasOwners.add(alias);
    }
  }
  const aliases = new Set([...configured.values()].flatMap(s => s.legacyAliases || []));
  for (const a of originals) if (!configured.has(a.id) && !aliases.has(a.id)) configured.set(a.id, {
    id: a.id, identity: `legacy-${a.id}`, name: a.name, nameEs: a.nameEs || a.name,
    description: a.description, descriptionEs: a.descriptionEs || "", active: false, retired: true,
    customerVisible: false, sortOrder: 10000, pricingMode: "review", currency: "MXN", fixedAmount: null, legacyFlag: null, version: 0,
  });
  // Unconfigured services stay in the admin catalog, but cannot be offered in
  // new quotes. This is a read projection: old records and snapshots are intact.
  const services = [...configured.values()].map(service => hasAncillaryPrice(service) ? service :
    { ...service, active: false, customerVisible: false });
  const order = (a: AncillaryService, b: AncillaryService) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id);
  return { ready, addOns: services.sort(order), currentServices: currentServices.sort(order) };
}
/** Current choices come only from stored configuration, never compatibility identities. */
export function ancillaryReviewChoices(catalog: Awaited<ReturnType<typeof ancillaryCatalog>>, currency: string) {
  return catalog.ready ? catalog.currentServices.filter(s => s.active && !s.retired && s.currency === currency)
    .map(s => ({ ...s, priceReady: hasAncillaryPrice(s) })) : [];
}
export async function ancillaryReviewCatalog(tx: any, quote: any) {
  await lockAncillaryCatalog(tx);
  const catalog = await ancillaryCatalog(tx);
  const review = await ancillaryReviewContext(tx, quote, catalog);
  const addOns = ancillaryReviewChoices(catalog, quote.estimatedCurrency || "MXN");
  return { ready: catalog.ready, addOns, retainedSelections: review.selected.filter(s => s.unavailable) };
}
export async function reorderAncillaryConfigurations(input: unknown, actorId: string) {
  const { services } = z.object({ services: z.array(z.object({
    id: z.string().min(1).max(100), expectedVersion: z.number().int().nonnegative(),
  }).strict()).min(1).max(1000) }).strict().parse(input);
  return db.transaction(async tx => {
    await lockAncillaryCatalog(tx, true);
    if (!await ancillaryReady(tx)) throw error("Catalog setup is incomplete", 503);
    const current = (await ancillaryCatalog(tx)).addOns.filter(service => !service.retired);
    const requested = new Set(services.map(service => service.id));
    if (requested.size !== services.length || current.length !== services.length ||
        current.some(service => !requested.has(service.id)))
      throw error("El catálogo cambió. Recarga antes de ordenar.");
    for (const service of services)
      if (current.find(item => item.id === service.id)?.version !== service.expectedVersion)
        throw error("El catálogo cambió. Recarga antes de ordenar.");
    for (const [index, service] of services.entries()) {
      if (current.find(item => item.id === service.id)!.sortOrder === index + 1) continue;
      await tx.execute(sql`update ancillary_service_config
        set configuration=jsonb_set(configuration, '{sortOrder}', ${JSON.stringify(index + 1)}::jsonb),
          version=version+1, updated_by=${actorId}, updated_at=now()
        where id=${service.id}`);
    }
    await tx.insert(activityLogs).values({ userId: actorId, actorRole: "admin", action: "settings.ancillary_reordered",
      entityType: "add_on", entityId: "catalog",
      details: { before: current.map(service => service.id), after: services.map(service => service.id) } });
    return ancillaryCatalog(tx);
  });
}
export async function saveAncillaryConfiguration(id: string | null, input: unknown, actorId: string) {
  const raw = z.object({ expectedVersion: z.number().int().nonnegative().optional() }).passthrough().parse(input);
  const { expectedVersion, ...rest } = raw;
  const config = ancillaryConfigInput.parse(rest);
  return db.transaction(async tx => {
    await lockAncillaryCatalog(tx, true);
    if (!await ancillaryReady(tx)) throw error("Add-on configuration requires the separately approved schema rollout", 503);
    const catalog = await ancillaryCatalog(tx);
    const old = id ? catalog.addOns.find(a => a.id === id) : null;
    if (id && !old) throw error("Add-on not found", 404);
    if (old && expectedVersion !== old.version) throw error("Catalog changed; reload before saving");
    if (needsAncillaryActivationPrice(config, old || undefined))
      throw error("Configura un precio válido antes de activar el servicio. Para quitar su precio, desactívalo primero.", 400);
    if (old && old.identity !== config.identity) throw error("Stable identity cannot be changed");
    if (old?.retired && (config.active || config.customerVisible || !config.retired))
      throw error("Historical offerings cannot be reactivated; create a new service");
    if (old && old.legacyFlag !== config.legacyFlag) throw error("Legacy mappings require a separately reviewed migration");
    if (canonical(old?.legacyAliases || []) !== canonical(config.legacyAliases || []))
      throw error("Legacy alias changes require a separately reviewed migration");
    if (!old && config.legacyFlag) throw error("New extras cannot replace legacy identities");
    if (catalog.addOns.some(a => a.id !== id && a.identity === config.identity)) throw error("Identity already exists");
    const key = id || randomUUID();
    const version = (old?.version || 0) + 1;
    if (!old) await tx.insert(addOns).values({ id: key, name: config.name, nameEs: config.nameEs,
      description: config.description, descriptionEs: config.descriptionEs, active: config.active });
    else await tx.update(addOns).set({ name: config.name, nameEs: config.nameEs, description: config.description,
      descriptionEs: config.descriptionEs, active: config.active }).where(eq(addOns.id, key));
    await tx.insert(ancillaryServiceConfig).values({ id: key, identity: config.identity, configuration: config, version, updatedBy: actorId })
      .onConflictDoUpdate({ target: ancillaryServiceConfig.id, set: { configuration: config, version, updatedBy: actorId, updatedAt: new Date() } });
    await tx.insert(activityLogs).values({ userId: actorId, actorRole: "admin", action: "settings.ancillary_updated",
      entityType: "add_on", entityId: key, details: { before: old, after: { ...config, version } } });
    return { ...config, id: key, version };
  });
}
export const addOnIdsInput = z.array(z.string().min(1).max(100)).max(100);
export async function resolveAncillarySelection(tx: any, input: any, existing?: any, review = false, reconfirm: string[] = []) {
  const touches = input.addOnIds !== undefined || input.addOnQuantities !== undefined || LEGACY_ADD_ONS.some(s => input[s.legacyFlag] !== undefined);
  if (!touches) return {};
  await lockAncillaryCatalog(tx);
  const catalog = await ancillaryCatalog(tx);
  const linked = existing ? await tx.select().from(quoteAddOns).where(eq(quoteAddOns.quoteId, existing.id)) : [];
  const priorIds = selectedAncillaryIds(existing || {}, catalog.addOns, linked.map((l: any) => l.addOnId));
  const ids = input.addOnIds !== undefined ? [...new Set(addOnIdsInput.parse(input.addOnIds).map(id => catalog.addOns.find(a => a.legacyAliases?.includes(id))?.id || id))]
    : [...new Set([...priorIds.filter(id => {
      const s = catalog.addOns.find(a => a.id === id);
      return !s?.legacyFlag || input[s.legacyFlag] !== false;
    }), ...catalog.addOns.filter(s => s.legacyFlag && input[s.legacyFlag] === true).map(s => s.id)])];
  const retainedSnapshots = existing?.finalReview?.ancillarySelections || [];
  const quantities = input.addOnQuantities !== undefined ? addOnQuantitiesInput.parse(input.addOnQuantities) : undefined;
  if (quantities && Object.keys(quantities).some(id => !ids.includes(id))) throw error("Unexpected item quantities", 400);
  const selected = ids.map(id => {
    const s = catalog.currentServices.find(a => a.id === id);
    const prior = priorIds.includes(id);
    const saved = retainedSnapshots.find((a: any) => a.id === id);
    const currencyMismatch = s && s.currency !== (input.estimatedCurrency || existing?.estimatedCurrency || "MXN");
    if (currencyMismatch && (!review || !prior))
      throw error(`Add-on ${s.identity} has a different currency from this quote`, 400);
    if (!s || !catalog.ready || !s.active || s.retired || !hasAncillaryPrice(s) || currencyMismatch) {
      if (!prior || !review || (!reconfirm.includes(id) &&
          (!saved || saved.reconfirmedVersion !== (s?.version ?? null))))
        throw error("Inactive or unavailable add-on requires explicit removal or authorized reconfirmation");
      const evidence = saved || catalog.addOns.find(a => a.id === id);
      if (!evidence) throw error("Selected add-on evidence unavailable; remove it or request review");
      if (quantities?.[id] && canonical(quantities[id]) !== canonical(saved?.itemQuantities || {}))
        throw error("Retained unavailable quantities cannot be changed", 400);
      return { ...evidence, unavailable: true, reconfirmedVersion: s?.version ?? null };
    }
    if (!review && !s.customerVisible) throw error("This add-on is available only during authorized sales review", 400);
    const itemQuantities = quantities ? quantities[id] || {} : saved?.itemQuantities || {};
    addOnQuantitiesInput.parse({ [id]: itemQuantities });
    if (s.pricingMode !== "catalog" && Object.keys(itemQuantities).length)
      throw error("Only catalog services accept item quantities; review the selection", 400);
    if (Object.keys(itemQuantities).some(key => !s.items?.some(i => i.id === key && i.active)))
      throw error("A selected catalog item is unavailable. Remove it before continuing.", 400);
    if (review && s.pricingMode === "catalog" && !Object.keys(itemQuantities).length)
      throw error("Select at least one catalog item and quantity before saving.", 400);
    return { ...s, ...(s.pricingMode === "catalog" ? { itemQuantities } : {}) };
  });
  const flags = Object.fromEntries(LEGACY_ADD_ONS.map(s => [s.legacyFlag, selected.some(a => a.legacyFlag === s.legacyFlag)]));
  return { ...flags, finalReview: { ...existing?.finalReview, ancillarySelections: selected } };
}
export async function persistAncillaryLinks(tx: any, quote: any) {
  const selected = quote.finalReview?.ancillarySelections;
  if (!selected) return;
  await tx.delete(quoteAddOns).where(eq(quoteAddOns.quoteId, quote.id));
  // Before rollout canonical requests may exist only as flags. Old catalog
  // associations still need atomic retention/removal, without requiring new IDs.
  const originals = selected.length ? await tx.select({ id: addOns.id }).from(addOns) : [];
  const persisted = selected.filter((a: any) => originals.some((r: any) => r.id === a.id));
  if (persisted.length) await tx.insert(quoteAddOns).values(persisted.map((a: any) => ({ quoteId: quote.id, addOnId: a.id })));
}
export async function ancillaryReviewContext(tx: any, quote: any, loaded?: Awaited<ReturnType<typeof ancillaryCatalog>>) {
  await lockAncillaryCatalog(tx);
  const catalog = loaded || await ancillaryCatalog(tx);
  const linked = await tx.select().from(quoteAddOns).where(eq(quoteAddOns.quoteId, quote.id));
  const ids = selectedAncillaryIds(quote, catalog.addOns, linked.map((l: any) => l.addOnId));
  const selected = ids.map(id => {
    const current = catalog.currentServices.find(a => a.id === id);
    const saved = quote.finalReview?.ancillarySelections?.find((a: any) => a.id === id);
    const unavailable = !catalog.ready || !current || !current.active || current.retired || !hasAncillaryPrice(current) ||
      current.currency !== (quote.estimatedCurrency || "MXN");
    if (unavailable) {
      const evidence = saved || catalog.addOns.find(a => a.id === id) || {
        id, identity: id, name: id, nameEs: id, active: false, pricingMode: "review", fixedAmount: null,
        currency: quote.estimatedCurrency || "MXN", version: 0,
      };
      return { ...evidence, unavailable: true,
        reconfirmed: !!saved && saved.reconfirmedVersion === (current?.version ?? null) };
    }
    return { ...current, ...(saved?.itemQuantities ? { itemQuantities: saved.itemQuantities } : {}), unavailable: !current.active,
      reconfirmed: !current.active && saved?.reconfirmedVersion === current.version };
  });
  const fingerprint = createHash("sha256").update(canonical(selected)).digest("hex");
  return { selected, fingerprint, ready: catalog.ready };
}

export async function validateAncillarySubmission(tx: any, quote: any) {
  const review = await ancillaryReviewContext(tx, quote);
  if (review.selected.some(s => s.unavailable || !s.active || !s.customerVisible))
    throw error("A selected add-on is no longer available for intake. Return to services and remove it or request sales review.");
  if (review.selected.some(s => s.pricingMode !== "review" && s.currency !== quote.estimatedCurrency))
    throw error("A fixed add-on has a different currency from this quote. Return to services and review the selection.");
  for (const service of review.selected) {
    const quantities = service.itemQuantities || {};
    addOnQuantitiesInput.parse({ [service.id]: quantities });
    if (service.pricingMode === "catalog" && (!Object.keys(quantities).length ||
      Object.keys(quantities).some(id => !service.items?.some((i: any) => i.id === id && i.active))))
      throw error("Select available catalog items and quantities before submitting.");
    if (service.pricingMode !== "catalog" && Object.keys(quantities).length)
      throw error("Service pricing changed; review the quantities before submitting.");
  }
  return review;
}
