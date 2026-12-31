import { z } from "zod";

export const IMAGE_WORKFLOW_ID = "z-image-turbo-int8/v1";
export const IMAGE_STATUSES = ["queued", "submitting", "running", "storing", "succeeded", "failed", "cancelled", "submission_unknown", "attention_required"] as const;
export type ImageJobStatus = typeof IMAGE_STATUSES[number];
export const ACTIVE_IMAGE_STATUSES: ImageJobStatus[] = ["submitting", "running", "storing", "submission_unknown", "attention_required"];
export const imageRequestSchema = z.object({
  requestId: z.uuid(), conversationId: z.uuid(), parentMessageId: z.uuid().nullable(),
  prompt: z.string().trim().min(1).max(4000), width: z.number().int().min(512).max(2048).multipleOf(64).default(1024),
  height: z.number().int().min(512).max(2048).multipleOf(64).default(1024),
  seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(), confirmed: z.literal(true),
}).strict().refine((v) => v.width * v.height <= 2048 * 2048, "图片尺寸超过当前单图容量。");
export type ImageRequest = z.infer<typeof imageRequestSchema>;
export const imageBackendInputSchema = z.object({
  baseUrl: z.url().max(2048), authMode: z.enum(["none", "bearer"]), apiKey: z.string().trim().min(8).max(10000).optional(),
  enabled: z.boolean(), expectedVersion: z.number().int().nonnegative(),
}).strict();
export type ImageBackendSnapshot = { baseUrl: string; authMode: "none" | "bearer"; encryptedApiKey: string | null; enabled: boolean; workflowId: typeof IMAGE_WORKFLOW_ID };
export type ImageJobData = {
  prompt: string; width: number; height: number; seed: number; workflowId: typeof IMAGE_WORKFLOW_ID;
  model: string; workflowHash: string; error: string | null; errorStage: "submit" | "run" | "download" | "save" | null;
  submittedAt: string | null; completedAt: string | null; assetId: string | null;
  timings: { queueMs: number | null; generationMs: number | null; storageMs: number | null };
};
export type ImageJobView = { id: string; conversationId: string | null; parentMessageId: string | null; status: ImageJobStatus;
  version: number; createdAt: string; updatedAt: string; data: ImageJobData };
export class ImageError extends Error {
  constructor(readonly code: string, message: string, readonly status = 422) { super(message); this.name = "ImageError"; }
}
