import { z, ZodError } from "zod";
import { getDatabase } from "@/lib/db/client";
import { createImageJobRepository, imageJobView } from "@/lib/repositories/imageJobRepository";
import { createLocalGpuRepository } from "@/lib/repositories/localGpuRepository";
import { createImageAssetStorage } from "@/lib/images/assetStorage";
import { ImageError } from "@/lib/images/contracts";
import { ComfyUIProvider } from "@/lib/images/providers/comfyui";

export function createImagesApi(jobs: ReturnType<typeof createImageJobRepository>, storage = createImageAssetStorage(),
  provider = (config: ConstructorParameters<typeof ComfyUIProvider>[0]) => new ComfyUIProvider(config),
  releaseGpu: (id: string) => Promise<void> = async () => {}) {
  return async (request: Request, parts: string[] = []) => {
    const json = (data: unknown, status = 200) => Response.json({ data }, { status, headers: { "cache-control": "no-store" } });
    try {
      const [part, id] = parts;
      if (parts.length > 2) throw new ImageError("NOT_FOUND", "图片入口不存在。", 404);
      if (part === "settings") {
        if (request.method === "PUT") await jobs.saveBackend(await request.json());
        else if (request.method !== "GET") throw new ImageError("METHOD_NOT_ALLOWED", "不支持此操作。", 405);
        const saved = await jobs.backend();
        return json(saved ? { baseUrl: saved.data.baseUrl, authMode: saved.data.authMode, hasKey: Boolean(saved.data.encryptedApiKey), enabled: saved.data.enabled,
          workflowId: saved.data.workflowId, version: saved.version } : null);
      }
      if (part === "test" && request.method === "POST") {
        const config = await jobs.backend(); if (!config) throw new ImageError("IMAGE_NOT_CONFIGURED", "请先保存图片后端配置。");
        return json(await provider(config.data).validate());
      }
      if (part === "assets" && id && request.method === "GET") {
        const asset = await jobs.asset(z.uuid().parse(id)); const bytes = await storage.read(asset.relativePath);
        return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "content-length": String(bytes.length),
          "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-disposition": `inline; filename="${asset.id}.png"` } });
      }
      if (part === "jobs" && request.method === "GET") {
        if (id) return json(imageJobView(await jobs.get(z.uuid().parse(id))));
        const conversationId = z.uuid().parse(new URL(request.url).searchParams.get("conversationId"));
        return json((await jobs.list(conversationId)).map(imageJobView));
      }
      if (part === "jobs" && !id && request.method === "POST") return json(imageJobView(await jobs.create(await request.json())), 201);
      if (part === "jobs" && id && request.method === "PATCH") {
        const action = z.object({ action: z.enum(["cancel", "retry-storage", "acknowledge-idle"]), expectedVersion: z.number().int().positive(), confirmed: z.literal(true) }).strict().parse(await request.json());
        const jobId = z.uuid().parse(id);
        if (action.action === "acknowledge-idle") {
          const job = await jobs.get(jobId); const queue = await provider(job.backendSnapshot).queue(request.signal);
          if (queue.queue_running.length || queue.queue_pending.length) throw new ImageError("IMAGE_BACKEND_BUSY", "ComfyUI仍有未结束任务，暂不能结束跟踪。", 409);
          const remote = await provider(job.backendSnapshot).status(job.upstreamId ?? job.id, request.signal);
          if (remote.state === "completed" || remote.state === "running") throw new ImageError("IMAGE_RESULT_EXISTS", "远端仍有结果或执行记录，请等待自动核对。", 409);
        }
        const changed = await jobs.action(jobId, action.expectedVersion, action.action);
        if (action.action === "acknowledge-idle") await releaseGpu(jobId);
        return json(imageJobView(changed));
      }
      throw new ImageError("NOT_FOUND", "图片入口不存在。", 404);
    } catch (error) {
      const known = error instanceof ImageError;
      const invalid = error instanceof ZodError || error instanceof SyntaxError;
      return Response.json({ error: { code: known ? error.code : invalid ? "INVALID_REQUEST" : "IMAGE_SERVICE_UNAVAILABLE",
        message: known ? error.message : invalid ? "图片请求结构无效，请检查输入。" : "图片服务暂不可用；原聊天功能不受影响。" } }, { status: known ? error.status : invalid ? 400 : 503 });
    }
  };
}
export const getImagesApi = () => { const db = getDatabase(); return createImagesApi(createImageJobRepository(db), createImageAssetStorage(), undefined, createLocalGpuRepository(db).release); };
