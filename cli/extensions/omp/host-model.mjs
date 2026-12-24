// Loaded only into the OMP install that maestro-cli owns. OMP warns "No default model selected" when it has no model
// of its own, which Maestro never needs. This local stand-in gives it one: it calls nothing and only says what to do
// if someone talks to plain OMP. Any model the user adds with /login is preferred over it.
import { createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";

const TEXT = "O OMP não tem um modelo próprio configurado. Use /login para adicionar um, ou abra /maestro e volte ao Maestro, " +
  "que usa os programas em que você já entrou.";
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function reply(model) {
  const stream = createAssistantMessageEventStream();
  const message = { role: "assistant", content: [{ type: "text", text: TEXT }], api: model.api, provider: model.provider,
    model: model.id, usage: { ...zero, totalTokens: 0, cost: { ...zero, total: 0 } }, stopReason: "stop", timestamp: Date.now() };
  queueMicrotask(() => {
    stream.push({ type: "start", partial: message });
    stream.push({ type: "text_start", contentIndex: 0, partial: message });
    stream.push({ type: "text_delta", contentIndex: 0, delta: TEXT, partial: message });
    stream.push({ type: "text_end", contentIndex: 0, content: TEXT, partial: message });
    stream.push({ type: "done", reason: "stop", message });
  });
  return stream;
}

export default function hostModel(pi) {
  pi.registerProvider("maestro", {
    baseUrl: "http://127.0.0.1:0", apiKey: "local-no-key", api: "maestro-local", streamSimple: reply,
    models: [{ id: "sem-modelo", name: "Sem modelo do OMP", reasoning: false, input: ["text"], cost: zero,
      contextWindow: 8192, maxTokens: 256 }]
  });
}
