import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const wizardPath = new URL("../../client/src/components/quote/QuoteWizard.tsx", import.meta.url);
const source = await readFile(wizardPath, "utf8");

test("move-out skips the rental question and keeps add-ons in the services step", () => {
  assert.match(source, /data-testid="storage-move-out"/);
  assert.match(source, /storageRec\?\.moveType === 'out_of_storage'/);
  assert.match(source, /quote\.form\.addons\.title/);
});

test("move-in records existing-contract and needs-unit decisions separately", () => {
  assert.match(source, /value="existing"/);
  assert.match(source, /value="needs_unit"/);
  assert.ok(source.indexOf('value="needs_unit"') < source.indexOf('value="existing"'));
  assert.match(source, /Necesito una bodega U-Storage/);
  assert.match(source, /Ya tengo una bodega/);
  assert.match(source, /storageContractStatus: status/);
  assert.match(source, /storageRentalIntent/);
});

test("public move-in retains its default while assisted move-in requires a choice", () => {
  assert.match(source, /assistedMode \? \(preserveAssistedDecision \? activeStorageValues\.current\.storageContractStatus : null\) : 'needs_unit'/);
  assert.match(source, /setStorageContractStatus\(defaultContractStatus\)/);
  assert.match(source, /form\.setValue\('storage', defaultContractStatus === 'existing' \? 'none' : 'need'\)/);
  assert.match(source, /storageContractStatus === 'needs_unit'/);
});

test("needs-storage renders selectable recommended live options without pre-submit handoff", () => {
  assert.match(source, /data-testid="storage-availability-options"/);
  assert.match(source, /option\.recommended/);
  assert.match(source, /storageSelectedUnitCode: option\.code/);
  assert.doesNotMatch(source, /\/api\/ustorage\/reservation-handoff|window\.open|href=\{storageRec\.reservationUrl\}/);
  assert.match(source, /'Seleccionar' : 'Select'/);
  assert.match(source, /no una reserva ni garantía de disponibilidad/);
  assert.doesNotMatch(source, /reservationUrl.*(?:contactName|contactEmail|contactPhone)/);
});

test("live-data failures, wrong branches, and no availability do not block the quote", () => {
  assert.match(source, /status === 'wrong_branch'/);
  assert.match(source, /status === 'no_availability'/);
  assert.match(source, /No pudimos consultar disponibilidad ahora/);
  assert.match(source, /Tu cotización puede continuar/);
  assert.match(source, /setStorageAvailabilityRetry/);
});

test("Step 4 option and decision layouts remain single-column on narrow screens", () => {
  assert.match(source, /className="grid grid-cols-1 gap-3 sm:grid-cols-2"/);
  assert.match(source, /className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3"/);
});

test("a stale browser quote ID is cleared and recreated instead of blocking the wizard", () => {
  assert.match(source, /res\.status === 404 && partialQuoteId && data\.message === "Quote not found"/);
  assert.match(source, /setPartialQuoteId\(null\)/);
  assert.match(source, /postPartialQuote\(null\)/);
});

test("the U-Storage reservation handoff exists only in the submitted component", async () => {
  const receipt = await readFile(new URL("../../client/src/components/quote/SubmittedStorage.tsx", import.meta.url), "utf8");
  assert.match(receipt, /window\.open\("about:blank", "_blank"\)/);
  assert.match(receipt, /tab\.opener = null/);
  assert.match(receipt, /tab\.location\.replace/);
  assert.doesNotMatch(source, /button-storage-reserve|link-storage-reserve|handed_off/);
});

test("entering services clears stale storage results before rendering the new experience", () => {
  assert.match(source, /currentStepType === 'inventory' && stepOrder\[newStep - 1\] === 'services'/);
  assert.match(source, /setStorageRec\(null\)/);
  assert.match(source, /setStorageRecLoading\(true\)/);
  assert.match(source, /if \(stepType !== 'services'\) return/);
  assert.doesNotMatch(source, /stepType !== 'services' \|\| storageRecLoading/);
  assert.match(source, /!storageRecLoading && !storageRec && \(/);
});