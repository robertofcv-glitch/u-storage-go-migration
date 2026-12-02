import { sql } from "drizzle-orm";
import type { ContestData, Participant } from "@shared/contest";
import { contestFailure, requireContestAdmin } from "./contestStore";
import { contestSnapshots } from "@shared/contestSchema";
import { eq } from "drizzle-orm";
import { db } from "../db";

export type GenericRecipient = { id: string; userId: string; name: string; email: string };
type Staff = { id: string; name: string; email: string };
const normalized = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const callCenterLocals = new Set(["fcervantes", "ggarcia", "aaguilar", "ccarvajal"]);
const special = (user: Staff) => {
  const [local, domain] = user.email.toLowerCase().trim().split("@");
  if (domain !== "ustorage.com.mx") return null;
  const name = normalized(user.name);
  if (/\bjackie\b/.test(name) || /(^|[._-])jackie([._-]|$)/.test(local)) return "Jackie";
  if ((/\balfonso\b/.test(name) && /\bcuetara\b/.test(name)) ||
      (local.includes("alfonso") && local.includes("cuetara"))) return "Alfonso Cuétara";
  return null;
};
const knownBranch = (p: Participant) => p.contestId === "branches" && p.kind === "competitor" && p.userId &&
  !/por confirmar|sin asignar|unassigned|pending/i.test(p.teamName);

/** Audience selection never grants participation or changes frozen standings. */
export function selectGenericRecipients(staff: Staff[], participants: Participant[]) {
  const excluded = new Set(participants.filter(p => p.contestId === "call_center").map(p => p.userId).filter(Boolean));
  const branches = new Set(participants.filter(knownBranch).map(p => p.userId));
  const recipients: GenericRecipient[] = [];
  const specialMatches = new Map<string, Staff[]>();
  for (const person of staff) {
    const email = person.email.trim().toLowerCase(), [local, domain] = email.split("@");
    const override = special(person);
    if (override) specialMatches.set(override, [...(specialMatches.get(override) ?? []), person]);
    if (excluded.has(person.id) || callCenterLocals.has(local)) continue;
    const logistics = domain === "u-storagelogistics.com";
    const staffDomain = ["u-storage.com.mx", "ustorage.com.mx"].includes(domain);
    if (!logistics && !override && !(staffDomain && !branches.has(person.id))) continue;
    recipients.push({ id: `generic:${person.id}`, userId: person.id, name: person.name, email });
  }
  const warnings = ["Jackie", "Alfonso Cuétara"].flatMap(name => {
    const count = specialMatches.get(name)?.length ?? 0;
    return count === 1 ? [] : [count === 0
      ? `No se identificó una cuenta activa de personal para ${name} en @ustorage.com.mx; no se inventará un destinatario.`
      : `Hay varias cuentas de ${name} en @ustorage.com.mx; revisa los destinatarios antes de enviar.`];
  });
  return { recipients: recipients.sort((a, b) => a.name.localeCompare(b.name, "es")), warnings };
}

export async function genericAudience(tx: any, data: ContestData) {
  const staff = (await tx.execute(sql`select id,email,coalesce(nullif(trim(full_name),''),
    nullif(trim(concat_ws(' ',first_name,last_name)),''),'Sin nombre') as name from users where is_active=true
    and exists(select 1 from user_roles r where r.user_id=users.id and r.is_active=true and r.role not in ('client','mover'))`)).rows as Staff[];
  // Current explicit assignments can exclude a call-center account from an old photo too.
  const current = (await tx.execute(sql`select user_id as "userId",contest_id as "contestId",
    kind,team_name as "teamName" from contest_participants`)).rows as Participant[];
  const currentIds = new Set(current.map(p => p.userId).filter(Boolean));
  return selectGenericRecipients(staff, [...data.participants.filter(p => !currentIds.has(p.userId)), ...current]);
}

export async function readGenericAudience(actorId: string, snapshotId: string) {
  return db.transaction(async tx => {
    await requireContestAdmin(tx, actorId);
    const photo = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, snapshotId)))[0];
    if (!photo || photo.deletedAt) throw contestFailure(404, "La foto no está disponible.");
    return genericAudience(tx, photo.data as ContestData);
  });
}
