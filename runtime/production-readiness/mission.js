"use strict";
// The mission's record, kept in the Mission the RunStore already holds. Everything needed to continue after a crash,
// a new account or another provider is here; nothing depends on a conversation.
const crypto = require("node:crypto");
const { createTask, createEvidence } = require("../core/entities");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const { SKILL_ID } = require("./config");

const STATUS = Object.freeze({ DISCOVERING: "planning", RESEARCHING: "planning", AUDITING: "planning", PLANNING: "planning",
  IMPLEMENTING: "running", IMPROVING: "running", VERIFYING: "verifying", REVIEWING: "verifying", BLOCKED: "blocked", PAUSED: "blocked", PRODUCTION_READY: "completed" });
const PHASES = Object.freeze(Object.keys(STATUS));
const MAX_ROUNDS_KEPT = 20;

const readinessOf = mission => mission?.metadata?.readiness?.skill === SKILL_ID ? mission.metadata.readiness : null;
const conversationName = missionId => "readiness-" + missionId.replace(/^mission-/, "").slice(0, 36);

async function createReadinessMission({ app, projectPath, config, profile }) {
  const objective = config.objective || "Levar o projeto à prontidão comprovada para produção (" + config.profileTitle + ")";
  const readiness = { skill: SKILL_ID, schemaVersion: 1, phase: "DISCOVERING", reason: null, round: 0, config, roles: config.roles, profile, exhaustedModels: [],
    usage: { calls: 0, elapsedMs: 0, inputTokens: 0, outputTokens: 0, costUSD: 0, unmeasuredCalls: 0 }, items: [], nextItem: 1, gates: {}, baseline: null, audited: null, rounds: [], review: null,
    best: null, roundsWithoutProgress: 0, attestations: {}, work: null, inFlight: null, decisions: [], verdict: null, nextAction: "Examinar o projeto" };
  const mission = await app.createMission({ workspacePath: projectPath, objective, mode: "guided", status: "planning", startedAt: new Date().toISOString(), metadata: { readiness } });
  const acceptanceCriteria = config.gates.filter(gate => gate.required).map(gate => gate.id);
  const task = createTask({ id: "task-" + mission.id, projectId: mission.projectId, description: objective, createdAt: new Date().toISOString(),
    metadata: { missionId: mission.id, skill: SKILL_ID, semanticTask: { id: "task-" + mission.id, objective, acceptanceCriteria } } });
  await app.store.saveTask(task);
  return mission;
}

// Serialises writes: stage events arrive faster than the store can flush them.
class MissionRecord {
  constructor(app, mission) {
    this.app = app; this.id = mission.id; this.projectId = mission.projectId; this.taskId = "task-" + mission.id;
    this.metadata = mission.metadata; this.state = structuredClone(readinessOf(mission)); this.queue = Promise.resolve(); this.error = null;
    this.startedAt = Date.now(); this.elapsedBefore = this.state.usage.elapsedMs;
  }
  elapsed() { return this.elapsedBefore + Date.now() - this.startedAt; }
  save() {
    this.state.usage.elapsedMs = this.elapsed();
    const readiness = structuredClone(this.state), status = STATUS[readiness.phase];
    this.queue = this.queue.then(() => this.app.updateMission(this.id, { status, ...(status === "completed" ? { completedAt: new Date().toISOString() } : {}),
      metadata: { ...this.metadata, readiness } })).catch(error => { this.error ||= error; });
    return this.queue.then(() => { if (this.error) throw this.error; });
  }
  async phase(phase, nextAction) {
    if (!STATUS[phase]) throw new TypeError("unknown readiness phase: " + phase);
    this.state.phase = phase;
    if (nextAction) this.state.nextAction = nextAction;
    await this.save();
    await this.app.record(null, "readiness.phase", { missionId: this.id, phase, round: this.state.round, nextAction: this.state.nextAction });
  }
  decide(what, why) {
    this.state.decisions.push({ at: new Date().toISOString(), round: this.state.round, what: sanitizeDiagnostic(what, { maxChars: 300 }), why: sanitizeDiagnostic(why, { maxChars: 400 }) });
    this.state.decisions = this.state.decisions.slice(-100);
  }
  async evidence(type, content, metadata = {}, acceptanceCriterion) {
    return this.app.store.saveEvidence(createEvidence({ id: "evidence-" + crypto.randomUUID(), taskId: this.taskId, type, content: sanitizeDiagnostic(content, { maxChars: 2000 }) || type,
      producer: SKILL_ID, acceptanceCriterion, createdAt: new Date().toISOString(), metadata: { missionId: this.id, round: this.state.round, ...metadata } }));
  }
  addItem(item) {
    const id = "R" + this.state.nextItem++;
    const full = { id, status: "open", attempts: [], files: [], openedRound: this.state.round, ...item };
    this.state.items.push(full);
    return full;
  }
  closeRound(summary) { this.state.rounds = [...this.state.rounds, summary].slice(-MAX_ROUNDS_KEPT); }
}

module.exports = { PHASES, STATUS, readinessOf, conversationName, createReadinessMission, MissionRecord };
