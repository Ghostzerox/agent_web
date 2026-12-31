import { z, ZodError } from "zod";
import { getDatabase } from "@/lib/db/client";
import { createModelProfileRepository, profileSummary } from "@/lib/repositories/modelProfileRepository";
import { modelProfileInputSchema, ModelProfileError } from "@/lib/ai/modelProfiles";
import { normalizeLocalEndpoint } from "@/lib/ai/server/localEndpoint";

export function createModelProfilesApi(repository: ReturnType<typeof createModelProfileRepository>, fetcher: typeof fetch = fetch) {
  return async (request: Request, parts: string[] = []) => {
    const respond = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
    try {
      const [id] = parts; if (parts.length > 1) throw new ModelProfileError("MODEL_PROFILE_NOT_FOUND", "模型入口不存在。");
      if (request.method === "GET" && !id) {
        const conversationId = new URL(request.url).searchParams.get("conversationId");
        return respond({ data: { profiles: await repository.list(), ...(conversationId ? await repository.selection(z.uuid().parse(conversationId)) : {}) } });
      }
      if (request.method === "GET" && id) { const row = await repository.get(z.uuid().parse(id)); return respond({ data: { ...profileSummary(row), baseUrl: row.baseUrl, authMode: row.authMode, hasKey: Boolean(row.encryptedApiKey) } }); }
      const raw = await request.json();
      if (id === "selection" && request.method === "PUT") {
        const input = z.object({ conversationId: z.uuid(), profileId: z.uuid().nullable(), expectedVersion: z.number().int().nonnegative() }).strict().parse(raw);
        return respond({ data: await repository.select(input.conversationId, input.profileId, input.expectedVersion) });
      }
      if (id === "test" && request.method === "POST") {
        const input = modelProfileInputSchema.parse(raw); const baseUrl = normalizeLocalEndpoint(input.baseUrl);
        if (input.authMode === "bearer" && !input.apiKey) throw new ModelProfileError("MODEL_PROFILE_INVALID", "请为测试填写API Key；不会回读已有Key。");
        const result = await fetcher(`${baseUrl}/models`, { redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
          headers: input.authMode === "bearer" ? { authorization: `Bearer ${input.apiKey}` } : {} });
        if (!result.ok) throw new ModelProfileError("MODEL_PROFILE_INVALID", "无法查询本地模型目录，请检查网络与鉴权。");
        const models = z.object({ data: z.array(z.object({ id: z.string() })) }).parse(await result.json());
        return respond({ data: { connected: true, modelAvailable: models.data.some((m) => m.id === input.model) } });
      }
      if (request.method === "POST" && !id) return respond({ data: profileSummary(await repository.save(raw)) }, 201);
      if (request.method === "PATCH" && id) {
        const { expectedVersion, ...body } = z.object({ ...modelProfileInputSchema.shape, expectedVersion: z.number().int().positive() }).strict().parse(raw);
        return respond({ data: profileSummary(await repository.save(body, z.uuid().parse(id), expectedVersion)) });
      }
      if (request.method === "DELETE" && id) { const input = z.object({ expectedVersion: z.number().int().positive() }).strict().parse(raw); await repository.remove(z.uuid().parse(id), input.expectedVersion); return new Response(null, { status: 204 }); }
      return respond({ error: { code: "METHOD_NOT_ALLOWED", message: "不支持此操作。" } }, 405);
    } catch (error) {
      if (error instanceof ModelProfileError) return respond({ error: { code: error.code, message: error.message } }, error.code === "MODEL_SELECTION_CONFLICT" ? 409 : 422);
      if (error instanceof ZodError || error instanceof SyntaxError) return respond({ error: { code: "INVALID_REQUEST", message: "模型配置或请求结构无效。" } }, 400);
      return respond({ error: { code: "LOCAL_MODEL_UNAVAILABLE", message: "本地模型配置操作未完成，请检查服务和输入；没有自动调用云端。" } }, 503);
    }
  };
}
export const getModelProfilesApi = () => createModelProfilesApi(createModelProfileRepository(getDatabase()));
