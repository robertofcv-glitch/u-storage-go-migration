import { asc, eq, getTableColumns, getTableName, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { moverProfiles, quotes, sourcingCommitments, sourcingRounds, quoteInvitations, quoteBids,
  dispatchAssignments, operationalServices, quoteOfferRevisions, quoteFinalOfferStates } from "@shared/schema";
import { MOVER_WORK_GROUPS, type MoverWork, type MoverWorkItem } from "@shared/moverWork";
import { terminalPartnerJob } from "@shared/partnerJobs";
import { serviceLifecycleForRecord } from "@shared/serviceLifecycle";
import { inspectPartnerEligibility, PartnerParticipationError } from "./partnerParticipation";
import { sourcingHash, sourcingJob, sourcingIssue, SourcingError } from "./quoteSourcing";

/** A read-only projection of existing identities, never a booking or winner
 * authority. A repeatable snapshot keeps group counts and links consistent. */
export async function moverWork(companyId: string, internal = false): Promise<MoverWork> {
  return db.transaction(async tx => {
    const profile = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, companyId) });
    if (!profile) throw new SourcingError("Mover not found", 404);
    // Reading retained evidence never requires a launch grant or write guards.
    // Missing columns are unavailable, not fabricated empty work.
    const tables = [sourcingCommitments, sourcingRounds, quoteInvitations, quoteBids];
    const columns = await tx.execute(sql`SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema='public'`);
    const available = new Set(columns.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
    if (tables.some(table => Object.values(getTableColumns(table)).some(column =>
      !available.has(`${getTableName(table)}.${column.name}`))))
      throw new SourcingError("Unified work could not be verified: sourcing read schema unavailable", 503);
    const eligibility: MoverWork["eligibility"] = { directAllocation: false, bidding: false, issues: [] };
    for (const method of ["directAllocation", "bidding"] as const) {
      try { await inspectPartnerEligibility(companyId, method, tx); eligibility[method] = true; }
      catch (error) {
        if (!(error instanceof PartnerParticipationError) || error.code !== "PARTNER_INELIGIBLE") throw error;
        eligibility.issues.push(`${method}: ${error.message}`);
      }
    }
    const commitments = await tx.select().from(sourcingCommitments)
      .where(eq(sourcingCommitments.moverProfileId, companyId)).orderBy(asc(sourcingCommitments.createdAt));
    const invitations = await tx.select().from(quoteInvitations)
      .where(eq(quoteInvitations.moverProfileId, companyId)).orderBy(asc(quoteInvitations.createdAt));
    const assignments = await tx.select().from(dispatchAssignments)
      .where(eq(dispatchAssignments.moverProfileId, companyId)).orderBy(asc(dispatchAssignments.createdAt));
    const bids = await tx.select().from(quoteBids).where(eq(quoteBids.moverProfileId, companyId));
    const quoteIds = [...new Set([...commitments, ...invitations, ...assignments, ...bids].map(r => r.quoteId))];
    const quoteRows = quoteIds.length ? await tx.select().from(quotes).where(inArray(quotes.id, quoteIds)) : [];
    const quoteById = new Map(quoteRows.map(q => [q.id, q]));
    const rounds = quoteIds.length ? await tx.select().from(sourcingRounds).where(inArray(sourcingRounds.quoteId, quoteIds)) : [];
    const services = quoteIds.length ? await tx.select().from(operationalServices)
      .where(inArray(operationalServices.quoteId, quoteIds)) : [];
    // A paid unassigned service belongs to this Mover only through the frozen
    // customer offer's exact commitment, not a mutable quote winner field.
    const offers = quoteIds.length ? await tx.select({ offer: quoteOfferRevisions, state: quoteFinalOfferStates })
      .from(quoteOfferRevisions).innerJoin(quoteFinalOfferStates, eq(quoteFinalOfferStates.offerRevisionId, quoteOfferRevisions.id))
      .where(inArray(quoteOfferRevisions.quoteId, quoteIds)) : [];
    const items: MoverWorkItem[] = [];
    const coveredCommitments = new Set<string>(), coveredAssignments = new Set<string>();
    const base = (quoteId: string): Pick<MoverWorkItem, "quoteId" | "folio" | "selected" | "sourcingAccepted" | "paidBooking" | "assignmentStatus" | "method" | "issue"> => ({
      quoteId, folio: quoteById.get(quoteId)?.quoteNumber || quoteId.slice(0, 8), selected: false,
      sourcingAccepted: false, paidBooking: false, assignmentStatus: null, method: null, issue: null,
    });
    const link = (row: MoverWorkItem) => internal
      ? row.serviceId ? `/admin/dashboard/services/${encodeURIComponent(row.serviceId)}` : `/admin/dashboard/quotes/${encodeURIComponent(row.quoteId)}`
      : row.serviceId && (row.assignmentStatus === "accepted" || row.group === "history" && row.assignmentStatus === "cancelled")
        ? `/mover/dashboard/jobs/${encodeURIComponent(row.serviceId)}`
      : row.kind === "invitation" ? `/mover/dashboard/jobs?invitationId=${encodeURIComponent(row.invitationId!)}`
      : row.kind === "assignment" ? `/mover/dashboard/jobs?assignmentId=${encodeURIComponent(row.assignmentId!)}`
      : `/mover/dashboard/jobs?commitmentId=${encodeURIComponent(row.commitmentId || row.id)}`;
    const commitmentFacts = (c: typeof commitments[number] | undefined) => ({
      selected: !!c?.current && !["cancelled", "declined"].includes(c.status),
      sourcingAccepted: c?.status === "accepted", method: c?.method || null,
      ...(c ? { commitmentId: c.id } : {}),
    });
    const issueFor = async (c: typeof commitments[number]) => {
      const q = quoteById.get(c.quoteId);
      if (!q) throw new SourcingError("Linked quote could not be verified", 503);
      return !c.current ? "superseded" : await sourcingIssue(tx, q, c, true);
    };
    for (const s of services) {
      const a = assignments.find(a => a.id === s.assignmentId);
      const frozen = offers.find(o => o.offer.id === (s.snapshot as any)?.commercialTerms?.offerRevisionId);
      const frozenId = (frozen?.offer.snapshot as any)?.sourcingCommitmentId;
      const c = commitments.find(c => c.id === (a?.sourcingCommitmentId || frozenId));
      // An assignment to a successor Mover retires old-company service access.
      if (s.assignmentId && !a || !a && !c) continue;
      const q = quoteById.get(s.quoteId)!;
      if (!terminalPartnerJob(s.stage) && q.commercialStage !== "confirmed") continue;
      const terminal = terminalPartnerJob(s.stage);
      const stage = serviceLifecycleForRecord(s).stage;
      const eligible = eligibility[c?.method === "bidding" ? "bidding" : "directAllocation"];
      const row: MoverWorkItem = {
        ...base(s.quoteId), ...commitmentFacts(c), id: s.id, kind: "service",
        group: terminal ? "history" : ["en_route", "in_progress"].includes(stage || "") || ["on_hold", "exception"].includes(s.stage) ? "in_progress" : "upcoming",
        status: s.stage, serviceId: s.id, assignmentId: a?.id || null, assignmentStatus: a?.status || null,
        paidBooking: q.commercialStage === "confirmed" || !!q.commercialConfirmedAt,
        issue: !terminal && !eligible ? "partner_ineligible" : !terminal && (!a || a.status !== "accepted") ? "pending_operations" : null,
        resolution: terminal ? "read_only" : !eligible || !a || a.status !== "accepted" ? "operations_review" : "service_detail", href: "",
      };
      // A pending assignment still needs its separate authorized response.
      if (!terminal && a?.status === "proposed" && eligible) row.resolution = "respond_assignment";
      row.href = row.resolution === "respond_assignment" && !internal
        ? `/mover/dashboard/jobs?assignmentId=${encodeURIComponent(a!.id)}` : link(row);
      items.push(row);
      if (a) coveredAssignments.add(a.id);
      if (c) coveredCommitments.add(c.id);
    }
    for (const a of assignments.filter(a => !coveredAssignments.has(a.id))) {
      const c = commitments.find(c => c.id === a.sourcingCommitmentId);
      const terminal = !["proposed", "accepted"].includes(a.status);
      const eligible = eligibility[c?.method === "bidding" ? "bidding" : "directAllocation"];
      const row: MoverWorkItem = { ...base(a.quoteId), ...commitmentFacts(c), id: a.id, kind: "assignment",
        group: terminal ? "history" : "upcoming", status: a.status, assignmentId: a.id, assignmentStatus: a.status,
        issue: terminal ? null : !eligible ? "partner_ineligible" : c ? await issueFor(c) : null,
        resolution: terminal ? "read_only" : !eligible ? "operations_review" : a.status === "proposed" ? "respond_assignment" : "operations_review", href: "" };
      row.href = link(row); items.push(row); if (c && !terminal) coveredCommitments.add(c.id);
    }
    for (const c of commitments.filter(c => !coveredCommitments.has(c.id))) {
      const sourceIssue = await issueFor(c);
      const issue = sourceIssue || (c.current && c.status === "accepted" &&
        assignments.some(a => a.sourcingCommitmentId === c.id && ["declined", "cancelled"].includes(a.status))
          ? "assignment_resolution_required" : null);
      const terminal = !c.current || ["cancelled", "declined"].includes(c.status);
      const protectedOffer = offers.some(o => (o.offer.snapshot as any)?.sourcingCommitmentId === c.id &&
        (!!o.state.acceptedAt || ["sending", "review", "accepted"].includes(o.state.deliveryState)));
      const row: MoverWorkItem = { ...base(c.quoteId), ...commitmentFacts(c), id: c.id, kind: "commitment",
        group: terminal ? "history" : c.status === "accepted" ? "upcoming" : c.method === "bidding" ? "bidding" : "direct",
        status: c.status, issue, resolution: terminal ? "read_only" : c.status === "accepted" || protectedOffer ? "operations_review"
          : issue ? "commercial_review" : "respond_proposal", href: "" };
      row.href = link(row); items.push(row);
    }
    for (const i of invitations) {
      const r = rounds.find(r => r.id === i.roundId);
      const bid = bids.find(b => b.invitationId === i.id);
      // A modern selected invitation is represented by its exact commitment.
      if (r && commitments.some(c => c.roundId === r.id)) continue;
      const active = !!r?.current && r.status === "open" && r.deadline > new Date() &&
        !["withdrawn", "declined"].includes(i.status || "");
      const unresolved = !!r?.current && ["open", "closed"].includes(r.status) && !["withdrawn", "declined"].includes(i.status || "");
      const q = quoteById.get(i.quoteId);
      const issue = !r || !r.packet.proposedInterval || !r.packet.biddingTerms ? "legacy_evidence" : !eligibility.bidding ? "partner_ineligible"
        : q && r.jobHash !== sourcingHash(await sourcingJob(tx, q)) ? "job_changed"
        : bid?.validUntil && bid.validUntil <= new Date() ? "expired" : null;
      const row: MoverWorkItem = { ...base(i.quoteId), id: i.id, invitationId: i.id, bidId: bid?.id || null,
        kind: "invitation", group: unresolved ? "bidding" : "history",
        method: r ? "bidding" : "legacy", status: !r ? "legacy_read_only" : !r.current ? "switched_direct"
          : r.status === "open" && r.deadline <= new Date() ? "closed" : bid?.status || i.status || "invited",
        issue, selected: false, resolution: !r || !unresolved ? "read_only" : issue || !active ? "commercial_review" : "respond_bid", href: "" };
      row.href = !r && !internal ? "/mover/dashboard/quotes" : link(row); items.push(row);
    }
    for (const bid of bids.filter(b => !b.roundId && !items.some(i => i.bidId === b.id))) {
      items.push({ ...base(bid.quoteId), id: bid.id, kind: "bid", bidId: bid.id, group: "history",
        status: "legacy_read_only", method: "legacy", issue: "legacy_evidence", resolution: "read_only",
        href: internal ? `/admin/dashboard/quotes/${encodeURIComponent(bid.quoteId)}` : "/mover/dashboard/quotes" });
    }
    const counts = Object.fromEntries(MOVER_WORK_GROUPS.map(group => [group, items.filter(i => i.group === group).length])) as MoverWork["counts"];
    return { companyId, counts, items, eligibility, impact: items.filter(i => i.group !== "history" && !!i.issue),
      facts: { invitations: invitations.length,
        selectedCommitments: commitments.filter(c => c.current && !["cancelled", "declined"].includes(c.status)).length,
        acceptedCommitments: commitments.filter(c => c.current && c.status === "accepted").length,
        paidBookings: items.filter(i => i.kind === "service" && i.paidBooking).length,
        acceptedAssignments: assignments.filter(a => a.status === "accepted").length } };
  }, { isolationLevel: "repeatable read" });
}
