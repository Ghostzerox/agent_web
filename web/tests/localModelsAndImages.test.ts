import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { drizzle as proxyDrizzle } from "drizzle-orm/pg-proxy";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as schema from "@/lib/db/schema";
import { migrateDatabase, loadMigrations, rollbackDatabase } from "@/lib/db/migrations";
import { createPgliteMigrationDatabase } from "./helpers/pglite";
import { createModelProfileRepository } from "@/lib/repositories/modelProfileRepository";
import { createImageJobRepository } from "@/lib/repositories/imageJobRepository";
import { createLocalGpuRepository } from "@/lib/repositories/localGpuRepository";
import { LOCAL_USER_ID } from "@/lib/repositories/conversationRepository";
import { normalizeLocalEndpoint } from "@/lib/ai/server/localEndpoint";
import { createImageAssetStorage, validatePng } from "@/lib/images/assetStorage";
import { ComfyUIProvider, buildWorkflow } from "@/lib/images/providers/comfyui";
import { imageWorkerTick } from "@/lib/images/worker";
import { createImagesApi } from "@/lib/api/imagesApi";
import { OpenAICompatibleProvider } from "@/lib/ai/server/modelProvider";

const profile = { name: "Local", provider: "ollama", baseUrl: "http://host.docker.internal:11434/v1", model: "qwen", authMode: "none", enabled: true,
  capabilities: { jsonMode: true, includeUsage: true, thinking: "off" } };
