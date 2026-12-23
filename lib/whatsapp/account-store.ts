// Server-only account repository. Access tokens are decrypted by the service.
import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptAccessToken } from "@/lib/whatsapp/crypto";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { getWhatsAppConfig } from "@/lib/whatsapp/config";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import type {
  StoredWhatsAppAccount,
  WhatsAppAccountConnectionStatus,
} from "@/lib/whatsapp/types";

type WhatsAppAccountRow = {
  id: string;
  organization_id: string;
  business_account_id: string;
  phone_number_id: string;
  display_phone_number: string;
  verified_name: string | null;
  connection_status: WhatsAppAccountConnectionStatus;
  token_expires_at: string | null;
  access_token_ciphertext: string | null;
  access_token_iv: string | null;
  access_token_tag: string | null;
  token_key_version: number;
};

export interface WhatsAppAccountRepository {
  findById(organizationId: string, accountId: string): Promise<StoredWhatsAppAccount | null>;
  findByPhoneNumberId(phoneNumberId: string): Promise<StoredWhatsAppAccount | null>;
  updateConnectionStatus(
    organizationId: string,
    accountId: string,
    status: WhatsAppAccountConnectionStatus,
  ): Promise<void>;
}

const ACCOUNT_COLUMNS = [
  "id",
  "organization_id",
  "business_account_id",
  "phone_number_id",
  "display_phone_number",
  "verified_name",
  "connection_status",
  "token_expires_at",
  "access_token_ciphertext",
  "access_token_iv",
  "access_token_tag",
  "token_key_version",
].join(",");

function mapRow(row: WhatsAppAccountRow): StoredWhatsAppAccount {
  return {
    id: row.id,
    organizationId: row.organization_id,
    businessAccountId: row.business_account_id,
    phoneNumberId: row.phone_number_id,
    displayPhoneNumber: row.display_phone_number,
    verifiedName: row.verified_name,
    connectionStatus: row.connection_status,
    tokenExpiresAt: row.token_expires_at,
    accessTokenCiphertext: row.access_token_ciphertext,
    accessTokenIv: row.access_token_iv,
    accessTokenTag: row.access_token_tag,
    tokenKeyVersion: row.token_key_version,
  };
}

export class SupabaseWhatsAppAccountStore implements WhatsAppAccountRepository {
  constructor(
    private readonly supabase: SupabaseClient = createWhatsAppAdminClient(),
    private readonly encryptionKey?: Buffer,
  ) {}

