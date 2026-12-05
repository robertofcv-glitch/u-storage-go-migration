import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql, eq } from "drizzle-orm";
import { db, pool, persistWebsitePageView, closeWebsiteTelemetryDatabase } from "./db";
import { quotes, marketingPageViews } from "@shared/schema";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";
import { writeCampaignEvidence, campaignSessionHash } from "./services/campaignEvidence";
import { quoteAcquisitionReady } from "./services/quoteAcquisitionMetadata";
test("optional measurement commits with outcomes, freezes on submit, hashes joins and survives unavailable schema", async () => {
  const first = makeAcquisitionTouch({ capturedAt: Date.now(), landingPage: "/",
    utmSource: "u-storage.com.mx", utmMedium: "referral", utmCampaign: "reserva", utmContent: "gracias" })!;
  const evidence = { status: "recorded", session: { version: 1, id: "12345678-1234-4234-8234-123456789abc",
    startedAt: first.capturedAt, activeAt: first.capturedAt, first, last: first } };
  try {
    const [q] = await db.insert(quotes).values({
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      homeSize: "small", serviceMode: "general_point_to_point", moveDate: new Date("2035-01-01"), isPartial: true,
    }).returning();
    // Missing optional column does not roll back a genuine draft update.
    await db.transaction(async tx => {
      await writeCampaignEvidence(q.id, evidence, tx);
      await tx.update(quotes).set({ clientNotes: "Retained outcome" }).where(eq(quotes.id, q.id));
    });
    assert.equal((await db.select().from(quotes).where(eq(quotes.id, q.id)))[0].clientNotes, "Retained outcome");
    await db.execute(sql.raw(await readFile("migrations/0095_campaign_attribution.sql", "utf8")));
    // Separately reviewed unsupported-object preparation is tested only here,
    // never installed into a workspace or production by application startup.
    const installer = await readFile("migrations/reviewed/quote_acquisition_guard.sql", "utf8");
    const guardClient = await pool.connect();
    try {
      await guardClient.query(installer);
      await guardClient.query(installer);
      assert.equal(await quoteAcquisitionReady(), true);
      await guardClient.query("ALTER FUNCTION public.guard_quote_acquisition() SECURITY DEFINER");
      await assert.rejects(guardClient.query(installer), /drifted/);
      await guardClient.query("ROLLBACK");
      assert.equal((await guardClient.query("SELECT prosecdef FROM pg_proc WHERE oid='public.guard_quote_acquisition()'::regprocedure")).rows[0].prosecdef, true);
      await guardClient.query("ALTER FUNCTION public.guard_quote_acquisition() SECURITY INVOKER");
      await guardClient.query("ALTER TABLE quotes DISABLE TRIGGER quote_acquisition_guard");
      await assert.rejects(guardClient.query(installer), /drift/);
      await guardClient.query("ROLLBACK");
      assert.equal(await quoteAcquisitionReady(), false);
      await guardClient.query("ALTER TABLE quotes ENABLE TRIGGER quote_acquisition_guard");
    } finally { guardClient.release(); }
    await db.transaction(async tx => {
      await writeCampaignEvidence(q.id, evidence, tx, true);
      await writeCampaignEvidence(q.id, evidence, tx); // retry
    });
    const read = async () => (await db.execute(sql`SELECT campaign_evidence AS e FROM quotes WHERE id=${q.id}`)).rows[0].e as any;
    assert.equal((await read()).session.id, campaignSessionHash(evidence.session.id));
    assert.equal((await read()).environment, "preview");
    await db.transaction(tx => writeCampaignEvidence(q.id, {
      ...evidence, session: { ...evidence.session, first: { ...first, utmContent: "invented_first" } },
    }, tx));
    assert.equal((await read()).session.first.utmContent, "gracias", "Same-session first arrival is immutable");
    const [resumed] = await db.insert(quotes).values({
      fromAddress: "Synthetic resumed origin", toAddress: "Synthetic resumed destination",
      homeSize: "small", serviceMode: "general_point_to_point", isPartial: true,
    }).returning();
    const resumedFirst = { ...first, capturedAt: first.capturedAt + 2, utmContent: "menu_servicios" };
    const resumedEvidence = { status: "recorded", session: { ...evidence.session,
      id: "42345678-1234-4234-8234-123456789abc", startedAt: resumedFirst.capturedAt,
      activeAt: resumedFirst.capturedAt, first: resumedFirst, last: resumedFirst } };
    await db.transaction(async tx => {
      await writeCampaignEvidence(resumed.id, evidence, tx, true);
      await writeCampaignEvidence(resumed.id, resumedEvidence, tx);
    });
    const resumedStored = (await db.execute(sql`SELECT campaign_evidence AS e FROM quotes WHERE id=${resumed.id}`)).rows[0].e as any;
    assert.equal(resumedStored.session.id, campaignSessionHash(resumedEvidence.session.id));
    assert.equal(resumedStored.draftSession.id, campaignSessionHash(evidence.session.id));
    const later = { ...first, capturedAt: first.capturedAt + 1, utmContent: "mudanzas" };
    await db.transaction(async tx => {
      await writeCampaignEvidence(q.id, { ...evidence, session: { ...evidence.session,
        activeAt: later.capturedAt, last: later } }, tx);
      await tx.update(quotes).set({ isPartial: false, commercialStage: "submitted_new" }).where(eq(quotes.id, q.id));
    });
    const frozen = await read();
    await db.transaction(tx => writeCampaignEvidence(q.id, { status: "excluded" }, tx));
    assert.deepEqual(await read(), frozen);
    assert.equal(frozen.session.last.utmContent, "mudanzas");
    await persistWebsitePageView({ pagePath: "/", sessionId: evidence.session.id, campaignEvidence: evidence }, []);
    const [view] = await db.select().from(marketingPageViews);
    assert.equal(view.sessionId, frozen.session.id);
    assert.ok(!JSON.stringify(frozen).includes("Synthetic"));
    const count = (await db.select().from(marketingPageViews)).length;
    await persistWebsitePageView({ pagePath: "/", sessionId: evidence.session.id, campaignEvidence: evidence,
      contactEvent: "phone" }, []);
    assert.equal((await db.select().from(marketingPageViews)).length, count, "Contact clicks are not page views");
    assert.equal((await db.execute(sql`SELECT count(*)::int AS n FROM campaign_contact_events`)).rows[0].n, 1);
    await db.execute(sql`ALTER TABLE quotes DROP COLUMN campaign_evidence`);
    await db.transaction(async tx => {
      await writeCampaignEvidence(q.id, evidence, tx);
      await tx.update(quotes).set({ commercialStage: "confirmed" }).where(eq(quotes.id, q.id));
    });
    assert.equal((await db.select().from(quotes).where(eq(quotes.id, q.id)))[0].commercialStage, "confirmed");
  } finally { await closeWebsiteTelemetryDatabase(); await pool.end(); }
});
