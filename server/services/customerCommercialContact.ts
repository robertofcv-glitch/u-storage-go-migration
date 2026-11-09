import { eq, sql } from "drizzle-orm";
import { customerCommercialContacts, type User } from "@shared/schema";
import { db } from "../db";

/** Commercial use only. Never feed this projection to authentication/claim code. */
export async function commercialCustomerContact(user: User) {
  const capability = await db.execute(sql`select to_regclass('public.customer_commercial_contacts') is not null as ready`);
  if (!capability.rows[0]?.ready) return user;
  const contact = await db.query.customerCommercialContacts.findFirst({
    where: eq(customerCommercialContacts.userId, user.id),
  });
  return contact ? { ...user, fullName: contact.contactName, email: contact.contactEmail, phone: contact.contactPhone } : user;
}

export async function commercialCustomerContacts(rows: User[]) {
  const capability = await db.execute(sql`select to_regclass('public.customer_commercial_contacts') is not null as ready`);
  if (!capability.rows[0]?.ready) return rows;
  const contacts = new Map((await db.select().from(customerCommercialContacts)).map(row => [row.userId, row]));
  return rows.map(user => {
    const contact = contacts.get(user.id);
    return contact ? { ...user, fullName: contact.contactName, email: contact.contactEmail, phone: contact.contactPhone } : user;
  });
}
