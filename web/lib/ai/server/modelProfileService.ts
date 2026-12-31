import { getDatabase } from "@/lib/db/client";
import { createModelProfileRepository } from "@/lib/repositories/modelProfileRepository";
import { ModelProfileError } from "@/lib/ai/modelProfiles";
import { decryptApiKey } from "./credentialCipher";
import { resolveModelProviderConfig } from "./modelCredentialService";
import type { ModelProviderConfig } from "./modelConfig";

export async function resolveChatModelConfig(context?: { conversationId: string; modelProfileId: string | null }): Promise<ModelProviderConfig> {
  if (!context) return resolveModelProviderConfig();
  const repository = createModelProfileRepository(getDatabase()); const choice = await repository.selection(context.conversationId);
  if (choice.selectedProfileId !== context.modelProfileId) throw new ModelProfileError("MODEL_SELECTION_CONFLICT", "会话模型已在另一端改变，请重新选择；本次未调用模型。");
  if (!choice.selectedProfileId) return resolveModelProviderConfig();
  const row = await repository.get(choice.selectedProfileId);
  if (!row.enabled) throw new ModelProfileError("MODEL_PROFILE_NOT_FOUND", "所选本地模型已停用；不会自动切到云端。");
  return { apiKey: row.encryptedApiKey ? decryptApiKey(row.encryptedApiKey) : "", authMode: row.authMode,
    baseUrl: row.baseUrl, model: row.model, profileId: row.id, profileVersion: row.version, localGpu: true, capabilities: row.capabilities };
}

/** A truthful server-managed reference, not a network address in the client/export. */
export function modelConfigIdentity(config: Pick<ModelProviderConfig, "baseUrl" | "model" | "profileId" | "profileVersion">) {
  return { baseUrl: config.profileId ? `model-profile:${config.profileId}/v${config.profileVersion}` : config.baseUrl, model: config.model };
}
