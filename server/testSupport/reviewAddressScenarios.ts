import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { BrowserContext, Page } from "playwright";
import { db } from "../db";
import { quotes, ustorageBranches } from "@shared/schema";
import { cityAppointmentFixture } from "./cityTimeFixture";

/** Exercise real controls and review writes against isolated PostgreSQL only. */
export async function reviewAddressScenarios(page: Page, context: BrowserContext, quoteId: string, openStep: (step: string) => Promise<void>) {
  const [a, b] = await db.insert(ustorageBranches).values(["Centro", "Norte"].map((name, index) => ({
    externalId: `review-address-${name}`, name: `Synthetic ${name}`,
    googlePlaceId: `review-address-${index}`, address: `Calle ${index + 10}, Synthetic origin, México`,
    lat: "19.4300000", lng: "-99.1400000", isActive: true, catalogStatus: "official",
  }))).returning();
  const read = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) }))!;
  const dialog = page.getByRole("dialog");
  const adjust = () => page.getByRole("button", { name: "Adjust addresses", exact: true }).click();
  const cancel = () => dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  const save = async () => {
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await openStep("route");
  };
  // Provider responses are synthetic; no Google or outbound service is contacted.
  await context.route("**/api/places/**", route => {
    if (new URL(route.request().url()).pathname.includes("/details/"))
      return route.fulfill({ json: { location: { latitude: 19.43, longitude: -99.14 } } });
    return route.fulfill({ json: { suggestions: [{ placeId: "google-replacement",
      description: "Calle Google, Synthetic origin, México", mainText: "Calle Google", secondaryText: "Synthetic origin" }] } });
  });
  let directoryUnavailable = false;
  await context.route("**/api/ustorage/branches**", route => {
    if (directoryUnavailable) return route.fulfill({ status: 503, json: { message: "Synthetic directory outage" } });
    const query = new URL(route.request().url()).searchParams.get("q")?.toLowerCase();
    return route.fulfill({ json: { branches: [a, b].filter(branch => !query || branch.name.toLowerCase().includes(query)) } });
  });
  const notes = { originAccess: "Parking 12 m from door; elevator", destinationAccess: "Floor 2; stairs",
    agreedHours: "", specialRequirements: "Sin requisitos especiales" };
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 950 });
    for (const [from, to] of [[null, null], [a, null], [null, b], [a, b]]) {
      const q = await read();
      await db.update(quotes).set({
        fromAddress: from?.address || "Ordinary origin", toAddress: to?.address || "Ordinary destination",
        serviceMode: from || to ? "branch_connected" : "general_point_to_point",
        storageMoveType: to ? "into_storage" : from ? "out_of_storage" : null,
        storageBranchId: to?.id || from?.id || null,
        storageBranchName: to?.name || from?.name || null,
        storageBranchSnapshot: from && to ? { ...to, transfer: { origin: from, destination: to } } : from || to,
        // Both synthetic branches are in Synthetic origin. Retained city
        // authority must agree with the positive branch-address evidence.
        finalReview: { ...q.finalReview, details: notes, preparationDraft: { ...cityAppointmentFixture,
          destinationCityId: to ? cityAppointmentFixture.originCityId : cityAppointmentFixture.destinationCityId },
          endpointIdentities: { fromBranchId: from?.id || null, toBranchId: to?.id || null,
            fromPlaceId: from?.googlePlaceId || null, toPlaceId: to?.googlePlaceId || null } },
        quoteReviewVersion: q.quoteReviewVersion + 1,
      }).where(eq(quotes.id, quoteId));
      await page.reload(); await openStep("route");
      for (const [side, branch] of [["origin", from], ["destination", to]] as const) {
        const summary = page.getByTestId(`review-${side}-summary`);
        assert.equal((await summary.innerText()).includes("U-Storage"), !!branch, `${width}/${side}: warehouse identity`);
        if (branch) await summary.getByText(`U-Storage · ${branch.name}`, { exact: true }).waitFor();
      }
      assert.equal(await page.getByRole("button", { name: "Edit route", exact: true }).count(), 0);
      await adjust();
      assert.equal(await dialog.getByLabel("Origin address", { exact: true }).inputValue(), (await read()).fromAddress);
      assert.equal(await dialog.getByLabel("Destination address", { exact: true }).inputValue(), (await read()).toAddress);
      await cancel();
    }
  }
  // Cancel a warehouse clear without losing notes or the opposite endpoint.
  const before = await read();
  await adjust();
  await dialog.getByRole("button", { name: "Clear selected branch", exact: true }).last().click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="review-destination"]') as HTMLInputElement)?.value === "");
  assert.equal(await dialog.getByTestId("review-destination").inputValue(), "");
  assert.equal(await dialog.getByTestId("review-origin").inputValue(), a.address);
  await cancel();
  assert.deepEqual((await read()).finalReview, before.finalReview);
  // Unsaved note edits survive both cancelling and saving the address editor.
  await page.getByRole("button", { name: "Edit origin and destination access notes" }).click();
  await page.getByLabel("Origin access", { exact: true }).fill("New origin: 25 m loading distance, elevator");
  await adjust(); await dialog.getByTestId("review-origin").fill("Not saved"); await cancel();
  assert.equal(await page.getByLabel("Origin access", { exact: true }).inputValue(), "New origin: 25 m loading distance, elevator");
  await adjust();
  await dialog.getByTestId("review-origin").fill("Google");
  await dialog.getByTestId("suggestion-google-replacement").waitFor();
  await dialog.getByTestId("review-origin").press("ArrowDown");
  await dialog.getByTestId("review-origin").press("Enter");
  await save();
  let q = await read();
  assert.equal(q.finalReview!.endpointIdentities.fromBranchId, null);
  assert.equal(q.finalReview!.endpointIdentities.fromPlaceId, "google-replacement");
  assert.equal(q.finalReview!.endpointIdentities.toBranchId, b.id);
  assert.deepEqual(q.finalReview!.details, notes, "address-only save never writes draft notes");
  assert.equal(await page.getByLabel("Origin access", { exact: true }).inputValue(), "New origin: 25 m loading distance, elevator");
  await page.getByLabel("Destination access", { exact: true }).fill("New destination: stairs, floor 3");
  await page.getByTestId("guided-review-content-route").getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByTestId("guided-review-content-route").getByRole("button", { name: "Save changes", exact: true }).waitFor({ state: "hidden" });
  await page.reload(); await openStep("route");
  await page.getByText("New origin: 25 m loading distance, elevator", { exact: true }).waitFor();
  await page.getByText("New destination: stairs, floor 3", { exact: true }).waitFor();
  // Browse the official directory using keyboard selection, save and reopen.
  await adjust();
  await dialog.getByTestId("review-origin").fill("");
  await dialog.getByTestId(`branch-suggestion-${a.id}`).waitFor();
  await dialog.getByTestId("review-origin").press("ArrowDown");
  await dialog.getByTestId("review-origin").press("Enter");
  await save();
  await page.reload(); await openStep("route");
  await page.getByTestId("review-origin-summary").getByText(`U-Storage · ${a.name}`, { exact: true }).waitFor();
  await page.getByTestId("review-destination-summary").getByText(`U-Storage · ${b.name}`, { exact: true }).waitFor();
  q = await read();
  assert.equal(q.finalReview!.endpointIdentities.fromBranchId, a.id);
  assert.equal(q.finalReview!.endpointIdentities.fromPlaceId, a.googlePlaceId);
  // Retained snapshots remain usable when directory browsing is unavailable.
  directoryUnavailable = true;
  await page.reload(); await openStep("route"); await adjust();
  await dialog.getByText(a.name, { exact: false }).waitFor();
  await dialog.getByText(b.name, { exact: false }).waitFor();
  await save();
  assert.equal((await read()).quoteReviewVersion, q.quoteReviewVersion, "unavailable directory cannot turn an unchanged save into a route edit");
  await page.getByRole("button", { name: "Edit origin and destination access notes" }).click();
  await page.getByLabel("Origin access", { exact: true }).fill("Cancelled note");
  await page.getByRole("button", { name: "Cancel access notes editing" }).click();
  assert.deepEqual((await read()).finalReview!.details, q.finalReview!.details);
  await page.getByText("New origin: 25 m loading distance, elevator", { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
}
