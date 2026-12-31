"use client";
import { useEffect, useState } from "react";
import { AppLink } from "@/components/platform/AppLink";
import { getChatModelChoice, setChatModelChoice } from "@/lib/api/modelProfilesClient";
import type { ChatModelChoice } from "@/lib/ai/modelProfiles";

export function ChatModelSelector({ conversationId, disabled, onSelect }: {
  conversationId: string; disabled: boolean; onSelect: (id: string | null) => void;
}) {
  const [choice, setChoice] = useState<ChatModelChoice | null>(null); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { let active = true; void getChatModelChoice(conversationId).then((next) => {
    if (!Array.isArray(next.profiles)) throw new Error("Invalid model choice response");
    if (active) { setChoice(next); onSelect(next.selectedProfileId); }
  }).catch(() => { if (active) setError("无法读取模型选择，请重试；未自动切换模型。"); }); return () => { active = false; }; }, [conversationId, onSelect]);
  return <div className="space-y-1 border-b border-[var(--workspace-border)] px-3 py-2 text-xs sm:px-6">
    <label className="flex flex-wrap items-center gap-2">本会话模型<select aria-label="本会话模型" className="ui-field max-w-xs" disabled={disabled || saving || !choice} value={choice?.selectedProfileId ?? ""} onChange={async (event) => {
      if (!choice) return; setSaving(true); setError("");
      try { const next = await setChatModelChoice(conversationId, event.target.value || null, choice.selectionVersion); setChoice({ ...choice, ...next }); onSelect(next.selectedProfileId); }
      catch (reason) { setError(reason instanceof Error ? reason.message : "模型切换失败，请重新读取。"); }
      finally { setSaving(false); }
    }}><option value="">现有云端 / 业务默认模型</option>{choice?.profiles.map((profile) => <option key={profile.id} value={profile.id} disabled={!profile.enabled}>{profile.name} · {profile.model}{!profile.enabled ? "（停用）" : ""}</option>)}</select><AppLink href="/api-key" className="underline">管理模型</AppLink></label>
    <p className="text-[var(--workspace-muted)]">仅改变本会话后续请求，学习 / 游戏 / 定时任务仍用原配置。本地适合轻量对话，专业与复杂推理建议选择云端；失败不会自动付费切换。</p>
    {error && <p role="alert">{error}</p>}
  </div>;
}
