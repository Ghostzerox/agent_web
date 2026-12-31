import { z } from "zod";

export const modelCapabilitiesSchema = z.object({
  jsonMode: z.boolean().default(false), includeUsage: z.boolean().default(false),
  thinking: z.enum(["default", "off"]).default("default"),
}).strict();
export type ModelCapabilities = z.infer<typeof modelCapabilitiesSchema>;
export const modelProfileInputSchema = z.object({
  name: z.string().trim().min(1).max(100), provider: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/u),
  baseUrl: z.url().max(2048), model: z.string().trim().min(1).max(200),
  authMode: z.enum(["none", "bearer"]), apiKey: z.string().trim().min(8).max(10000).optional(),
  capabilities: modelCapabilitiesSchema, enabled: z.boolean().default(true),
}).strict();
export type ModelProfileInput = z.infer<typeof modelProfileInputSchema>;
export type ModelProfileSummary = { id: string; name: string; provider: string; model: string; enabled: boolean; version: number; capabilities: ModelCapabilities };
export type ChatModelChoice = { profiles: ModelProfileSummary[]; selectedProfileId: string | null; selectionVersion: number };

export class ModelProfileError extends Error {
  constructor(readonly code: "MODEL_PROFILE_NOT_FOUND" | "MODEL_SELECTION_CONFLICT" | "MODEL_PROFILE_INVALID", message: string) { super(message); this.name = "ModelProfileError"; }
}