  async findById(organizationId: string, accountId: string): Promise<StoredWhatsAppAccount | null> {
    const { data, error } = await this.supabase
      .from("whatsapp_accounts")
      .select(ACCOUNT_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("id", accountId)
      .maybeSingle<WhatsAppAccountRow>();
    if (error) {
      throw new WhatsAppApiError("Could not load the WhatsApp account.", {
        code: "ACCOUNT_LOOKUP_FAILED",
        cause: error,
      });
    }
    return data ? mapRow(data) : null;
  }

  async findByPhoneNumberId(phoneNumberId: string): Promise<StoredWhatsAppAccount | null> {
    const { data, error } = await this.supabase
      .from("whatsapp_accounts")
      .select(ACCOUNT_COLUMNS)
      .eq("phone_number_id", phoneNumberId)
      .maybeSingle<WhatsAppAccountRow>();
    if (error) {
      throw new WhatsAppApiError("Could not resolve the WhatsApp account for this phone number.", {
        code: "ACCOUNT_LOOKUP_FAILED",
        cause: error,
      });
    }
    return data ? mapRow(data) : null;
  }

  async updateConnectionStatus(
    organizationId: string,
    accountId: string,
    status: WhatsAppAccountConnectionStatus,
  ): Promise<void> {
    const { error } = await this.supabase
      .from("whatsapp_accounts")
      .update({ connection_status: status })
      .eq("organization_id", organizationId)
      .eq("id", accountId);
    if (error) {
      throw new WhatsAppApiError("Could not update the WhatsApp account status.", {
        code: "ACCOUNT_UPDATE_FAILED",
        cause: error,
      });
    }
  }

  /**
   * Saves a Meta-verified WABA/phone connection for the authenticated tenant.
   * Never accepts a phone_number_id from another organization.
   */
  async connectAccount(input: {
    organizationId: string;
    businessAccountId: string;
    phoneNumberId: string;
    displayPhoneNumber: string;
    verifiedName: string | null;
    accessToken: string;
    expiresAt?: string | null;
    createdBy: string;
    connectionStatus: WhatsAppAccountConnectionStatus;
  }): Promise<{ id: string }> {
    const key = this.encryptionKey ?? getWhatsAppConfig().credentialEncryptionKey;
    const keyVersion = getWhatsAppConfig().credentialKeyVersion;
    const encrypted = encryptAccessToken(input.accessToken, key, keyVersion);

    const { data: existing, error: lookupError } = await this.supabase
      .from("whatsapp_accounts")
      .select("id, organization_id")
      .eq("phone_number_id", input.phoneNumberId)
      .maybeSingle<{ id: string; organization_id: string }>();
    if (lookupError) {
      throw new WhatsAppApiError("Could not verify the WhatsApp phone number.", {
        code: "ACCOUNT_LOOKUP_FAILED",
        cause: lookupError,
      });
    }
    if (existing && existing.organization_id !== input.organizationId) {
      throw new WhatsAppApiError(
        "This WhatsApp phone number is already connected to another workspace.",
        { code: "PHONE_NUMBER_ALREADY_CONNECTED", httpStatus: 409 },
      );
    }

    const values = {
      organization_id: input.organizationId,
      business_account_id: input.businessAccountId,
      phone_number_id: input.phoneNumberId,
      display_phone_number: input.displayPhoneNumber,
      verified_name: input.verifiedName,
      access_token_ciphertext: encrypted.ciphertext,
      access_token_iv: encrypted.iv,
      access_token_tag: encrypted.tag,
      token_key_version: encrypted.keyVersion,
      token_expires_at: input.expiresAt ?? null,
      connection_status: input.connectionStatus,
    };

    if (existing) {
      const { data, error } = await this.supabase
        .from("whatsapp_accounts")
        .update(values)
        .eq("id", existing.id)
        .eq("organization_id", input.organizationId)
        .select("id")
        .single<{ id: string }>();
      if (error) {
        throw new WhatsAppApiError("Could not update the WhatsApp connection.", {
          code: "ACCOUNT_UPDATE_FAILED",
          cause: error,
        });
      }
      return { id: data.id };
    }

    const { data, error } = await this.supabase
      .from("whatsapp_accounts")
      .insert({ ...values, created_by: input.createdBy })
      .select("id")
      .single<{ id: string }>();
    if (error) {
      if (error.code === "23505") {
        throw new WhatsAppApiError(
          "This WhatsApp phone number is already connected to another workspace.",
          { code: "PHONE_NUMBER_ALREADY_CONNECTED", httpStatus: 409 },
        );
      }
      throw new WhatsAppApiError("Could not save the WhatsApp connection.", {
        code: "ACCOUNT_SAVE_FAILED",
        cause: error,
      });
    }
    return { id: data.id };
  }

  /**
   * Encrypts and stores a Meta access token. Only call this from a trusted
   * server-side onboarding flow after the tenant has been authenticated.
   */
  async saveAccessToken(input: {
    organizationId: string;
    accountId: string;
    accessToken: string;
    expiresAt?: string | null;
    keyVersion?: number;
  }): Promise<void> {
    const key = this.encryptionKey ?? getWhatsAppConfig().credentialEncryptionKey;
    const keyVersion = input.keyVersion ?? getWhatsAppConfig().credentialKeyVersion;
    const encrypted = encryptAccessToken(input.accessToken, key, keyVersion);
    const { error } = await this.supabase
      .from("whatsapp_accounts")
      .update({
        access_token_ciphertext: encrypted.ciphertext,
        access_token_iv: encrypted.iv,
        access_token_tag: encrypted.tag,
        token_key_version: encrypted.keyVersion,
        token_expires_at: input.expiresAt ?? null,
        connection_status: "pending",
      })
      .eq("organization_id", input.organizationId)
      .eq("id", input.accountId);
    if (error) {
      throw new WhatsAppApiError("Could not save the encrypted WhatsApp access token.", {
        code: "TOKEN_SAVE_FAILED",
        cause: error,
      });
    }
  }
}
