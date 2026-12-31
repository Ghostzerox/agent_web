"use client";
import { useEffect, useState } from "react";
import { requestJson } from "@/lib/api/jsonRequest";
type Settings = { baseUrl: string; authMode: "none" | "bearer"; hasKey: boolean; enabled: boolean; version: number };
export function ImageBackendSettings() {
  const [settings, setSettings] = useState<Settings>({ baseUrl: "", authMode: "none", hasKey: false, enabled: true, version: 0 });
  const [key, setKey] = useState(""); const [busy, setBusy] = useState(false); const [message, setMessage] = useState("");
  useEffect(() => { void requestJson<Settings | null>("/api/v1/images/settings").then((r) => { if (r) setSettings(r); }).catch(() => setMessage("图片服务配置暂不可读。")); }, []);
  async function run(action: () => Promise<void>) { setBusy(true); setMessage(""); try { await action(); } catch (e) { setMessage(e instanceof Error ? e.message : "操作未完成。"); } finally { setBusy(false); } }
  return <details className="ui-card mt-6 p-4"><summary className="cursor-pointer text-lg font-semibold">本地图片生成 · ComfyUI</summary>
    <p className="my-3 text-sm">使用已核验的 Z-Image-Turbo INT8 固定工作流，单张、8步、CFG 1。不会下载模型或安装节点。生图入口位于聊天内。</p>
    <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void run(async () => { const saved = await requestJson<Settings>("/api/v1/images/settings", { method: "PUT", body: JSON.stringify({ baseUrl: settings.baseUrl, authMode: settings.authMode, enabled: settings.enabled, expectedVersion: settings.version, apiKey: key || undefined }) }); setSettings(saved); setKey(""); setMessage("已保存；现有排队作业继续使用提交时的配置。"); }); }}>
      <label className="grid gap-1">服务端 ComfyUI 地址<input className="ui-field" required value={settings.baseUrl} onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })} /></label>
      <label>鉴权<select className="ui-field" value={settings.authMode} onChange={(e) => setSettings({ ...settings, authMode: e.target.value as Settings['authMode'] })}><option value="none">无鉴权（本机私有服务）</option><option value="bearer">Bearer Key</option></select></label>
      {settings.authMode === "bearer" && <label>API Key（留空保留）<input className="ui-field" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>}
      <label><input type="checkbox" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} /> 允许新生图作业</label>
      <div className="flex flex-wrap gap-3"><button type="submit" className="ui-button" disabled={busy}>保存生图连接</button><button type="button" className="ui-button" disabled={busy || !settings.version} onClick={() => void run(async () => { await requestJson("/api/v1/images/test", { method: "POST" }); setMessage("已连接ComfyUI，节点、模型及采样器检查通过；尚未进行生图。"); })}>检查已保存连接与工作流</button></div>
    </form><p role="status" className="mt-3 text-sm">{message}</p>
  </details>;
}
