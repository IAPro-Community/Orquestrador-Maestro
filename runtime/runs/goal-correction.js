"use strict";

const crypto = require("node:crypto");
const { validateStoredExecutableManifest } = require("./executable-manifest");
const { createTrustedApprovalVerifier } = require("./executable-submission");
const { admitManifestBoundSubmission } = require("./manifest-admission");
const { goalChain, validateGoalLoopDecision } = require("./goal-loop-driver");
const { bad } = require("./submission-admission");

/**
 * Admit at most one correction of an assessed submission, under the goalPolicy
 * the human approved with the plan. It reuses the same manifest and receipt
 * through the normal admission path; the deterministic clientKey makes two
 * workers converge on one row. Cancelling that row ends the chain.
 */
async function admitGoalCorrection({ store, projectRoot, submissionId, now = new Date() }) {
  const rows = await store.listGoalLoopDecisions({ submissionId });
  if (!Array.isArray(rows) || rows.length > 1) throw bad("multiple or unreadable immutable Goal decisions", "GOAL_LOOP_DECISION_CONFLICT");
  const rawRecord = rows[0];
  if (!rawRecord || rawRecord.decision !== "CORRECTIVE_REVIEW") return null;
  const record = validateGoalLoopDecision(rawRecord);
  const parent = await store.getRunSubmission(submissionId);
  if (!parent || record.submissionId !== parent.id || record.projectId !== parent.projectId ||
      record.planDigest !== parent.planDigest || record.artifactDigest !== parent.artifactDigest) {
    throw bad("Goal decision does not match submission identity", "GOAL_LOOP_DECISION_CONFLICT");
  }
  const manifest = validateStoredExecutableManifest(
    await store.getExecutableManifest(parent.manifestId));
  if (!manifest.goalPolicy) return null;
  const chain = await goalChain(store, parent);
  const root = chain[0];
  if (chain.length > manifest.goalPolicy.maxCorrections ||
      now.getTime() - Date.parse(root.createdAt) >= manifest.goalPolicy.maxDurationMs) return null;
  const runOf = (taskId) => parent.correction?.preserved[taskId] ||
    (parent.taskRuns?.[taskId] ? { runId: parent.taskRuns[taskId], submissionId: parent.id } : null);
  const preserved = {}, feedbackRuns = {};
  for (const taskId of record.preservedTaskIds) preserved[taskId] = runOf(taskId);
  for (const taskId of record.affectedTaskIds) {
    if (parent.taskRuns?.[taskId]) feedbackRuns[taskId] = parent.taskRuns[taskId];
  }
  const paths = Object.values(parent.workspacePaths || { root: projectRoot });
  const primary = parent.workspacePaths?.[parent.workspaceFingerprint] || projectRoot;
  const extra = paths.filter((value) => value !== primary).map((workspacePath) => ({ workspacePath }));
  const admission = await admitManifestBoundSubmission({
    store, manifestId: manifest.id, projectRoot, workspacePath: primary,
    clientKey: "goal-" + crypto.createHash("sha256")
      .update(`${root.id}\0${chain.length}`).digest("hex").slice(0, 40),
    approvalDigest: parent.approvalDigest,
    verifyApproval: createTrustedApprovalVerifier({ store }),
    ...(extra.length ? { extraWorkspaces: extra } : {}),
    correction: {
      rootSubmissionId: root.id, parentSubmissionId: parent.id,
      iteration: chain.length, preserved, feedbackRuns
    }
  });
  return admission.submission;
}

module.exports = { admitGoalCorrection };
