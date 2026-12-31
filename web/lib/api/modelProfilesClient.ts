import { requestJson } from "./jsonRequest";
import type { ChatModelChoice, ModelProfileInput, ModelProfileSummary } from "@/lib/ai/modelProfiles";

export const listModelProfiles = () => requestJson<{ profiles: ModelProfileSummary[] }>("/api/v1/model/profiles");
export const getChatModelChoice = (conversationId: string) => requestJson<ChatModelChoice>(`/api/v1/model/profiles?conversationId=${encodeURIComponent(conversationId)}`);
export const setChatModelChoice = (conversationId: string, profileId: string | null, expectedVersion: number) => requestJson<Pick<ChatModelChoice, "selectedProfileId" | "selectionVersion">>("/api/v1/model/profiles/selection", { method: "PUT", body: JSON.stringify({ conversationId, profileId, expectedVersion }) });
export const saveModelProfile = (input: ModelProfileInput) => requestJson<ModelProfileSummary>("/api/v1/model/profiles", { method: "POST", body: JSON.stringify(input) });
export const testModelProfile = (input: ModelProfileInput) => requestJson<{ connected: boolean; modelAvailable: boolean }>("/api/v1/model/profiles/test", { method: "POST", body: JSON.stringify(input) });
