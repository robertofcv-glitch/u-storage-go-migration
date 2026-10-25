import { readdir } from "node:fs/promises";

/** The same deterministic manifest used by the supported db:migrate command. */
export async function migrationFilesInOrder(directory: string): Promise<string[]> {
  return (await readdir(directory)).filter(file => file.endsWith(".sql")).sort();
}
