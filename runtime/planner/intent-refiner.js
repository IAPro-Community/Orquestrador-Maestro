"use strict";

const { parseRefinementProposal } = require("./proposal-parser");
const { validateProposal, applyProposal } = require("./proposal-validator");

const { jsonEvents, codexFailed } = require("../providers/model-lock");
const { finalResponse, resultReason } = require("../interaction/task-session");

// All classic interview and planning requests are read-only. Only these
// adapters implement the session plan policy. Do not change execution calls.
function planningScope(providerId, workspacePath) {
  return ["claude", "codex", "agy", "opencode"].includes(providerId)
    ? { workspacePath, sessionStage: "plan" }
    : { workspacePath };
}

async function providerInstalled(provider) {
  try {
    const status = await provider?.detect?.();
    return status === true || status?.installed === true;
  } catch {
    return false;
  }
}

function planningOutput(result) {
  const stdout = result?.stdout || "";
  // CLI exit zero alone is insufficient. A provider can emit a terminal
  // failure after a partial answer. Never include raw account diagnostics.
  const events = jsonEvents(stdout);
  const failed = codexFailed(events) || events.some(event =>
    event.event === "error" || (event.error && event.type !== "error") || (event.type === "result" && (event.is_error || event.subtype?.startsWith?.("error"))) ||
    (event.event === "result" && event.result?.status && event.result.status !== "SUCCESS"));
  if (!result || failed || result.error || result.timedOut || result.cancelled || result.signal ||
      (result.exitCode != null && result.exitCode !== 0)) {
    const code = resultReason({ execution: result, stageBlock: "PROVIDER_REPORTED_ERROR" });
    throw Object.assign(new Error(code + " · A chamada ao provedor falhou durante o planejamento."), { code });
  }
  // Prefer the final message over deltas, intermediate notes and tool output.
  return finalResponse(stdout) ?? stdout;
}

class IntentRefiner {
  constructor({ aiProvider, application, taskRelevantContext, workspacePath = process.cwd() }) {
    this.providerId = aiProvider;
    this.app = application;
    this.context = taskRelevantContext;
    this.workspacePath = workspacePath;
  }

  async refine(intentSpec, clarification = null) {
    const provider = this.app.providers.get(this.providerId);
    if (!await providerInstalled(provider)) return intentSpec;

    const specState = {
      objective: intentSpec.objective || intentSpec.intent,
      requirements: intentSpec.requirements || [],
      constraints: intentSpec.constraints || [],
      userDecisions: intentSpec.userDecisions || [],
      unknowns: (intentSpec.unknowns || []).map(u => ({
        id: u.id,
        dimension: u.dimension,
        description: u.description,
        status: u.status,
        blocking: u.blocking
      }))
    };

    const clarificationBlock = clarification
      ? `Latest human clarification (authoritative USER_DECISION — NOT an AI inference, NOT a project FACT):
question dimension: ${clarification.blocker ? clarification.blocker.dimension : "unknown"}
question: ${clarification.blocker ? clarification.blocker.description : ""}
human answer: ${clarification.answer}`
      : "No human clarification available for this round.";

    const systemPrompt = `You are a Senior Software Architect. Return ONLY a JSON object of type RefinementProposal.
Intent: ${intentSpec.objective || intentSpec.intent}
Current IntentSpec state:
${JSON.stringify(specState, null, 2)}
Context: ${JSON.stringify(this.context)}

${clarificationBlock}

Rules:
- The human clarification (when present) is an authoritative USER_DECISION. Extract EVERY concrete statement from it into addRequirements and addConstraints. Do not treat it as an AI inference and do not restate it as a project FACT.
- Do NOT invent new requirements or constraints from the project context alone; only derive structure from the intent, the human clarification, or evidence present in Context.
- Disambiguate USER DECISIONS (e.g. "use existing persistence") from FACTS (e.g. "project currently uses MongoDB"). A user decision must not be reported as a fact about the project.
- Only add detectedUnknowns with blocking: true for genuinely unresolved, evidence-based concerns. If a concern was already answered, do not re-open it; use a NEW id for genuinely new concerns.
If the intent is vague, propose detectedUnknowns with blocking: true.
Schema:
{
  "updates": { "objective": "string" },
  "addRequirements": ["string"],
  "addConstraints": ["string"],
  "detectedUnknowns": [{ "id": "string", "dimension": "string", "description": "string", "status": "OPEN", "blocking": true }],
  "question": null,
  "recommendation": null
}`;

    let lastError = null;
    let validProposal = null;

    for (let attempt = 1; attempt <= 3; attempt++) {
      const handle = await provider.execute({
        prompt: systemPrompt,
        model: "default",
        ...planningScope(this.providerId, this.workspacePath)
      });
      const output = planningOutput(await handle.result);
      try {
        const parsed = parseRefinementProposal(output);
        validProposal = validateProposal(parsed, intentSpec, this.context);
        break; // Success!
      } catch (e) {
        lastError = e;
        // Continue to retry on parser/validation failure
      }
    }

    if (!validProposal) {
      throw lastError; // Exhausted retries, ABORT
    }

    const newSpec = applyProposal(intentSpec, validProposal);

    return newSpec;
  }
}

module.exports = {
  IntentRefiner, planningScope, providerInstalled, planningOutput
};
