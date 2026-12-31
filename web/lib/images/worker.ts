import { randomUUID } from "node:crypto";
import type { createImageJobRepository } from "@/lib/repositories/imageJobRepository";
import type { createLocalGpuRepository } from "@/lib/repositories/localGpuRepository";
import { waitForLocalResource } from "@/lib/ai/server/localGpu";
import { createImageAssetStorage } from "./assetStorage";
import { ComfyUIProvider, WORKFLOW_HASH } from "./providers/comfyui";
import { ImageError } from "./contracts";

type Dependencies = { jobs: ReturnType<typeof createImageJobRepository>; gpu: ReturnType<typeof createLocalGpuRepository>;
  storage: ReturnType<typeof createImageAssetStorage>; provider?: (config: ConstructorParameters<typeof ComfyUIProvider>[0]) => ComfyUIProvider;
  beforeSubmit?: () => Promise<string | null> };
export async function imageWorkerTick(deps: Dependencies, workerId: string, signal?: AbortSignal) {
  let job = await deps.jobs.claim(workerId); if (!job) return false;
  let acquired = false; let remoteIdle = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const controller = new AbortController(); signal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  let stage: "submit" | "run" | "download" | "save" = job.status === "queued" ? "submit" : "run";
  try {
    acquired = await deps.gpu.acquire(job.id, job.id); if (!acquired) return false;
    let renewing = false;
    heartbeat = setInterval(() => {
      if (renewing) return; renewing = true;
      void Promise.all([deps.gpu.renew(job!.id), deps.jobs.renewJob(job!.id, workerId)])
        .then((ok) => { if (ok.some((value) => !value)) controller.abort(new Error("Image lease lost")); })
        .catch(() => controller.abort(new Error("Image lease unavailable"))).finally(() => { renewing = false; });
    }, 10000);
    const provider = deps.provider?.(job.backendSnapshot) ?? new ComfyUIProvider(job.backendSnapshot);
    if (job.status === "queued") {
      if (job.data.workflowHash !== WORKFLOW_HASH) throw new ImageError("WORKFLOW_CHANGED", "工作流版本已变化，未使用新模板替换原请求；请检查后明确创建新作业。");
      const waiting = await deps.beforeSubmit?.();
      if (waiting) { if (job.data.error !== waiting) job = await deps.jobs.update(job, workerId, { data: { ...job.data, error: waiting, errorStage: null } }); remoteIdle = true; return false; }
      // External applications aren't covered by the DB lease: don't start on an already busy ComfyUI.
      const queue = await provider.queue(signal); if (queue.queue_running.length || queue.queue_pending.length) {
        job = await deps.jobs.update(job, workerId, { data: { ...job.data, error: "ComfyUI正在处理其他任务，等待空闲后提交。", errorStage: null } }); remoteIdle = true; return false;
      }
      await provider.validate();
      job = await deps.jobs.update(job, workerId, { status: "submitting", data: { ...job.data, error: null, errorStage: null, submittedAt: new Date().toISOString(),
        timings: { ...job.data.timings, queueMs: Date.now() - job.createdAt.getTime() } } });
      const upstreamId = await provider.submit(job.id, job.data, signal);
      job = await deps.jobs.update(job, workerId, { status: "running", upstreamId }); return true;
    }
    const remote = await provider.status(job.upstreamId ?? job.id, signal);
    if (remote.state === "missing") {
      const overdue = job.data.submittedAt && Date.now() - Date.parse(job.data.submittedAt) > 30 * 60 * 1000;
      const status = overdue ? "attention_required" : "submission_unknown";
      if (job.status !== status) job = await deps.jobs.update(job, workerId, { status,
        data: { ...job.data, error: "暂未找到远端结果；只读核对中，不会自动重复提交。", errorStage: "run" } }); return true;
    }
    if (remote.state === "running") {
      if (job.status !== "running" || !job.upstreamId) job = await deps.jobs.update(job, workerId, { status: "running", upstreamId: job.upstreamId ?? job.id }); return true;
    }
    remoteIdle = true;
    if (remote.state === "failed") {
      await deps.jobs.update(job, workerId, { status: "failed", data: { ...job.data, error: remote.reason ?? "ComfyUI执行失败（可能显存不足或节点错误），请检查后端；未自动重试。", errorStage: "run" } }); return true;
    }
    job = await deps.jobs.update(job, workerId, { status: "storing", upstreamId: job.upstreamId ?? job.id,
      data: { ...job.data, timings: { ...job.data.timings, generationMs: job.data.submittedAt ? Date.now() - Date.parse(job.data.submittedAt) : null } } });
    stage = "download"; const started = Date.now();
    const bytes = await provider.download(job.id, remote.output, signal);
    stage = "save";
    const asset = await deps.storage.save(job.userId, job.id, bytes, job.data.width, job.data.height);
    job = await deps.jobs.update(job, workerId, { data: { ...job.data, timings: { ...job.data.timings, storageMs: Date.now() - started } } });
    await deps.jobs.finish(job, workerId, asset); return true;
  } catch (error) {
    if (error instanceof ImageError && error.code === "IMAGE_LEASE_LOST") throw error;
    const rejected = error instanceof ImageError && error.code === "WORKFLOW_REJECTED";
    const neverSubmitted = job.status === "queued";
    remoteIdle ||= rejected || neverSubmitted;
    // Once a POST may have reached ComfyUI, don't infer failure from a network error.
    const uncertain = !remoteIdle && ["submit", "run"].includes(stage);
    await deps.jobs.update(job, workerId, { status: uncertain ? "submission_unknown" : "failed",
      data: { ...job.data, error: error instanceof ImageError ? error.message : uncertain ? "连接中断，提交或执行结果未知；保留任务只读核对，不自动重提。" : "图片下载或保存未完成，请检查存储和后端。",
        errorStage: stage } }); return true;
  } finally {
    clearInterval(heartbeat);
    if (acquired && remoteIdle) await deps.gpu.release(job.id);
    await deps.jobs.releaseJob(job.id, workerId);
  }
}
export async function runImageWorker(deps: Dependencies, signal: AbortSignal) {
  const workerId = randomUUID();
  while (!signal.aborted) {
    try { await imageWorkerTick(deps, workerId, signal); }
    catch (error) { console.error(JSON.stringify({ event: "image-worker-deferred", error: error instanceof Error ? error.name : "UnknownError" })); }
    try { await waitForLocalResource(2000, signal); } catch { break; }
  }
}
