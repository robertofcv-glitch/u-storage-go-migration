// Authored boundaries only. Never infer guard names from PostgreSQL messages.
export const assistedWriteStages = new Set([
  "assisted-authority", "assisted-allocation", "assisted-quote-insert",
  "assisted-intake-association", "assisted-start-audit",
]);
const failures = new WeakMap<object, string>();
export async function assistedWriteStage<T>(stage: string, work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (error && typeof error === "object" && assistedWriteStages.has(stage) && !failures.has(error))
      failures.set(error, stage);
    throw error;
  }
}
export function assistedWriteFailureStage(error: unknown) {
  return error && typeof error === "object" ? failures.get(error) : undefined;
}
