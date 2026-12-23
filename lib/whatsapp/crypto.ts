// Server-only cryptography helpers. Never import this module from the browser.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type EncryptedAccessToken = {
  ciphertext: string;
  iv: string;
  tag: string;
  keyVersion: number;
};

function assertKey(key: Buffer) {
  if (key.length !== 32) {
    throw new WhatsAppApiError("The WhatsApp credential encryption key must be 32 bytes.", {
      code: "INVALID_ENCRYPTION_KEY",
    });
  }
}

/** AES-256-GCM. The plaintext token never leaves this function's caller. */
export function encryptAccessToken(
  accessToken: string,
  key: Buffer,
  keyVersion = 1,
): EncryptedAccessToken {
  assertKey(key);
  if (!accessToken) {
    throw new WhatsAppApiError("Cannot encrypt an empty WhatsApp access token.", {
      code: "EMPTY_ACCESS_TOKEN",
    });
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(accessToken, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    keyVersion,
  };
}

export function decryptAccessToken(
  encrypted: Pick<EncryptedAccessToken, "ciphertext" | "iv" | "tag">,
  key: Buffer,
): string {
  assertKey(key);
  const iv = Buffer.from(encrypted.iv, "base64");
  const tag = Buffer.from(encrypted.tag, "base64");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new WhatsAppApiError("Stored WhatsApp token encryption metadata is invalid.", {
      code: "INVALID_TOKEN_ENCRYPTION",
    });
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    throw new WhatsAppApiError(
      "Could not decrypt the WhatsApp access token. The encryption key may have changed.",
      { code: "TOKEN_DECRYPTION_FAILED", cause: error },
    );
  }
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hmacSha256Hex(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

/** Compares arbitrary strings without leaking a useful timing signal. */
export function timingSafeEqualText(left: string, right: string): boolean {
  const leftDigest = createHash("sha256").update(left).digest();
  const rightDigest = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}
