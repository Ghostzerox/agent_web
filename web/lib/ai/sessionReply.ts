import { buildAgentPrompt } from "@/lib/agent/promptBuilder";
import type { Session } from "@/lib/conversation/session";
import type { SearchMode } from "@/lib/search/webSearch";
import type { PromptEnvelope, PromptTrigger } from "./promptEnvelope";
import type { MessageCitation, ResponseVerification } from "./messages";
import { sendChatMessage } from "./chatService";

/** Shared send/retry generation protocol; persistence remains with the caller. */
export async function streamSessionReply(options: {
  session: Session; trigger: PromptTrigger; signal: AbortSignal;
  searchMode: SearchMode; knowledgeCollectionIds: string[]; useSummary: boolean;
  onDelta: (text: string, provisionalId: string) => void;
  onEnvelope: (envelope: PromptEnvelope) => void;
  modelProfileId?: string | null;
  onStatus?: (message: string) => void;
}): Promise<{ reply: string; citations: MessageCitation[]; verification: ResponseVerification | null; model: string | null }> {
  options.signal.throwIfAborted();
  const provisionalId = crypto.randomUUID();
  let citations: MessageCitation[] = [];
  let verification: ResponseVerification | null = null;
  let model: string | null = null;
  const { session } = options;
  const reply = await sendChatMessage(
    buildAgentPrompt({ session, memory: [] }),
    { trigger: options.trigger, conversation: { id: session.id, title: session.title, activeLeafId: session.activeLeafId },
      searchMode: options.searchMode, knowledgeCollectionIds: options.knowledgeCollectionIds, useSummary: options.useSummary, modelProfileId: options.modelProfileId },
    options.signal,
    (_delta, text) => options.onDelta(text, provisionalId),
    (envelope) => { model = envelope.provider.model; options.onEnvelope(envelope); },
    (value) => { citations = value; },
    (value) => { verification = value; },
    options.onStatus,
  );
  options.signal.throwIfAborted();
  return { reply, citations, verification, model };
}
