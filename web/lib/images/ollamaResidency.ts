import { decryptApiKey } from "@/lib/ai/server/credentialCipher";
import { normalizeLocalEndpoint } from "@/lib/ai/server/localEndpoint";

/** Read only. We never unload models belonging to Open WebUI, CLI or another application. */
export async function inspectOllamaResidency(profiles: Array<{ provider: string; enabled: boolean; baseUrl: string; authMode: "none" | "bearer"; encryptedApiKey: string | null }>, fetcher: typeof fetch = fetch): Promise<string | null> {
  const endpoints = new Set<string>();
  for (const profile of profiles) {
    if (!profile.enabled || profile.provider.toLowerCase() !== "ollama") continue;
    const base = normalizeLocalEndpoint(profile.baseUrl).replace(/\/v1$/u, "");
    if (endpoints.has(base)) continue; endpoints.add(base);
    try {
      const response = await fetcher(`${base}/api/ps`, { redirect: "error", signal: AbortSignal.timeout(5000),
        headers: profile.authMode === "bearer" && profile.encryptedApiKey ? { authorization: `Bearer ${decryptApiKey(profile.encryptedApiKey)}` } : {} });
      if (!response.ok) return "等待核对Ollama驻留模型；未提交生图，也未卸载任何模型。";
      const body = await response.json(); if (!Array.isArray(body.models)) return "Ollama驻留状态未知，请检查本地服务。";
      if (body.models.some((model: { size_vram?: number }) => typeof model.size_vram !== "number" || model.size_vram > 0))
        return "等待Ollama模型自然释放显存（可能需数分钟）；未自动卸载。可继续使用云端聊天。";
    } catch { return "Ollama暂不可达，无法核对显存归属；生图保持排队。"; }
  }
  return null;
}
