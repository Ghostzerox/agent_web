/** Explicit manual smoke test against an already running local Agent, with synthetic data only. */
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { configureApiBaseUrl, apiFetch } from "../lib/api/clientRuntime";
import { requestJson } from "../lib/api/jsonRequest";
import { toServerSession, appendServerMessage } from "../lib/api/conversationClient";
import { streamSessionReply } from "../lib/ai/sessionReply";
import type { ModelProfileSummary } from "../lib/ai/modelProfiles";
import type { ImageJobView } from "../lib/images/contracts";

configureApiBaseUrl("http://127.0.0.1:3000");
const evidenceDirectory = ".data/local-model-evidence";
async function main() {
  if (!process.argv.includes("--run")) throw new Error("Pass --run to explicitly register local services and create a synthetic conversation/image. No cloud calls.");
  const profileInput = { name: "本地 Qwen 4B", provider: "ollama", baseUrl: "http://host.docker.internal:11434/v1", model: "qwen3.5:4b-q4_K_M", authMode: "none", enabled: true,
    capabilities: { jsonMode: true, includeUsage: true, thinking: "off" } };
  const profiles = await requestJson<{ profiles: ModelProfileSummary[] }>("/api/v1/model/profiles");
  const profile = profiles.profiles.find((p) => p.provider === "ollama" && p.model === profileInput.model) ?? await requestJson<ModelProfileSummary>("/api/v1/model/profiles", { method: "POST", body: JSON.stringify(profileInput) });
  const settings = await requestJson<{ version: number } | null>("/api/v1/images/settings");
  if (!settings) await requestJson("/api/v1/images/settings", { method: "PUT", body: JSON.stringify({ baseUrl: "http://host.docker.internal:8188", authMode: "none", enabled: true, expectedVersion: 0 }) });
  const workflowCheck = await requestJson("/api/v1/images/test", { method: "POST" });
  const resumeId = process.argv.find((arg) => arg.startsWith("--resume="))?.slice("--resume=".length);
  const conversation = resumeId ? await requestJson<Parameters<typeof toServerSession>[0]>(`/api/v1/conversations/${resumeId}`)
    : await requestJson<Parameters<typeof toServerSession>[0]>("/api/v1/conversations", { method: "POST", body: JSON.stringify({ title: "本地模型接入 · 合成验收", mode: "auto" }) });
  const choice = await requestJson<{ selectedProfileId: string | null; selectionVersion: number }>(`/api/v1/model/profiles?conversationId=${conversation.id}`);
  if (choice.selectedProfileId !== profile.id) await requestJson("/api/v1/model/profiles/selection", { method: "PUT", body: JSON.stringify({ conversationId: conversation.id, profileId: profile.id, expectedVersion: choice.selectionVersion }) });
  const requestId = crypto.randomUUID();
  const input = { requestId, conversationId: conversation.id, parentMessageId: null, prompt: "A single blue ceramic sphere on a pale wooden table, soft daylight, simple composition, no text", width: 1024, height: 1024, seed: 20270101, confirmed: true };
  const previous = resumeId ? (await requestJson<ImageJobView[]>(`/api/v1/images/jobs?conversationId=${conversation.id}`)).find((job) => job.status === "succeeded") : null;
  if (resumeId && !previous) throw new Error("Resume requires an existing saved image; no new image was submitted.");
  let job = previous ?? await requestJson<ImageJobView>("/api/v1/images/jobs", { method: "POST", body: JSON.stringify(input) });
  const replay = previous ?? await requestJson<ImageJobView>("/api/v1/images/jobs", { method: "POST", body: JSON.stringify(input) });
  if (job.id !== replay.id) throw new Error("Idempotency failed");
  console.log(JSON.stringify({ stage: "queued", conversationId: conversation.id, jobId: job.id, workflowCheck, idempotentReplay: true }));
  const deadline = Date.now() + 15 * 60 * 1000; let previousStatus = "";
  while (!["succeeded", "failed", "cancelled", "attention_required"].includes(job.status)) {
    if (Date.now() > deadline) throw new Error("Image remains pending; inspect the same job ID, do not resubmit.");
    if (`${job.status}:${job.data.error}` !== previousStatus) { previousStatus = `${job.status}:${job.data.error}`; console.log(JSON.stringify({ stage: "image", status: job.status, message: job.data.error })); }
    await new Promise((resolve) => setTimeout(resolve, 2000)); job = await requestJson<ImageJobView>(`/api/v1/images/jobs/${job.id}`);
  }
  if (job.status !== "succeeded" || !job.data.assetId) throw new Error(`Image ${job.status}: ${job.data.error}`);
  const response = await apiFetch(`/api/v1/images/assets/${job.data.assetId}`); if (!response.ok) throw new Error("Asset fetch failed");
  const bytes = Buffer.from(await response.arrayBuffer()); await mkdir(evidenceDirectory, { recursive: true }); await writeFile(`${evidenceDirectory}/local-model-generated.png`, bytes);
  console.log(JSON.stringify({ stage: "image-saved", jobId: job.id, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), timings: job.data.timings }));
  const lastUser = resumeId && conversation.messages.find((message) => message.id === conversation.activeLeafMessageId && message.role === "user");
  const user = lastUser ? { message: lastUser } : await appendServerMessage(conversation.id, { parentMessageId: conversation.activeLeafMessageId, role: "user", content: "这是本地接入的合成测试，请只回复：本地Agent连接成功。" });
  const detail = await requestJson<Parameters<typeof toServerSession>[0]>(`/api/v1/conversations/${conversation.id}`);
  const started = Date.now(); let firstTokenMs: number | null = null;
  const reply = await streamSessionReply({ session: toServerSession(detail), trigger: "send", searchMode: "off", knowledgeCollectionIds: [], useSummary: false,
    modelProfileId: profile.id, signal: AbortSignal.timeout(180000), onDelta: () => { firstTokenMs ??= Date.now() - started; },
    onStatus: (message) => console.log(JSON.stringify({ stage: "chat-status", message })), onEnvelope: (envelope) => {
      if (JSON.stringify(envelope.provider).includes("host.docker.internal")) throw new Error("Endpoint leaked to Chat envelope");
    } });
  await appendServerMessage(conversation.id, { parentMessageId: user.message.id, role: "assistant", content: reply.reply, model: reply.model });
  const report = { verifiedAt: new Date().toISOString(), conversationId: conversation.id, jobId: job.id, profileId: profile.id, image: { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), timings: job.data.timings },
    chat: { text: reply.reply, model: reply.model, firstTokenMs, durationMs: Date.now() - started }, paidCloudCalls: 0 };
  await writeFile(`${evidenceDirectory}/local-models-live.json`, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
}
void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Smoke failed"); process.exitCode = 1; });
