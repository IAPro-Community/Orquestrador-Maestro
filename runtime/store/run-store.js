"use strict";

class RunStore {
  constructor() {
    if (new.target === RunStore) throw new TypeError("RunStore is an abstract contract");
  }

  async initialize() { throw new Error("RunStore.initialize must be implemented"); }
  async createProject() { throw new Error("RunStore.createProject must be implemented"); }
  async saveMission() { throw new Error("RunStore.saveMission must be implemented"); }
  async saveTask() { throw new Error("RunStore.saveTask must be implemented"); }
  async saveRun() { throw new Error("RunStore.saveRun must be implemented"); }
  async putExecutableManifest() { throw new Error("RunStore.putExecutableManifest must be implemented"); }
  async getExecutableManifest() { throw new Error("RunStore.getExecutableManifest must be implemented"); }
  async listExecutableManifests() { throw new Error("RunStore.listExecutableManifests must be implemented"); }
  async saveApprovalReceipt() { throw new Error("RunStore.saveApprovalReceipt must be implemented"); }
  async getApprovalReceipt() { throw new Error("RunStore.getApprovalReceipt must be implemented"); }
  async saveGoalLoopDecision() { throw new Error("RunStore.saveGoalLoopDecision must be implemented"); }
  async listGoalLoopDecisions() { throw new Error("RunStore.listGoalLoopDecisions must be implemented"); }
  async admitRunSubmission() { throw new Error("RunStore.admitRunSubmission must be implemented"); }
  async getRunSubmission() { throw new Error("RunStore.getRunSubmission must be implemented"); }
  async listRunSubmissions() { throw new Error("RunStore.listRunSubmissions must be implemented"); }
  async claimRunSubmission() { throw new Error("RunStore.claimRunSubmission must be implemented"); }
  async pauseRunSubmissionCorrection() { throw new Error("RunStore.pauseRunSubmissionCorrection must be implemented"); }
  async bindPreparedRunSubmission() { throw new Error("RunStore.bindPreparedRunSubmission must be implemented"); }
  async renewRunSubmissionLease() { throw new Error("RunStore.renewRunSubmissionLease must be implemented"); }
  async markRunSubmissionDispatched() { throw new Error("RunStore.markRunSubmissionDispatched must be implemented"); }
  async finishRunSubmission() { throw new Error("RunStore.finishRunSubmission must be implemented"); }
  async requestRunSubmissionCancellation() { throw new Error("RunStore.requestRunSubmissionCancellation must be implemented"); }
  async quarantineExpiredRunSubmission() { throw new Error("RunStore.quarantineExpiredRunSubmission must be implemented"); }
  async saveStep() { throw new Error("RunStore.saveStep must be implemented"); }
  async saveExecution() { throw new Error("RunStore.saveExecution must be implemented"); }
  async appendEvent() { throw new Error("RunStore.appendEvent must be implemented"); }
  async saveArtifact() { throw new Error("RunStore.saveArtifact must be implemented"); }
  async saveEvidence() { throw new Error("RunStore.saveEvidence must be implemented"); }
  async getEvidence() { throw new Error("RunStore.getEvidence must be implemented"); }
  async listEvidence() { throw new Error("RunStore.listEvidence must be implemented"); }
  async saveVerification() { throw new Error("RunStore.saveVerification must be implemented"); }
  async saveTerminal() { throw new Error("RunStore.saveTerminal must be implemented"); }
  async saveProjectSnapshot() { throw new Error("RunStore.saveProjectSnapshot must be implemented"); }
  async saveIntentSession() { throw new Error("RunStore.saveIntentSession must be implemented"); }
  async saveMissionBrief() { throw new Error("RunStore.saveMissionBrief must be implemented"); }
  async saveTaskGraph() { throw new Error("RunStore.saveTaskGraph must be implemented"); }
  async listTaskGraphs() { throw new Error("RunStore.listTaskGraphs must be implemented"); }
  async saveAttention() { throw new Error("RunStore.saveAttention must be implemented"); }
  async getAttention() { throw new Error("RunStore.getAttention must be implemented"); }
  async listAttention() { throw new Error("RunStore.listAttention must be implemented"); }
  async getLatestProjectSnapshot() { throw new Error("RunStore.getLatestProjectSnapshot must be implemented"); }
  async getIntentSession() { throw new Error("RunStore.getIntentSession must be implemented"); }
  async getMissionBrief() { throw new Error("RunStore.getMissionBrief must be implemented"); }
  async getTaskGraph() { throw new Error("RunStore.getTaskGraph must be implemented"); }
}

module.exports = { RunStore };
