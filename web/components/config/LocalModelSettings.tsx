"use client";
import { useEffect, useState } from "react";
import { requestJson } from "@/lib/api/jsonRequest";
import type { ModelProfileInput, ModelProfileSummary } from "@/lib/ai/modelProfiles";
import { listModelProfiles, saveModelProfile, testModelProfile } from "@/lib/api/modelProfilesClient";

const initial: ModelProfileInput = { name: "本地 Qwen 4B", provider: "ollama", baseUrl: "", model: "qwen3.5:4b-q4_K_M", authMode: "none",
  enabled: true, capabilities: { jsonMode: true, includeUsage: true, thinking: "off" } };
export function LocalModelSettings() {
  const [profiles, setProfiles] = useState<ModelProfileSummary[]>([]); const [form, setForm] = useState(initial);
  const [editing, setEditing] = useState<ModelProfileSummary | null>(null); const [busy, setBusy] = useState(false); const [message, setMessage] = useState("");
  async function reload() { const result = await listModelProfiles(); setProfiles(result.profiles); }
  useEffect(() => { void listModelProfiles().then((r) => setProfiles(r.profiles)).catch(() => setMessage("本地模型配置暂不可读，请检查服务端版本。")); }, []);
  async function run(action: () => Promise<void>) { setBusy(true); setMessage(""); try { await action(); } catch (e) { setMessage(e instanceof Error ? e.message : "配置操作失败。"); } finally { setBusy(false); } }
  return <details className="ui-card mt-6 p-4"><summary className="cursor-pointer text-lg font-semibold">本地文本模型（独立于现有业务默认模型）</summary>
    <p className="my-3 text-sm">保存后在聊天中显式选择。不会替换云端凭据或后台任务模型。地址由服务端访问；Docker 中使用 host.docker.internal。</p>
    <ul className="mb-4 space-y-2">{profiles.map((profile) => <li key={profile.id} className="flex flex-wrap items-center gap-3"><span>{profile.name} · {profile.model}{!profile.enabled && "（停用）"}</span>
      <button className="ui-button" disabled={busy} onClick={() => void run(async () => { const detail = await requestJson<ModelProfileInput & ModelProfileSummary>(`/api/v1/model/profiles/${profile.id}`); setEditing(profile); setForm({ name: detail.name, provider: detail.provider, baseUrl: detail.baseUrl, model: detail.model, authMode: detail.authMode, capabilities: detail.capabilities, enabled: detail.enabled }); })}>编辑</button>
      <button className="ui-button" disabled={busy} onClick={() => void run(async () => { await requestJson(`/api/v1/model/profiles/${profile.id}`, { method: "DELETE", body: JSON.stringify({ expectedVersion: profile.version }) }); await reload(); setMessage("已删除；历史消息仍可读取。"); })}>删除配置</button></li>)}</ul>
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { const body = { ...form, apiKey: form.apiKey || undefined };
      if (editing) await requestJson(`/api/v1/model/profiles/${editing.id}`, { method: "PATCH", body: JSON.stringify({ ...body, expectedVersion: editing.version }) }); else await saveModelProfile(body);
      setEditing(null); setForm(initial); await reload(); setMessage("已保存到服务端；请在聊天中选择模型。"); }); }}>
      {([['name','配置名称'],['provider','Provider'],['baseUrl','服务端 Base URL'],['model','Model ID']] as const).map(([key,label]) => <label key={key} className="grid gap-1 text-sm">{label}<input className="ui-field" required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>)}
      <label className="grid gap-1 text-sm">鉴权<select className="ui-field" value={form.authMode} onChange={(e) => setForm({ ...form, authMode: e.target.value as "none" | "bearer", apiKey: undefined })}><option value="none">无鉴权（本机私有服务）</option><option value="bearer">Bearer Key</option></select></label>
      {form.authMode === "bearer" && <label className="grid gap-1 text-sm">API Key（编辑时留空保留）<input type="password" autoComplete="off" className="ui-field" value={form.apiKey ?? ""} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} /></label>}
      <div className="flex flex-wrap gap-3 sm:col-span-2">{([['jsonMode','JSON模式'],['includeUsage','返回Token用量']] as const).map(([key,label]) => <label key={key}><input type="checkbox" checked={form.capabilities[key]} onChange={(e) => setForm({ ...form, capabilities: { ...form.capabilities, [key]: e.target.checked } })} /> {label}</label>)}
        <label><input type="checkbox" checked={form.capabilities.thinking === "off"} onChange={(e) => setForm({ ...form, capabilities: { ...form.capabilities, thinking: e.target.checked ? "off" : "default" } })} /> 关闭thinking（已核验Ollama支持）</label>
        <label><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> 启用</label></div>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><button type="submit" className="ui-button" disabled={busy}>{editing ? "保存修改" : "新增本地模型"}</button>
        <button type="button" className="ui-button" disabled={busy} onClick={() => void run(async () => { const result = await testModelProfile({ ...form, apiKey: form.apiKey || undefined }); setMessage(result.modelAvailable ? "目录连接成功，模型存在；此检查不进行推理。" : "已连通，但目录中没有此Model ID。"); })}>检查连接与模型目录</button>
        {editing && <button type="button" className="ui-button" onClick={() => { setEditing(null); setForm(initial); }}>结束编辑</button>}</div>
    </form><p role="status" className="mt-3 text-sm">{message}</p>
  </details>;
}
