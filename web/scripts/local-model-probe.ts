/** Synthetic local-only protocol check. No cloud credentials or application conversations are read. */
import { OpenAICompatibleProvider } from "../lib/ai/server/modelProvider";
import { normalizeLocalEndpoint } from "../lib/ai/server/localEndpoint";
import type { ChatCompletionMessage } from "../lib/ai/messages";
const baseUrl = normalizeLocalEndpoint(process.argv[2] ?? "http://127.0.0.1:11434/v1");
if (!baseUrl.startsWith("http://")) throw new Error("This probe is for the explicitly configured private local runtime only.");
const model = process.argv[3] ?? "qwen3.5:4b-q4_K_M";
const provider = new OpenAICompatibleProvider({ baseUrl, model, apiKey: "", authMode: "none", localGpu: true,
  capabilities: { jsonMode: true, includeUsage: true, thinking: "off" } });
async function sample(messages: ChatCompletionMessage[], json = false) {
  const start = Date.now(); let firstTokenMs: number | null = null; let text = ""; let completion: unknown = null;
  for await (const event of provider.stream({ messages, ...(json ? { business: "reflection" as const } : {}) }, AbortSignal.timeout(120000))) {
    if (event.type === "delta") { firstTokenMs ??= Date.now() - start; text += event.text; } else completion = event;
  }
  return { text, firstTokenMs, durationMs: Date.now() - start, completion };
}
async function main() {
  const models = await fetch(`${baseUrl}/models`, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!models.ok) throw new Error("Models endpoint unavailable");
  const plain = await sample([{ role: "system", content: "你是中文助手。" }, { role: "system", content: "仅回答一句话。" }, { role: "user", content: "回复：本地连接成功。" }]);
  console.log(JSON.stringify({ stage: "plain", ...plain }));
  const structured = await sample([{ role: "system", content: 'Return JSON only, exactly {"connected":true,"kind":"synthetic"}.' }, { role: "user", content: "Give the JSON now." }], true);
  console.log(JSON.stringify({ stage: "json", ...structured }));
  let jsonValid = false; try { const parsed = JSON.parse(structured.text); jsonValid = parsed.connected === true && parsed.kind === "synthetic"; } catch {}
  const longMaterial = `${"Synthetic note. ".repeat(500)}\nFinal label: SYNTHETIC_END_42`;
  const long = await sample([{ role: "system", content: "Read the synthetic material and only return the final label." }, { role: "user", content: longMaterial }]);
  const controller = new AbortController(); let clientAbortObserved = false; let sawDelta = false;
  try { for await (const event of provider.stream({ messages: [{ role: "user", content: "写一篇很长的虚构旅行故事。" }] }, AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]))) {
    if (event.type === "delta") { sawDelta = true; controller.abort(); }
  } } catch { clientAbortObserved = controller.signal.aborted; }
  console.log(JSON.stringify({ verifiedAt: new Date().toISOString(), model, modelsStatus: models.status, plain, structured: { ...structured, jsonValid },
    long: { ...long, labelPresent: long.text.includes("SYNTHETIC_END_42"), inputCharacters: longMaterial.length },
    cancellation: { sawDelta, clientAbortObserved, upstreamComputationStopped: null }, gpuPeakMiB: null, tokensPerSecond: null, paidCloudCalls: 0 }, null, 2));
}
void main().catch((error: unknown) => { console.error(error instanceof Error ? error.name + ": " + error.message : "Probe failed"); process.exitCode = 1; });
