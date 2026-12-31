"use client";
/* eslint-disable @next/next/no-img-element -- Project media API, also rendered by the shared Capacitor client. */
import { useEffect, useRef, useState } from "react";
import { Drawer } from "@/components/ui/Drawer";
import { AppLink } from "@/components/platform/AppLink";
import { requestJson } from "@/lib/api/jsonRequest";
import { apiFetch, resolveApiUrl } from "@/lib/api/clientRuntime";
import { getFileExportAdapter } from "@/lib/platform/fileExport";
import type { ImageJobView, ImageJobStatus } from "@/lib/images/contracts";

const labels: Record<ImageJobStatus, string> = { queued: "排队中", submitting: "提交中", running: "生成中", storing: "保存图片中", succeeded: "已保存", failed: "未完成", cancelled: "已结束", submission_unknown: "正在核对远端", attention_required: "需手动核对" };
async function downloadImage(id: string) {
  const response = await apiFetch(`/api/v1/images/assets/${id}`); if (!response.ok) throw new Error("图片读取失败，请稍后重试。");
  const blob = await response.blob();
  const encoded = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = reject; reader.readAsDataURL(blob); });
  await getFileExportAdapter().export({ filename: `${id}.png`, mediaType: "image/png", encoding: "base64", content: encoded,
    directory: "generated-images", shareTitle: "生成图片", shareText: "本地模型生成图片", dialogTitle: "保存或分享图片" });
}
export function ChatImages({ conversationId, parentMessageId, branchIds }: { conversationId: string; parentMessageId: string | null; branchIds: string[] }) {
  const [open, setOpen] = useState(false); const [jobs, setJobs] = useState<ImageJobView[]>([]);
  const [prompt, setPrompt] = useState(""); const [resolution, setResolution] = useState("1024x1024"); const [seed, setSeed] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [refresh, setRefresh] = useState(0);
  const pending = useRef<{ fingerprint: string; id: string } | null>(null);
  useEffect(() => {
    let active = true;
    const load = async () => { try { const result = await requestJson<ImageJobView[]>(`/api/v1/images/jobs?conversationId=${conversationId}`); if (active && Array.isArray(result)) setJobs(result); }
      catch { /* An optional image backend must not break Chat. Manual refresh exposes errors. */ } };
    void load(); const timer = setInterval(() => void load(), 3000);
    return () => { active = false; clearInterval(timer); };
  }, [conversationId, refresh]);
  async function action(job: ImageJobView, kind: "cancel" | "retry-storage" | "acknowledge-idle") {
    setBusy(true); setError("");
    try { await requestJson(`/api/v1/images/jobs/${job.id}`, { method: "PATCH", body: JSON.stringify({ action: kind, expectedVersion: job.version, confirmed: true }) }); setRefresh((n) => n + 1); }
    catch (e) { setError(e instanceof Error ? e.message : "操作失败。"); } finally { setBusy(false); }
  }
  const visible = jobs.filter((job) => job.parentMessageId === null || branchIds.includes(job.parentMessageId));
  return <section className="mt-4 border-t border-[var(--workspace-border)] pt-3" aria-label="本会话图片">
    <button className="ui-button text-sm" onClick={() => setOpen(true)}>生成图片</button>
    {visible.length > 0 && <details className="mt-3" open><summary className="cursor-pointer text-sm">当前分支的图片与作业（{visible.length}）</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">{visible.map((job) => <article key={job.id} className="rounded-xl border border-[var(--workspace-border)] p-3 text-sm">
      <p className="font-medium">{labels[job.status]} · {job.data.width} × {job.data.height}</p><p className="my-2 line-clamp-3 whitespace-pre-wrap">{job.data.prompt}</p>
      {job.data.assetId && <><img src={resolveApiUrl(`/api/v1/images/assets/${job.data.assetId}`)} alt={job.data.prompt} loading="lazy" className="max-h-96 w-full rounded-lg object-contain" /><button className="ui-button mt-2" onClick={() => void downloadImage(job.data.assetId!).catch((e: unknown) => setError(e instanceof Error ? e.message : "下载失败"))}>保存 / 下载图片</button></>}
      {job.data.error && <p role="status" className="my-2">{job.data.error}</p>}
      <div className="mt-2 flex flex-wrap gap-2">{job.status === "queued" && <button className="ui-button" disabled={busy} onClick={() => void action(job, "cancel")}>取消排队</button>}
        {job.status === "failed" && ["download", "save"].includes(job.data.errorStage ?? "") && <button className="ui-button" disabled={busy} onClick={() => void action(job, "retry-storage")}>重试保存（不重新生图）</button>}
        {["submission_unknown", "attention_required"].includes(job.status) && <details><summary className="cursor-pointer">手动核对</summary><p className="my-2">先在ComfyUI确认没有本任务正在执行。结束跟踪不会取消远端任务，也不会再次提交。</p><button className="ui-button" disabled={busy} onClick={() => void action(job, "acknowledge-idle")}>我已核对后端空闲，结束跟踪</button></details>}</div>
      <details className="mt-2 text-xs"><summary className="cursor-pointer">生成信息</summary><p className="break-all">模型：{job.data.model}<br />Seed：{job.data.seed}<br />任务：{job.id}<br />排队：{job.data.timings.queueMs === null ? "未知" : `${job.data.timings.queueMs}ms`}；生成及轮询：{job.data.timings.generationMs === null ? "未知" : `${job.data.timings.generationMs}ms`}；下载保存：{job.data.timings.storageMs === null ? "未知" : `${job.data.timings.storageMs}ms`}</p></details>
    </article>)}</div></details>}
    {error && <p role="alert" className="my-2 text-sm">{error}</p>}
    {open && <Drawer id="chat-image-generator" label="生成图片" variant="panel" onClose={() => setOpen(false)}><button className="ui-button m-4" onClick={() => setOpen(false)}>返回对话</button><form className="space-y-4 p-4" onSubmit={async (event) => {
      event.preventDefault(); setBusy(true); setError("");
      const [width, height] = resolution.split("x").map(Number);
      const input = { conversationId, parentMessageId, prompt, width, height, ...(seed ? { seed: Number(seed) } : {}), confirmed: true };
      const fingerprint = JSON.stringify(input); if (!pending.current || pending.current.fingerprint !== fingerprint) pending.current = { fingerprint, id: crypto.randomUUID() };
      try { await requestJson("/api/v1/images/jobs", { method: "POST", body: JSON.stringify({ ...input, requestId: pending.current.id }) }); pending.current = null; setPrompt(""); setRefresh((n) => n + 1); setOpen(false); }
      catch (e) { setError(e instanceof Error ? e.message : "提交未确认；再次确认相同输入会复用原请求编号。"); } finally { setBusy(false); }
    }}><p className="text-sm">本地ComfyUI生成单张图片，排队期间可离开页面。共享GPU会与本地聊天错峰；云端聊天不进入此队列。</p>
      <label className="grid gap-2">图片描述<textarea className="ui-field min-h-40" required maxLength={4000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="直接描述画面，不需要先调用语言模型" /></label>
      <label className="grid gap-2">尺寸<select className="ui-field" value={resolution} onChange={(e) => setResolution(e.target.value)}>{["768x768", "1024x1024", "1280x768", "768x1280", "2048x2048"].map((size) => <option key={size}>{size}</option>)}</select></label>
      {resolution === "2048x2048" && <p role="status" className="text-sm">2K图片在8GB显存上耗时较长，可能显存不足，建议先使用1024×1024。</p>}
      <details><summary className="cursor-pointer">高级参数</summary><label className="mt-2 grid gap-1">Seed（留空随机）<input className="ui-field" type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1" value={seed} onChange={(e) => setSeed(e.target.value)} /></label><p className="mt-2 text-sm">固定模型、采样器、8步、CFG 1、Batch 1。</p></details>
      <AppLink href="/api-key" className="block text-sm underline">配置 / 检查生图服务</AppLink>
      {error && <p role="alert">{error}</p>}<button type="submit" className="ui-button" disabled={busy}>{busy ? "提交中…" : "确认生成一张图片"}</button>
    </form></Drawer>}
  </section>;
}
