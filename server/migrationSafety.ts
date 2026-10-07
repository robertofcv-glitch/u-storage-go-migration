/** Leave enabled until the destination is ready for the coordinated cutover. */
export const migrationMode = process.env.MIGRATION_MODE === "true";

export function assertOutboundAllowed(service: string): void {
  if (migrationMode) {
    throw new Error(`${service} is disabled while MIGRATION_MODE=true`);
  }
}