const backend = { baseUrl: "http://host.docker.internal:8188", authMode: "none" as const, encryptedApiKey: null, enabled: true, workflowId: "z-image-turbo-int8/v1" as const };
const conversationId = crypto.randomUUID();
let pglite: PGlite; let db: ReturnType<typeof drizzle<typeof schema>>;
let jobs: ReturnType<typeof createImageJobRepository>; let profiles: ReturnType<typeof createModelProfileRepository>; let gpu: ReturnType<typeof createLocalGpuRepository>;
let directory: string;
beforeAll(async () => {
  pglite = new PGlite(); await migrateDatabase(createPgliteMigrationDatabase(pglite), await loadMigrations()); db = drizzle(pglite, { schema });
  jobs = createImageJobRepository(db); profiles = createModelProfileRepository(db); gpu = createLocalGpuRepository(db);
  directory = await mkdtemp(path.join(tmpdir(), "agent-images-"));
  await db.insert(schema.users).values({ id: LOCAL_USER_ID });
  await db.insert(schema.conversations).values({ id: conversationId, userId: LOCAL_USER_ID, title: "synthetic", mode: "auto" });
  await jobs.saveBackend({ baseUrl: backend.baseUrl, authMode: "none", enabled: true, expectedVersion: 0 });
}, 60000);
afterAll(async () => { await pglite?.close(); if (directory) await rm(directory, { recursive: true, force: true }); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const request = () => ({ requestId: crypto.randomUUID(), conversationId, parentMessageId: null, prompt: "A blue sphere", width: 1024, height: 1024, confirmed: true as const });

describe("local deployment contracts", () => {
  it("allows explicit private HTTP without relaxing global HTTPS rules", () => {
    expect(normalizeLocalEndpoint(profile.baseUrl)).toBe(profile.baseUrl);
    expect(normalizeLocalEndpoint("http://127.0.0.1:8188/")).toBe("http://127.0.0.1:8188");
    for (const value of ["http://example.com", "http://100.64.0.1:8188", "https://key:secret@example.com", "http://localhost:8188?x=1"]) expect(() => normalizeLocalEndpoint(value)).toThrow();
  });
  it("coexists with cloud, stores selection with CAS, and refuses implicit paid fallback on delete", async () => {
    const local = await profiles.save(profile); expect(local.encryptedApiKey).toBeNull();
    expect(await profiles.selection(conversationId)).toEqual({ selectedProfileId: null, selectionVersion: 0 });
    await profiles.select(conversationId, local.id, 0);
    await expect(profiles.select(conversationId, null, 0)).rejects.toMatchObject({ code: "MODEL_SELECTION_CONFLICT" });
    await expect(profiles.remove(local.id, local.version)).rejects.toMatchObject({ code: "MODEL_SELECTION_CONFLICT" });
    expect(JSON.stringify(await profiles.list())).not.toContain("host.docker.internal");
    await profiles.select(conversationId, null, 1); await profiles.remove(local.id, local.version);
    expect((await pglite.query("SELECT * FROM model_credentials")).rows).toHaveLength(0);
  });
  it("encrypts optional bearer keys using the existing Vault key", async () => {
    vi.stubEnv("CREDENTIAL_MASTER_KEY", Buffer.alloc(32, 1).toString("base64url"));
    const saved = await profiles.save({ ...profile, authMode: "bearer", apiKey: "synthetic-secret-key" });
    expect(saved.encryptedApiKey).toMatch(/^v1\./); expect(saved.encryptedApiKey).not.toContain("synthetic-secret-key");
    const updated = await profiles.save({ ...profile, authMode: "bearer" }, saved.id, saved.version); expect(updated.encryptedApiKey).toBe(saved.encryptedApiKey);
    await profiles.remove(updated.id, updated.version);
  });
  it("reuses the OpenAI protocol, omits bogus auth, ignores reasoning and rejects reasoning-only responses", async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('data: {"choices":[{"delta":{"reasoning_content":"private"}}]}\n\ndata: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":1}}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } }));
    vi.stubGlobal("fetch", fetcher);
    const provider = new OpenAICompatibleProvider({ ...profile, apiKey: "", authMode: "none", localGpu: true, capabilities: { jsonMode: true, includeUsage: true, thinking: "off" } });
    const events = []; for await (const event of provider.stream({ messages: [{ role: "user", content: "synthetic" }] })) events.push(event);
    expect(events).toContainEqual({ type: "delta", text: "ok" });
    expect(JSON.stringify(events)).not.toContain("private");
    const init = fetcher.mock.calls[0][1]; expect(new Headers(init.headers).has("authorization")).toBe(false);
    expect(JSON.parse(init.body)).toMatchObject({ reasoning_effort: "none", stream_options: { include_usage: true } });
    expect(JSON.parse(init.body)).not.toHaveProperty("max_tokens");
    fetcher.mockImplementation(async () => Response.json({ choices: [{ message: { reasoning_content: "hidden" }, finish_reason: "stop" }] }));
    await expect((async () => { for await (const event of provider.stream({ messages: [] })) void event; })()).rejects.toMatchObject({ code: "PROVIDER_INVALID_RESPONSE" });
    vi.unstubAllGlobals();
  });
});

describe("persistent image jobs", () => {
  it("replays request IDs without duplicating and rejects changed input", async () => {
    const input = request(); const first = await jobs.create(input); const replay = await jobs.create(input);
    expect(replay.id).toBe(first.id); expect(replay.data.seed).toBe(first.data.seed);
    await expect(jobs.create({ ...input, prompt: "changed" })).rejects.toMatchObject({ code: "IMAGE_IDEMPOTENCY_CONFLICT" });
    await jobs.action(first.id, first.version, "cancel");
  });
  it("keeps endpoints and encrypted keys off public job responses", async () => {
    const job = await jobs.create(request()); const api = createImagesApi(jobs, createImageAssetStorage(directory));
    const response = await api(new Request(`http://localhost/api/v1/images/jobs/${job.id}`), ["jobs", job.id]);
    expect(JSON.stringify(await response.json())).not.toMatch(/backendSnapshot|baseUrl|encryptedApiKey|host.docker.internal/);
    await jobs.action(job.id, job.version, "cancel");
  });
  it("uses one cross-process lease and active remote jobs fence Chat after a lease expires", async () => {
    const a = crypto.randomUUID(), b = crypto.randomUUID(); expect(await gpu.acquire(a)).toBe(true); expect(await gpu.acquire(b)).toBe(false); await gpu.release(a);
    const job = await jobs.create(request()); const worker = crypto.randomUUID(); const claimed = await jobs.claim(worker); expect(claimed!.id).toBe(job.id);
    const active = await jobs.update(claimed!, worker, { status: "running", upstreamId: job.id });
    expect(await gpu.acquire(a, null, new Date(Date.now() + 120000))).toBe(false);
    expect(await gpu.acquire(job.id, job.id)).toBe(true);
    await jobs.update(active, worker, { status: "failed" }); await jobs.releaseJob(job.id, worker); await gpu.release(job.id);
  });
  it("encodes lease dates for postgres-js rather than relying on PGlite's implicit conversion", async () => {
    let inspected = false;
    const proxy = proxyDrizzle(async (_sql, parameters) => {
      inspected = true; expect(parameters.some((value) => value instanceof Date)).toBe(false);
      expect(parameters.filter((value) => typeof value === "string" && /^\d{4}-\d\d-\d\dT/u.test(value)).length).toBe(2);
      return { rows: [] };
    }, { schema });
    await createLocalGpuRepository(proxy).renew(crypto.randomUUID()); expect(inspected).toBe(true);
  });
  it("does not resubmit after a lost acknowledgement or an executor restart", async () => {
    const job = await jobs.create(request());
    const submit = vi.fn().mockRejectedValue(new Error("response lost")); const status = vi.fn().mockResolvedValue({ state: "missing" });
    const provider = () => ({ queue: async () => ({ queue_running: [], queue_pending: [] }), validate: async () => ({}), submit, status } as unknown as ComfyUIProvider);
    const deps = { jobs, gpu, storage: createImageAssetStorage(directory), provider };
    await imageWorkerTick(deps, crypto.randomUUID()); expect((await jobs.get(job.id)).status).toBe("submission_unknown");
    await imageWorkerTick(deps, crypto.randomUUID()); expect(submit).toHaveBeenCalledTimes(1); expect(status).toHaveBeenCalled();
    const current = await jobs.get(job.id); await jobs.action(job.id, current.version, "acknowledge-idle"); await gpu.release(job.id);
  });
  it("does not silently replace a queued workflow after a code upgrade", async () => {
    const job = await jobs.create(request());
    await db.update(schema.imageJobs).set({ data: { ...job.data, workflowHash: "old-workflow" } }).where(eq(schema.imageJobs.id, job.id));
    const submit = vi.fn();
    await imageWorkerTick({ jobs, gpu, storage: createImageAssetStorage(directory), provider: () => ({ submit } as unknown as ComfyUIProvider) }, crypto.randomUUID());
    expect((await jobs.get(job.id)).status).toBe("failed"); expect((await jobs.get(job.id)).data.error).toContain("工作流版本已变化"); expect(submit).not.toHaveBeenCalled();
  });
  it("accepts only the fixed output node and job-owned filenames", async () => {
    const job = await jobs.create(request()); const graph = buildWorkflow(job.id, job.data);
    expect(graph["57:3"].inputs.steps).toBe(8); expect(graph["57:13"].inputs.batch_size).toBe(1);
    const fetcher = vi.fn(); const provider = new ComfyUIProvider(backend, fetcher);
    await expect(provider.download(job.id, { filename: "../secret.png", subfolder: "", type: "output" })).rejects.toMatchObject({ code: "OUTPUT_INVALID" });
    expect(fetcher).not.toHaveBeenCalled(); await jobs.action(job.id, job.version, "cancel");
  });
  it("never reports success before durable storage, and retries storage without another POST", async () => {
    const job = await jobs.create(request()); const storage = createImageAssetStorage(directory);
    const save = vi.fn().mockRejectedValueOnce(new Error("disk unavailable")).mockResolvedValue({ relativePath: `${LOCAL_USER_ID}/${job.id}.png`, sha256: "a".repeat(64), byteSize: 100, width: 1024, height: 1024, mime: "image/png" });
    const submit = vi.fn().mockResolvedValue(job.id);
    const provider = () => ({ queue: async () => ({ queue_running: [], queue_pending: [] }), validate: async () => ({}), submit,
      status: async () => ({ state: "completed", output: { filename: `agent_web_${job.id}_00001_.png`, subfolder: "", type: "output" } }), download: async () => Buffer.alloc(1) } as unknown as ComfyUIProvider);
    const deps = { jobs, gpu, storage: { ...storage, save }, provider };
    await imageWorkerTick(deps, crypto.randomUUID()); await imageWorkerTick(deps, crypto.randomUUID());
    let current = await jobs.get(job.id); expect(current.status).toBe("failed"); expect(current.data.assetId).toBeNull(); expect(current.data.errorStage).toBe("save");
    await jobs.action(job.id, current.version, "retry-storage"); await imageWorkerTick(deps, crypto.randomUUID());
    current = await jobs.get(job.id); expect(current.status).toBe("succeeded"); expect((await jobs.asset(job.id)).sha256).toBe("a".repeat(64)); expect(submit).toHaveBeenCalledTimes(1);
  });
  it("rejects corrupt/truncated images and storage traversal", async () => {
    expect(() => validatePng(Buffer.from("not png"), 1024, 1024)).toThrow();
    await expect(createImageAssetStorage(directory).read("../../secret")).rejects.toMatchObject({ code: "ASSET_PATH_INVALID" });
  });
  it("refuses a destructive migration rollback after real feature data exists", async () => {
    await expect(rollbackDatabase(createPgliteMigrationDatabase(pglite), await loadMigrations())).rejects.toThrow();
    expect((await pglite.query("SELECT * FROM image_assets")).rows).toHaveLength(1);
  });
});
