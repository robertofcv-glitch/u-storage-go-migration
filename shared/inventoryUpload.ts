export type InventoryUploadKind = "image" | "audio" | "video" | "document";

export const INVENTORY_UPLOAD_EXTENSIONS = {
  image: [".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic"],
  audio: [".mp3", ".wav", ".m4a", ".ogg", ".webm", ".weba", ".aac", ".opus", ".flac"],
  video: [".mp4", ".mov", ".avi", ".mkv", ".webm"],
  document: [".csv", ".xlsx", ".pdf", ".docx", ".txt"],
} as const;

export const INVENTORY_UPLOAD_LIMIT_MB: Record<InventoryUploadKind, number> = {
  image: 10, document: 10, audio: 25, video: 25,
};

export function getInventoryUploadKind(fileName: string, mimeType = ""): InventoryUploadKind | null {
  const extension = "." + fileName.split(".").pop()?.toLowerCase();
  // WebM is a container for either voice notes or videos, not always audio.
  if (extension === ".webm") return mimeType.toLowerCase().startsWith("video/") ? "video" : "audio";
  if (extension === ".mp4" && mimeType.toLowerCase().startsWith("audio/")) return "audio";
  for (const kind of ["image", "audio", "video", "document"] as const) {
    if ((INVENTORY_UPLOAD_EXTENSIONS[kind] as readonly string[]).includes(extension)) return kind;
  }
  return null;
}
