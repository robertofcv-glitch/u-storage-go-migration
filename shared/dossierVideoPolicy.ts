/** Heavy media has its own streaming endpoint; never apply these to JSON uploads. */
export const DOSSIER_VIDEO_POLICY = {
  inputBytes: 250 * 1024 * 1024,
  outputBytes: 50 * 1024 * 1024,
  legacyBytes: 10 * 1024 * 1024,
  durationSeconds: 300,
  maxJobs: 2,
  reservedBytes: 600 * 1024 * 1024,
  processingMs: 180_000,
  receiveMs: 120_000,
  lifetimeMs: 15 * 60_000,
  profile: "mp4-h264-aac-720p30-v1",
} as const;
export type DossierVideoReadiness = {
  enabled: boolean; reason: string; inputBytes: number; outputBytes: number;
  legacyBytes: number; durationSeconds: number;
};
