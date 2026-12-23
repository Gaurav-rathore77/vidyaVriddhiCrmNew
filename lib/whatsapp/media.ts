export type WhatsAppMediaKind = "image" | "document" | "audio" | "video";

export type ValidatedWhatsAppMedia = {
  kind: WhatsAppMediaKind;
  mimeType: string;
  size: number;
  fileName: string;
  extension: string;
};

const MB = 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "video/3gpp": "3gp",
  "video/mp4": "mp4",
};

const RULES: Record<string, { kind: WhatsAppMediaKind; maxBytes: number }> = Object.fromEntries(
  Object.keys(EXTENSIONS).map((mime) => {
    if (mime.startsWith("image/")) return [mime, { kind: "image", maxBytes: 5 * MB }];
    if (mime.startsWith("audio/")) return [mime, { kind: "audio", maxBytes: 16 * MB }];
    if (mime.startsWith("video/")) return [mime, { kind: "video", maxBytes: 16 * MB }];
    return [mime, { kind: "document", maxBytes: 100 * MB }];
  }),
);

export class WhatsAppMediaError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "WhatsAppMediaError";
  }
}

export function normalizeMimeType(value: string): string {
  return value.split(";")[0].trim().toLowerCase();
}

export function extensionForMime(mimeType: string): string {
  return EXTENSIONS[normalizeMimeType(mimeType)] ?? "bin";
}

export function sanitizeFileName(name: string, fallbackExtension = "bin"): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .normalize("NFKD")
    .replace(/[^\w.\- ]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, 120);
  const safe = cleaned || "media";
  return /\.[a-z0-9]{1,8}$/i.test(safe) ? safe : `${safe}.${fallbackExtension}`;
}

type MagicFamily =
  | "jpeg" | "png" | "webp" | "pdf" | "text" | "zip" | "ole"
  | "ogg" | "mp3" | "aac" | "amr" | "m4a" | "mp4" | "3gp" | "unknown";

function hasPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

function sniffMagic(bytes: Uint8Array): MagicFamily {
  if (hasPrefix(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (ascii(bytes, 0, 4) === "%PDF") return "pdf";
  if (hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04])) return "zip";
  if (hasPrefix(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return "ole";
  if (ascii(bytes, 0, 4) === "OggS") return "ogg";
  if (ascii(bytes, 0, 5) === "#!AMR") return "amr";
  if (ascii(bytes, 0, 3) === "ID3") return "mp3";
  if (bytes[0] === 0xff && [0xf2, 0xf3, 0xfb, 0xf4].includes(bytes[1] ?? -1)) return "mp3";
  if (bytes[0] === 0xff && [0xf1, 0xf9].includes(bytes[1] ?? -1)) return "aac";
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (brand.startsWith("3gp") || brand.startsWith("3g2")) return "3gp";
    if (brand === "M4A " || brand === "M4B ") return "m4a";
    return "mp4";
  }
  const sample = bytes.slice(0, Math.min(bytes.length, 1024));
  const looksText = sample.length > 0
    && !sample.includes(0)
    && sample.every((value) => value === 9 || value === 10 || value === 13 || (value >= 32 && value <= 126) || value >= 128);
  if (looksText) return "text";
  return "unknown";
}

function magicMatches(mimeType: string, family: MagicFamily): boolean {
  if (mimeType === "text/plain") return family === "text" || family === "unknown";
  switch (mimeType) {
    case "image/jpeg": return family === "jpeg";
    case "image/png": return family === "png";
    case "image/webp": return family === "webp";
    case "application/pdf": return family === "pdf";
    case "application/msword":
    case "application/vnd.ms-excel":
    case "application/vnd.ms-powerpoint": return family === "ole";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation": return family === "zip";
    case "audio/ogg":
    case "audio/opus": return family === "ogg";
    case "audio/mpeg": return family === "mp3";
    case "audio/aac": return family === "aac";
    case "audio/amr": return family === "amr";
    case "audio/mp4": return family === "m4a" || family === "mp4";
    case "video/mp4": return family === "mp4" || family === "m4a";
    case "video/3gpp": return family === "3gp";
    default: return false;
  }
}

/**
 * Validates both the declared MIME type and the file signature. The browser
 * value is never trusted on its own.
 */
export function validateOutgoingMedia(input: {
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
}): ValidatedWhatsAppMedia {
  const mimeType = normalizeMimeType(input.mimeType);
  const rule = RULES[mimeType];
  if (!rule) {
    throw new WhatsAppMediaError(
      "UNSUPPORTED_MEDIA_TYPE",
      `Unsupported media type "${mimeType || "unknown"}". Use an image, supported document, audio or video file.`,
    );
  }
  if (input.bytes.length === 0) {
    throw new WhatsAppMediaError("EMPTY_MEDIA", "The selected file is empty.");
  }
  if (input.bytes.length > rule.maxBytes) {
    throw new WhatsAppMediaError(
      "MEDIA_TOO_LARGE",
      `The file is too large for ${rule.kind} media. Maximum size is ${Math.round(rule.maxBytes / (1024 * 1024))} MB.`,
    );
  }

  const family = sniffMagic(input.bytes);
  if (!magicMatches(mimeType, family)) {
    throw new WhatsAppMediaError(
      "MEDIA_TYPE_MISMATCH",
      "The file contents do not match its declared MIME type.",
    );
  }

  return {
    kind: rule.kind,
    mimeType,
    size: input.bytes.length,
    fileName: sanitizeFileName(input.fileName, extensionForMime(mimeType)),
    extension: extensionForMime(mimeType),
  };
}

export function isSupportedMediaMimeType(mimeType: string): boolean {
  return normalizeMimeType(mimeType) in RULES;
}
