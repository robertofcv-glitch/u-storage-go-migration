import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { quotes } from "@shared/schema";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";
import { ensureQuoteAcquisitionGuard } from "./quoteAcquisitionGuardInstall";
import { quoteAcquisitionReady, readQuoteAcquisition, writeQuoteAcquisition } from "./services/quoteAcquisitionMetadata";
import { quoteAcquisitionUpdate } from "./services/quoteAttribution";

test.after(() => pool.end());

test("startup guard installer installs when absent, is a no-op when present, refuses drift and supports tagged submission", async () => {
  // Ensure the managed nullable columns exist, without the guard installed yet.
  await pool.query(await readFile("migrations/0102_quote_attribution_storage.sql", "utf8"));
  await pool.query("DROP TRIGGER IF EXISTS quote_acquisition_guard ON public.quotes");
  await pool.query("DROP FUNCTION IF EXISTS public.guard_quote_acquisition()");

  assert.equal(await quoteAcquisitionReady(db), false, "guard starts absent");

  // 1. First start installs the reviewed guard in one transaction.
  assert.equal(await ensureQuoteAcquisitionGuard(), "installed");
  assert.equal(await quoteAcquisitionReady(db), true);

  // 2. Second start is a no-op.
  assert.equal(await ensureQuoteAcquisitionGuard(), "ready");

  // 3. Concurrent starts serialize cleanly under advisory lock.
  await pool.query("DROP TRIGGER quote_acquisition_guard ON public.quotes");
  await pool.query("DROP FUNCTION public.guard_quote_acquisition()");
  const outcomes = await Promise.all([ensureQuoteAcquisitionGuard(), ensureQuoteAcquisitionGuard()]);
  assert.deepEqual([...outcomes].sort(), ["installed", "ready"]);
  assert.equal(await quoteAcquisitionReady(db), true);

  // 4. Drifted function properties stop without overwriting.
  await pool.query("ALTER FUNCTION public.guard_quote_acquisition() SECURITY DEFINER");
  assert.equal(await quoteAcquisitionReady(db), false);
  assert.equal(await ensureQuoteAcquisitionGuard(), "failed");
  assert.equal(
    (await pool.query("SELECT prosecdef FROM pg_proc WHERE oid='public.guard_quote_acquisition()'::regprocedure")).rows[0].prosecdef,
    true,
    "drifted function properties must not be overwritten",
  );
  await pool.query("ALTER FUNCTION public.guard_quote_acquisition() SECURITY INVOKER");
  assert.equal(await ensureQuoteAcquisitionGuard(), "ready");

  // 5. Drifted function body stops without overwriting.
  await pool.query("CREATE OR REPLACE FUNCTION public.guard_quote_acquisition() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
  assert.equal(await quoteAcquisitionReady(db), false);
  assert.equal(await ensureQuoteAcquisitionGuard(), "failed");
  assert.match(
    (await pool.query("SELECT prosrc FROM pg_proc WHERE oid='public.guard_quote_acquisition()'::regprocedure")).rows[0].prosrc,
    /RETURN NEW/,
    "drifted function body must not be overwritten",
  );
  await pool.query("DROP TRIGGER quote_acquisition_guard ON public.quotes");
  await pool.query("DROP FUNCTION public.guard_quote_acquisition()");
  assert.equal(await ensureQuoteAcquisitionGuard(), "installed");

  // 6. Disabled trigger stops without overwriting.
  await pool.query("ALTER TABLE public.quotes DISABLE TRIGGER quote_acquisition_guard");
  assert.equal(await quoteAcquisitionReady(db), false);
  assert.equal(await ensureQuoteAcquisitionGuard(), "failed");
  assert.equal(
    (await pool.query("SELECT tgenabled::text FROM pg_trigger WHERE tgrelid='public.quotes'::regclass AND tgname='quote_acquisition_guard'")).rows[0].tgenabled,
    "D",
    "disabled trigger must not be silently re-enabled",
  );
  await pool.query("ALTER TABLE public.quotes ENABLE TRIGGER quote_acquisition_guard");
  assert.equal(await ensureQuoteAcquisitionGuard(), "ready");

  // 7. Tagged arrival -> draft (campaign A) -> return (campaign B) -> submit -> frozen.
  const now = Date.now();
  const firstTouch = makeAcquisitionTouch({
    capturedAt: now - 60_000,
    landingPage: "/mudanza/reserva",
    utmSource: "u-storage",
    utmMedium: "email",
    utmCampaign: "piloto-dic",
    utmContent: "t1-a-ola1",
  }, now)!;
  const latestTouch = makeAcquisitionTouch({
    capturedAt: now - 10_000,
    landingPage: "/",
    utmSource: "u-storage",
    utmMedium: "email",
    utmCampaign: "piloto-dic",
    utmContent: "t1-b-ola2",
  }, now)!;

  const draftUpdate = await quoteAcquisitionUpdate(null, { acquisition: { version: 1, first: firstTouch } }, db);
  assert.ok(draftUpdate.acquisition, "detailed acquisition should be returned when guard is ready");

  const [created] = await db.insert(quotes).values({
    fromAddress: "Origen de prueba",
    toAddress: "Destino de prueba",
    homeSize: "small",
    serviceMode: "general_point_to_point",
    moveDate: new Date("2035-01-01"),
    isPartial: true,
    utmSource: draftUpdate.utmSource,
    utmMedium: draftUpdate.utmMedium,
    utmCampaign: draftUpdate.utmCampaign,
    utmContent: draftUpdate.utmContent,
    landingPage: draftUpdate.landingPage,
    referrerUrl: draftUpdate.referrerUrl,
  }).returning();

  await db.transaction(async tx => {
    await writeQuoteAcquisition(created.id, draftUpdate.acquisition, tx);
  });

  const afterDraft = await readQuoteAcquisition(created, db);
  assert.equal(afterDraft.acquisition?.first?.utmContent, "t1-a-ola1");
  assert.equal(afterDraft.acquisition?.latest, undefined);

  // Return via campaign B before submitting: first stays A, latest updates to B, then freezes on submit.
  const submitUpdate = await quoteAcquisitionUpdate(
    afterDraft,
    { acquisition: { version: 1, first: firstTouch, latest: latestTouch } },
    db,
  );
  await db.transaction(async tx => {
    await writeQuoteAcquisition(created.id, submitUpdate.acquisition, tx);
    await tx.update(quotes).set({ isPartial: false, commercialStage: "submitted_new" }).where(eq(quotes.id, created.id));
  });

  const submitted = await readQuoteAcquisition(
    (await db.select().from(quotes).where(eq(quotes.id, created.id)))[0],
    db,
  );
  assert.equal(submitted.acquisition?.first?.utmContent, "t1-a-ola1");
  assert.equal(submitted.acquisition?.latest?.utmContent, "t1-b-ola2");

  // Guard rejects any post-submission mutation of acquisition.
  await assert.rejects(
    pool.query("UPDATE quotes SET acquisition=$1::jsonb WHERE id=$2", [JSON.stringify({ version: 1, first: latestTouch }), created.id]),
    /Submitted acquisition evidence is immutable/,
  );

  // 8. Missing column fails cleanly without throwing so startup stays fail-closed.
  await pool.query("DROP TRIGGER quote_acquisition_guard ON public.quotes");
  await pool.query("DROP FUNCTION public.guard_quote_acquisition()");
  await pool.query("ALTER TABLE public.quotes DROP COLUMN acquisition");
  assert.equal(await ensureQuoteAcquisitionGuard(), "failed");
  assert.equal(await quoteAcquisitionReady(db), false);
});
