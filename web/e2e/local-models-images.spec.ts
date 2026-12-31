import { test, expect } from "@playwright/test";
const appPath = (path: string) => process.env.LOCAL_MODELS_MOBILE_BUNDLE === "true" ? `/#${path}` : path;

test("mobile Chat explicitly selects local models and retains asynchronous image jobs on refresh", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const conversationId = "11111111-1111-4111-8111-111111111111";
  const profileId = "22222222-2222-4222-8222-222222222222";
  const conversation = { id: conversationId, title: "合成本地验收", mode: "auto", version: 1, activeLeafMessageId: null, updatedAt: new Date().toISOString(), messages: [] };
  let selected: string | null = null; let jobs: unknown[] = []; let posts = 0;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    const reply = (data: unknown) => route.fulfill({ json: { data } });
    if (path === "/api/v1/conversations") return reply([conversation]);
    if (path === `/api/v1/conversations/${conversationId}`) return reply(conversation);
    if (path === "/api/v1/model/profiles/selection") { selected = request.postDataJSON().profileId; return reply({ selectedProfileId: selected, selectionVersion: 1 }); }
    if (path === "/api/v1/model/profiles") return reply({ profiles: [{ id: profileId, name: "本地模型", model: "synthetic-qwen", enabled: true }], selectedProfileId: selected, selectionVersion: 0 });
    if (path === "/api/v1/images/jobs" && request.method() === "POST") {
      posts++; const body = request.postDataJSON(); jobs = [{ id: body.requestId, conversationId, parentMessageId: null, status: "queued", version: 1,
        data: { prompt: body.prompt, width: body.width, height: body.height, seed: 1, model: "synthetic-image", error: null, assetId: null,
          timings: { queueMs: null, generationMs: null, storageMs: null } } }]; return reply(jobs[0]);
    }
    if (path === "/api/v1/images/jobs") return reply(jobs);
    if (path === "/api/v1/model/status") return reply({ configured: true });
    return reply([]);
  });
  await page.goto(appPath("/chat"));
  await page.getByLabel("本会话模型").selectOption(profileId);
  await expect(page.getByLabel("本会话模型")).toHaveValue(profileId);
  await page.getByRole("button", { name: "生成图片", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "生成图片" });
  await dialog.getByLabel("图片描述").fill("合成测试：蓝色球体");
  await dialog.getByRole("button", { name: "确认生成一张图片" }).click();
  await expect(page.getByText("排队中 · 1024 × 1024")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("本会话模型")).toHaveValue(profileId);
  await expect(page.getByText("合成测试：蓝色球体")).toBeVisible();
  expect(posts).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("configuration keeps local text and image services separate from the business default", async ({ page }) => {
  let cloudWrites = 0; let localBody: unknown = null;
  await page.route("**/api/v1/**", (route) => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (path === "/api/v1/model/credentials") {
      if (request.method() !== "GET") cloudWrites++;
      return route.fulfill({ json: { data: { configured: true, source: "vault", provider: "cloud", model: "existing-model", baseUrl: "https://cloud.example/v1", apiKeyHint: "saved", version: 1, missing: [] } } });
    }
    if (path === "/api/v1/model/profiles" && request.method() === "POST") { localBody = request.postDataJSON(); return route.fulfill({ json: { data: { id: crypto.randomUUID() } } }); }
    return route.fulfill({ json: { data: path === "/api/v1/model/profiles" ? { profiles: [] } : null } });
  });
  await page.goto(appPath("/api-key"));
  await page.getByText("本地文本模型（独立于现有业务默认模型）", { exact: true }).click();
  const local = page.locator("details").filter({ has: page.getByRole("button", { name: "新增本地模型" }) });
  await local.getByLabel("服务端 Base URL").fill("http://host.docker.internal:11434/v1");
  await local.getByRole("button", { name: "新增本地模型" }).click();
  await expect(page.getByText("已保存到服务端；请在聊天中选择模型。", { exact: true })).toBeVisible();
  expect(localBody).toMatchObject({ authMode: "none", capabilities: { thinking: "off" } });
  expect(cloudWrites).toBe(0);
});
