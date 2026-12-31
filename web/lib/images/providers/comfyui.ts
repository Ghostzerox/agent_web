import { createHash } from "node:crypto";
import { z } from "zod";
import template from "../workflows/z-image-turbo-int8.json";
import { decryptApiKey } from "@/lib/ai/server/credentialCipher";
import { normalizeLocalEndpoint } from "@/lib/ai/server/localEndpoint";
import { ImageError, type ImageBackendSnapshot, type ImageJobData } from "../contracts";

export const WORKFLOW_HASH = createHash("sha256").update(JSON.stringify(template)).digest("hex");
export const IMAGE_MODEL = "z_image_turbo_int8_convrot.safetensors";
export function buildWorkflow(jobId: string, data: Pick<ImageJobData, "prompt" | "width" | "height" | "seed">) {
  z.uuid().parse(jobId);
  const graph = structuredClone(template);
  graph["9"].inputs.filename_prefix = `agent_web_${jobId}`;
  graph["57:27"].inputs.text = data.prompt;
  graph["57:13"].inputs.width = data.width; graph["57:13"].inputs.height = data.height;
  graph["57:3"].inputs.seed = data.seed;
  return graph;
}
const imageOutput = z.object({ filename: z.string(), subfolder: z.string().default(""), type: z.literal("output") });
export type ComfyOutput = z.infer<typeof imageOutput>;
export type RemoteImageState = { state: "running" } | { state: "missing" } | { state: "failed"; reason?: string } | { state: "completed"; output: ComfyOutput };

export class ComfyUIProvider {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  constructor(config: ImageBackendSnapshot, private readonly fetcher: typeof fetch = fetch) {
    this.baseUrl = normalizeLocalEndpoint(config.baseUrl);
    this.headers = config.authMode === "bearer" && config.encryptedApiKey
      ? { authorization: `Bearer ${decryptApiKey(config.encryptedApiKey)}` } : {};
  }
  private request(path: string, init: RequestInit = {}, signal?: AbortSignal) {
    return this.fetcher(`${this.baseUrl}${path}`, { ...init, redirect: "error", headers: { ...this.headers, ...init.headers },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) });
  }
  async validate() {
    const response = await this.request("/object_info");
    if (!response.ok) throw new ImageError("IMAGE_BACKEND_UNAVAILABLE", "无法读取ComfyUI节点目录。", 503);
    const info = await response.json() as Record<string, { input?: { required?: Record<string, unknown[]> } }>;
    for (const node of Object.values(template)) {
      if (!info[node.class_type]) throw new ImageError("WORKFLOW_UNAVAILABLE", `缺少节点 ${node.class_type}；未自动安装。`);
    }
    for (const [type, field, value] of [["UNETLoader", "unet_name", IMAGE_MODEL], ["CLIPLoader", "clip_name", template["57:30"].inputs.clip_name],
      ["VAELoader", "vae_name", template["57:29"].inputs.vae_name], ["KSampler", "sampler_name", "res_multistep"], ["KSampler", "scheduler", "simple"]]) {
      const options = info[type]?.input?.required?.[field]?.[0];
      if (!Array.isArray(options) || !options.includes(value)) throw new ImageError("WORKFLOW_UNAVAILABLE", `本机尚未提供 ${type}.${field} 所需资源。`);
    }
    return { connected: true, workflowAvailable: true, workflowHash: WORKFLOW_HASH };
  }
  async submit(jobId: string, data: ImageJobData, signal?: AbortSignal) {
    // Persist the intent BEFORE this call. Never retry this POST after an uncertain result.
    const response = await this.request("/prompt", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: buildWorkflow(jobId, data), prompt_id: jobId, client_id: jobId, extra_data: { agent_web_job_id: jobId } }) }, signal);
    if ([400, 422].includes(response.status)) throw new ImageError("WORKFLOW_REJECTED", "ComfyUI拒绝此工作流；请检查节点与模型。原任务不会自动重提。");
    if (!response.ok) throw new ImageError("SUBMISSION_UNKNOWN", "未能确认提交结果；将只读核对远端，不自动重复生图。", 503);
    const body = z.object({ prompt_id: z.string().min(1).max(200), node_errors: z.record(z.string(), z.unknown()).optional() }).parse(await response.json());
    if (body.node_errors && Object.keys(body.node_errors).length) throw new ImageError("WORKFLOW_REJECTED", "工作流节点校验失败；没有自动重提。");
    return body.prompt_id;
  }
  async status(upstreamId: string, signal?: AbortSignal): Promise<RemoteImageState> {
    const response = await this.request(`/history/${encodeURIComponent(upstreamId)}`, {}, signal);
    if (!response.ok) throw new ImageError("IMAGE_BACKEND_UNAVAILABLE", "图片后端暂不可达，保留任务等待核对。", 503);
    const history = await response.json(); const entry = history?.[upstreamId];
    if (entry?.status?.status_str === "error") return { state: "failed" };
    if (entry?.status?.completed === true) {
      const output = imageOutput.safeParse(entry.outputs?.["9"]?.images?.[0]);
      if (!output.success) return { state: "failed", reason: "远端已结束，但未找到约定输出节点的PNG图片；未重提生图。" };
      return { state: "completed", output: output.data };
    }
    const queue = await this.queue(signal);
    return { state: [...queue.queue_running, ...queue.queue_pending].some((item) => item[1] === upstreamId) ? "running" : "missing" };
  }
  async queue(signal?: AbortSignal) {
    const response = await this.request("/queue", {}, signal);
    if (!response.ok) throw new ImageError("IMAGE_BACKEND_UNAVAILABLE", "无法核对ComfyUI队列。", 503);
    return z.object({ queue_running: z.array(z.array(z.unknown())), queue_pending: z.array(z.array(z.unknown())) }).parse(await response.json());
  }
  async download(jobId: string, output: ComfyOutput, signal?: AbortSignal) {
    // Only the known SaveImage node and this job's fixed prefix may supply a filename.
    if (output.subfolder !== "" || !new RegExp(`^agent_web_${z.uuid().parse(jobId)}_[0-9]+_?\\.png$`).test(output.filename))
      throw new ImageError("OUTPUT_INVALID", "图片文件与本任务不匹配，未下载其他文件。");
    const query = new URLSearchParams({ ...output });
    const response = await this.request(`/view?${query}`, {}, signal);
    if (!response.ok || !response.body) throw new ImageError("IMAGE_DOWNLOAD_FAILED", "生成已完成，图片下载失败；可仅重试保存。", 503);
    const maxBytes = 32 * 1024 * 1024;
    if (Number(response.headers.get("content-length")) > maxBytes) throw new ImageError("OUTPUT_INVALID", "图片超过存储大小限制。");
    const reader = response.body.getReader(); const parts: Uint8Array[] = []; let size = 0;
    try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength;
      if (size > maxBytes) throw new ImageError("OUTPUT_INVALID", "图片超过存储大小限制。"); parts.push(value); } }
    finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    return Buffer.concat(parts);
  }
}
