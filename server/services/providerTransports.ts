/** Narrow transport contracts permit synthetic checks without provider credentials. */
export async function deliverGmailRaw(
  client: { users: { messages: { send(input: { userId: string; requestBody: { raw: string } }, options?: { timeout: number; retry: boolean }): Promise<{ data: { id?: string | null } }> } } },
  raw: string,
): Promise<string> {
  const response = await client.users.messages.send({ userId: "me", requestBody: { raw } }, { timeout: 10_000, retry: false });
  if (!response.data.id) throw new Error("Gmail did not confirm message acceptance");
  return response.data.id;
}

export async function deliverTwilioMessage(
  client: { messages: { create(input: any): Promise<{ sid: string; status: string }> } },
  input: { from: string; to: string; body?: string; contentSid?: string; contentVariables?: string },
): Promise<{ sid: string; status: string }> {
  const response = await client.messages.create(input);
  if (!response.sid || ["failed", "undelivered", "canceled"].includes(response.status)) {
    throw new Error("WhatsApp provider did not accept the message");
  }
  return { sid: response.sid, status: response.status };
}

export async function probeStripeProducts(client: {
  products: { list(input: { limit: number }): Promise<{ data: unknown[] }> };
}): Promise<void> {
  const response = await client.products.list({ limit: 1 });
  if (!Array.isArray(response.data)) throw new Error("Stripe returned an invalid diagnostic response");
}
