import { createHash, randomInt } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";
import { conversations, messages, imageJobs, imageAssets, imageBackendSettings, users } from "@/lib/db/schema";
import { LOCAL_USER_ID } from "./conversationRepository";
import { ImageError, IMAGE_WORKFLOW_ID, ACTIVE_IMAGE_STATUSES, imageBackendInputSchema, imageRequestSchema, type ImageJobData, type ImageJobView, type ImageBackendSnapshot } from "@/lib/images/contracts";
import { IMAGE_MODEL, WORKFLOW_HASH } from "@/lib/images/providers/comfyui";
import { normalizeLocalEndpoint } from "@/lib/ai/server/localEndpoint";
import { encryptApiKey } from "@/lib/ai/server/credentialCipher";

export type ImageJobRow = typeof imageJobs.$inferSelect;
export function imageJobView(row: ImageJobRow): ImageJobView {
  const { id, conversationId, parentMessageId, status, version, data } = row;
  return { id, conversationId, parentMessageId, status, version, data, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}
export function createImageJobRepository<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>) {
  const ownedJob = (id: string) => and(eq(imageJobs.id, id), eq(imageJobs.userId, LOCAL_USER_ID));
  const get = async (id: string) => { const [row] = await db.select().from(imageJobs).where(ownedJob(id));
    if (!row) throw new ImageError("IMAGE_JOB_NOT_FOUND", "图片任务不存在。", 404); return row; };
  const backend = async () => (await db.select().from(imageBackendSettings).where(eq(imageBackendSettings.userId, LOCAL_USER_ID)))[0] ?? null;
  return {
    get, backend,
    async saveBackend(raw: unknown) {
      const input = imageBackendInputSchema.parse(raw); const current = await backend();
      if ((current?.version ?? 0) !== input.expectedVersion) throw new ImageError("IMAGE_CONFIG_CONFLICT", "图片配置已更新，请重新读取。", 409);
      const encryptedApiKey = input.authMode === "none" ? null : input.apiKey ? encryptApiKey(input.apiKey) : current?.data.encryptedApiKey ?? null;
      if (input.authMode === "bearer" && !encryptedApiKey) throw new ImageError("IMAGE_CONFIG_INVALID", "鉴权服务需要API Key。");
      const data: ImageBackendSnapshot = { baseUrl: normalizeLocalEndpoint(input.baseUrl), authMode: input.authMode, encryptedApiKey, enabled: input.enabled, workflowId: IMAGE_WORKFLOW_ID };
      await db.insert(users).values({ id: LOCAL_USER_ID, displayName: "Local User" }).onConflictDoNothing();
      if (!current) {
        const [saved] = await db.insert(imageBackendSettings).values({ userId: LOCAL_USER_ID, data }).onConflictDoNothing().returning();
        if (!saved) throw new ImageError("IMAGE_CONFIG_CONFLICT", "图片配置已更新，请重新读取。", 409); return saved;
      }
      const [saved] = await db.update(imageBackendSettings).set({ data, version: current.version + 1 }).where(and(eq(imageBackendSettings.userId, LOCAL_USER_ID), eq(imageBackendSettings.version, current.version))).returning();
      if (!saved) throw new ImageError("IMAGE_CONFIG_CONFLICT", "图片配置已更新，请重新读取。", 409); return saved;
    },
    async list(conversationId: string) { return db.select().from(imageJobs).where(and(eq(imageJobs.userId, LOCAL_USER_ID), eq(imageJobs.conversationId, conversationId))).orderBy(desc(imageJobs.createdAt)).limit(50); },
    async create(raw: unknown) {
      const input = imageRequestSchema.parse(raw); const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const [previous] = await db.select().from(imageJobs).where(eq(imageJobs.id, input.requestId));
      if (previous) { if (previous.userId !== LOCAL_USER_ID || previous.fingerprint !== fingerprint) throw new ImageError("IMAGE_IDEMPOTENCY_CONFLICT", "同一请求编号对应的内容不同，请先查询原任务。", 409); return previous; }
      const config = await backend(); if (!config?.data.enabled) throw new ImageError("IMAGE_NOT_CONFIGURED", "请先在模型服务配置中启用本地生图。");
      return db.transaction(async (tx) => {
        const [conversation] = await tx.select().from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.userId, LOCAL_USER_ID))).for("share");
        if (!conversation) throw new ImageError("IMAGE_CONVERSATION_NOT_FOUND", "会话不存在。", 404);
        if (input.parentMessageId) {
          const [parent] = await tx.select().from(messages).where(and(eq(messages.id, input.parentMessageId), eq(messages.conversationId, input.conversationId)));
          if (!parent) throw new ImageError("IMAGE_BRANCH_INVALID", "图片关联的消息不存在。", 409);
        }
        const [count] = await tx.select({ count: sql<number>`count(*)::int` }).from(imageJobs).where(and(eq(imageJobs.userId, LOCAL_USER_ID), inArray(imageJobs.status, ["queued", ...ACTIVE_IMAGE_STATUSES])));
        if (count.count >= 20) throw new ImageError("IMAGE_QUEUE_FULL", "尚有20个未结束作业，请先处理队列。", 409);
        const data: ImageJobData = { prompt: input.prompt, width: input.width, height: input.height, seed: input.seed ?? randomInt(0, 2 ** 48 - 1),
          workflowId: IMAGE_WORKFLOW_ID, workflowHash: WORKFLOW_HASH, model: IMAGE_MODEL, error: null, errorStage: null,
          submittedAt: null, completedAt: null, assetId: null, timings: { queueMs: null, generationMs: null, storageMs: null } };
        const [row] = await tx.insert(imageJobs).values({ id: input.requestId, userId: LOCAL_USER_ID, conversationId: input.conversationId,
          parentMessageId: input.parentMessageId, fingerprint, data, backendSnapshot: config.data, status: "queued" }).onConflictDoNothing().returning();
        if (row) return row;
        const [raced] = await tx.select().from(imageJobs).where(eq(imageJobs.id, input.requestId));
        if (!raced || raced.userId !== LOCAL_USER_ID || raced.fingerprint !== fingerprint) throw new ImageError("IMAGE_IDEMPOTENCY_CONFLICT", "请求编号冲突。", 409);
        return raced;
      });
    },
    async claim(workerId: string, now = new Date()) {
      return db.transaction(async (tx) => {
        const [job] = await tx.select().from(imageJobs).where(and(inArray(imageJobs.status, ["queued", ...ACTIVE_IMAGE_STATUSES]),
          or(isNull(imageJobs.leaseUntil), lte(imageJobs.leaseUntil, now))))
          .orderBy(sql`CASE WHEN ${imageJobs.status} = 'queued' THEN 1 ELSE 0 END`, asc(imageJobs.createdAt)).limit(1).for("update", { skipLocked: true });
        if (!job) return null;
        return (await tx.update(imageJobs).set({ leaseOwner: workerId, leaseUntil: new Date(now.getTime() + 60000) }).where(eq(imageJobs.id, job.id)).returning())[0];
      });
    },
    async update(job: ImageJobRow, workerId: string, change: Partial<Pick<ImageJobRow, "status" | "upstreamId" | "data">>) {
      const [row] = await db.update(imageJobs).set({ ...change, version: sql`${imageJobs.version} + 1`, updatedAt: new Date() })
        .where(and(eq(imageJobs.id, job.id), eq(imageJobs.version, job.version), eq(imageJobs.leaseOwner, workerId), sql`${imageJobs.leaseUntil} > now()`)).returning();
      if (!row) throw new ImageError("IMAGE_LEASE_LOST", "图片任务执行权已变更，等待重新核对。", 409); return row;
    },
    async releaseJob(id: string, workerId: string) { await db.update(imageJobs).set({ leaseOwner: null, leaseUntil: null }).where(and(eq(imageJobs.id, id), eq(imageJobs.leaseOwner, workerId))); },
    async renewJob(id: string, workerId: string) {
      return (await db.update(imageJobs).set({ leaseUntil: new Date(Date.now() + 60000) }).where(and(eq(imageJobs.id, id), eq(imageJobs.leaseOwner, workerId), sql`${imageJobs.leaseUntil} > now()`)).returning()).length === 1;
    },
    async finish(job: ImageJobRow, workerId: string, asset: Omit<typeof imageAssets.$inferInsert, "id" | "userId" | "jobId">) {
      return db.transaction(async (tx) => {
        const [saved] = await tx.update(imageJobs).set({ status: "succeeded", version: job.version + 1, updatedAt: new Date(),
          data: { ...job.data, assetId: job.id, completedAt: new Date().toISOString(), error: null, errorStage: null } })
          .where(and(eq(imageJobs.id, job.id), eq(imageJobs.version, job.version), eq(imageJobs.leaseOwner, workerId), sql`${imageJobs.leaseUntil} > now()`)).returning();
        if (!saved) throw new ImageError("IMAGE_LEASE_LOST", "图片已保存，等待任务重新核对。", 409);
        await tx.insert(imageAssets).values({ ...asset, id: job.id, jobId: job.id, userId: job.userId }).onConflictDoNothing(); return saved;
      });
    },
    async action(id: string, expectedVersion: number, action: "cancel" | "retry-storage" | "acknowledge-idle") {
      const job = await get(id);
      if (job.version !== expectedVersion || job.leaseOwner) throw new ImageError("IMAGE_JOB_CONFLICT", "执行器正在核对或任务已变化，请刷新后重试。", 409);
      const allowed = action === "cancel" ? job.status === "queued" : action === "retry-storage" ? job.status === "failed" && ["download", "save"].includes(job.data.errorStage ?? "") && Boolean(job.upstreamId)
        : ["submission_unknown", "attention_required"].includes(job.status);
      if (!allowed) throw new ImageError("IMAGE_ACTION_INVALID", "当前状态不支持此操作。", 409);
      const [row] = await db.update(imageJobs).set({ status: action === "retry-storage" ? "storing" : "cancelled", version: job.version + 1, updatedAt: new Date(),
        data: { ...job.data, error: null, errorStage: null } }).where(and(ownedJob(id), eq(imageJobs.version, job.version), isNull(imageJobs.leaseOwner))).returning();
      if (!row) throw new ImageError("IMAGE_JOB_CONFLICT", "任务已变化，请刷新。", 409); return row;
    },
    async asset(id: string) { const [row] = await db.select().from(imageAssets).where(and(eq(imageAssets.id, id), eq(imageAssets.userId, LOCAL_USER_ID)));
      if (!row) throw new ImageError("IMAGE_ASSET_NOT_FOUND", "图片尚未保存或不存在。", 404); return row; },
  };
}
