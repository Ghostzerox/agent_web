import { and, asc, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";
import { conversations, conversationModelChoices, modelProfiles, users } from "@/lib/db/schema";
import { LOCAL_USER_ID } from "./conversationRepository";
import { modelProfileInputSchema, ModelProfileError, type ModelProfileSummary } from "@/lib/ai/modelProfiles";
import { normalizeLocalEndpoint } from "@/lib/ai/server/localEndpoint";
import { encryptApiKey } from "@/lib/ai/server/credentialCipher";

export function profileSummary(row: typeof modelProfiles.$inferSelect): ModelProfileSummary {
  const { id, name, provider, model, enabled, version, capabilities } = row;
  return { id, name, provider, model, enabled, version, capabilities };
}
export function createModelProfileRepository<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>) {
  const ensureOwner = () => db.insert(users).values({ id: LOCAL_USER_ID, displayName: "Local User" }).onConflictDoNothing();
  const get = async (id: string) => {
    const [row] = await db.select().from(modelProfiles).where(and(eq(modelProfiles.id, id), eq(modelProfiles.userId, LOCAL_USER_ID)));
    if (!row) throw new ModelProfileError("MODEL_PROFILE_NOT_FOUND", "本地模型配置不存在；不会改用云端。"); return row;
  };
  const selection = async (conversationId: string) => {
    const [conversation] = await db.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.id, conversationId), eq(conversations.userId, LOCAL_USER_ID)));
    if (!conversation) throw new ModelProfileError("MODEL_PROFILE_NOT_FOUND", "会话不存在。");
    const [row] = await db.select().from(conversationModelChoices).where(and(eq(conversationModelChoices.conversationId, conversationId), eq(conversationModelChoices.userId, LOCAL_USER_ID)));
    return { selectedProfileId: row?.profileId ?? null, selectionVersion: row?.version ?? 0 };
  };
  return {
    get, selection,
    async list() { return (await db.select().from(modelProfiles).where(eq(modelProfiles.userId, LOCAL_USER_ID)).orderBy(asc(modelProfiles.createdAt))).map(profileSummary); },
    async save(raw: unknown, id?: string, expectedVersion?: number) {
      const input = modelProfileInputSchema.parse(raw); await ensureOwner();
      const current = id ? await get(id) : null;
      let baseUrl: string; try { baseUrl = normalizeLocalEndpoint(input.baseUrl); } catch { throw new ModelProfileError("MODEL_PROFILE_INVALID", "本地模型地址不符合HTTP私网 / HTTPS要求。"); }
      const encryptedApiKey = input.authMode === "none" ? null : input.apiKey ? encryptApiKey(input.apiKey) : current?.encryptedApiKey ?? null;
      if (input.authMode === "bearer" && !encryptedApiKey) throw new ModelProfileError("MODEL_PROFILE_INVALID", "鉴权连接需要提供API Key。");
      const { apiKey: _, ...values } = input; void _;
      const data = { ...values, baseUrl, encryptedApiKey, userId: LOCAL_USER_ID };
      if (!id) return (await db.insert(modelProfiles).values(data).returning())[0];
      const [updated] = await db.update(modelProfiles).set({ ...data, version: sql`${modelProfiles.version} + 1`, updatedAt: new Date() })
        .where(and(eq(modelProfiles.id, id), eq(modelProfiles.userId, LOCAL_USER_ID), eq(modelProfiles.version, expectedVersion ?? -1))).returning();
      if (!updated) throw new ModelProfileError("MODEL_SELECTION_CONFLICT", "配置已被修改，请重新读取；旧凭据保留。"); return updated;
    },
    async remove(id: string, expectedVersion: number) {
      await get(id);
      const used = await db.select().from(conversationModelChoices).where(eq(conversationModelChoices.profileId, id)).limit(1);
      if (used.length) throw new ModelProfileError("MODEL_SELECTION_CONFLICT", "仍有会话选择此模型，请先明确切换会话；不会自动切到付费云端。");
      const rows = await db.delete(modelProfiles).where(and(eq(modelProfiles.id, id), eq(modelProfiles.userId, LOCAL_USER_ID), eq(modelProfiles.version, expectedVersion))).returning();
      if (!rows.length) throw new ModelProfileError("MODEL_SELECTION_CONFLICT", "配置版本已变，请重新读取。");
    },
    async select(conversationId: string, profileId: string | null, expectedVersion: number) {
      return db.transaction(async (tx) => {
        const [conversation] = await tx.select().from(conversations).where(and(eq(conversations.id, conversationId), eq(conversations.userId, LOCAL_USER_ID))).for("update");
        if (!conversation) throw new ModelProfileError("MODEL_PROFILE_NOT_FOUND", "会话不存在。");
        if (profileId) {
          const [profile] = await tx.select().from(modelProfiles).where(and(eq(modelProfiles.id, profileId), eq(modelProfiles.userId, LOCAL_USER_ID), eq(modelProfiles.enabled, true))).for("share");
          if (!profile) throw new ModelProfileError("MODEL_PROFILE_NOT_FOUND", "本地模型不存在或已停用，不会自动切到云端。");
        }
        const [current] = await tx.select().from(conversationModelChoices).where(eq(conversationModelChoices.conversationId, conversationId));
        if ((current?.version ?? 0) !== expectedVersion) throw new ModelProfileError("MODEL_SELECTION_CONFLICT", "另一端已切换模型，请重新读取。");
        const values = { conversationId, userId: LOCAL_USER_ID, profileId };
        await tx.insert(conversationModelChoices).values(values).onConflictDoUpdate({ target: conversationModelChoices.conversationId,
          set: { profileId, version: sql`${conversationModelChoices.version} + 1` } });
        return { selectedProfileId: profileId, selectionVersion: expectedVersion + 1 };
      });
    },
  };
}
