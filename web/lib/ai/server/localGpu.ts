import type { ModelProvider } from "./modelProvider";
import { ModelProviderError } from "./modelProvider";
import type { createLocalGpuRepository } from "@/lib/repositories/localGpuRepository";

export function waitForLocalResource(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const abort = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, milliseconds);
    signal?.addEventListener("abort", abort, { once: true });
  });
}
export function coordinateLocalProvider(provider: ModelProvider, gpu: ReturnType<typeof createLocalGpuRepository>, timeoutMs = 300000): ModelProvider {
  return { async *stream(request, signal) {
    const holder = crypto.randomUUID(); const started = Date.now();
    while (!await gpu.acquire(holder)) {
      if (Date.now() - started >= timeoutMs) throw new ModelProviderError("PROVIDER_UNAVAILABLE", "本地GPU仍被占用或有待核对的图片作业，请稍后重试；未调用云端。", false);
      await waitForLocalResource(500, signal);
    }
    const controller = new AbortController(); const upstreamSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let renewing = false;
    const timer = setInterval(() => {
      if (renewing) return; renewing = true;
      void gpu.renew(holder).then((ok) => { if (!ok) controller.abort(new Error("GPU lease lost")); })
        .catch(() => controller.abort(new Error("GPU lease unavailable"))).finally(() => { renewing = false; });
    }, 10000);
    try { upstreamSignal.throwIfAborted(); yield* provider.stream(request, upstreamSignal); }
    catch (error) {
      if (controller.signal.aborted && !signal?.aborted) throw new ModelProviderError("PROVIDER_UNAVAILABLE", "本地GPU租约中断，请检查数据库后重试；没有切换到云端。", true);
      throw error;
    }
    finally { clearInterval(timer); await gpu.release(holder); }
  } };
}
