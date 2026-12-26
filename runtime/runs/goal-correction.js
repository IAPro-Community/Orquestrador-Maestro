"use strict";

const crypto = require("node:crypto");
const { validateStoredExecutableManifest } = require("./executable-manifest");
const { createTrustedApprovalVerifier } = require("./executable-submission");
const { admitManifestBoundSubmission } = require("./manifest-admission");
const { goalChain } = require("./goal-loop-driver");

/**
 * Admit at most one correction of an assessed submission, under the goalPolicy
 * the human approved with the plan. It reuses the same manifest and receipt
 * through the normal admission path; the deterministic clientKey makes two
 * workers converge on one row. Cancelling that row ends the chain.
 */
async function admitGoalCorrection({ store, projectRoot, submissionId, now = new Date() }) {
  const [record] = await store.listGoalLoopDecisions({ submissionId });
  if (record?.decision !== "CORRECTIVE_REVIEW") return null;
  const parent = await store.getRunSubmission(submissionId);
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
