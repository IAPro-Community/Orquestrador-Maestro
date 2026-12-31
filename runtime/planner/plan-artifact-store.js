"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MISSIONS_DIR = "DEV";
const MISSIONS_SUBDIR = "MISSIONS";
const PLAN_FILENAME = "PLAN.md";

const MAX_PLAN_ARTIFACT_BYTES = 2 * 1024 * 1024;
const O_NOFOLLOW = fs.constants.O_NOFOLLOW || 0;

function safeMissionId(missionId) {
  if (typeof missionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(missionId) || missionId.includes("..")) {
    throw new TypeError("missionId must be an opaque identifier");
  }
  return missionId;
}

// Windows has no O_NOFOLLOW, so opening alone would follow a link.
function refuseLink(filePath) {
  if (fs.lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()) throw new TypeError("PLAN.md must be a regular file");
}

class PlanArtifactStore {
  constructor({ workspacePath } = {}) {
    if (!workspacePath || typeof workspacePath !== "string") {
      throw new TypeError("workspacePath is required");
    }
    this.workspacePath = path.resolve(workspacePath);
  }

  _missionDirectory(missionId, { create = false } = {}) {
    safeMissionId(missionId);
    let root;
    try {
      root = fs.realpathSync(this.workspacePath);
    } catch (error) {
      if (!create && error.code === "ENOENT") return null;
      if (create && error.code === "ENOENT") {
        fs.mkdirSync(this.workspacePath, { recursive: true });
        root = fs.realpathSync(this.workspacePath);
      } else {
        throw error;
      }
    }
    let current = root;
    for (const part of [MISSIONS_DIR, MISSIONS_SUBDIR, missionId]) {
      current = path.join(current, part);
      if (create) {
        try {
          fs.mkdirSync(current);
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
      }
      let info;
      try {
        info = fs.lstatSync(current);
      } catch (error) {
        if (!create && error.code === "ENOENT") return null;
        throw error;
      }
      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new TypeError("plan artifact path must use real directories");
      }
    }
    return current;
  }

  missionDir(missionId) {
    return this._missionDirectory(missionId);
  }

  planArtifactPath(missionId) {
    safeMissionId(missionId);
    return path.join(this.workspacePath, MISSIONS_DIR, MISSIONS_SUBDIR, missionId, PLAN_FILENAME);
  }

  async writePlanArtifact(missionId, content) {
    if (typeof content !== "string") {
      throw new TypeError("content must be a string");
    }
    if (Buffer.byteLength(content, "utf8") > MAX_PLAN_ARTIFACT_BYTES) {
      throw new TypeError("plan content exceeds the 2 MiB bound");
    }

    const dir = this._missionDirectory(missionId, { create: true });
    const filePath = path.join(dir, PLAN_FILENAME);
    let fd;
    try {
      refuseLink(filePath);
      // Open without O_TRUNC so a hardlinked/special target is validated
      // before any byte of the existing file can be destroyed.
      fd = fs.openSync(filePath, fs.constants.O_WRONLY | fs.constants.O_CREAT | O_NOFOLLOW, 0o600);
      const info = fs.fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1) throw new TypeError("PLAN.md must be a regular file");
      fs.ftruncateSync(fd, 0);
      fs.writeFileSync(fd, content, { encoding: "utf8" });
    } catch (error) {
      if (error.code === "ELOOP") throw new TypeError("PLAN.md must be a regular file");
      throw error;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    return Object.freeze({ written: true, path: filePath, missionId });
  }

  async readPlanArtifact(missionId) {
    const dir = this._missionDirectory(missionId);
    if (!dir) {
      return Object.freeze({ exists: false, content: "", path: this.planArtifactPath(missionId), missionId });
    }
    const filePath = path.join(dir, PLAN_FILENAME);
    let fd;
    try {
      refuseLink(filePath);
      fd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW);
      const info = fs.fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.size > MAX_PLAN_ARTIFACT_BYTES) {
        throw new TypeError("PLAN.md must be a bounded regular file");
      }
      const content = fs.readFileSync(fd, "utf8");
      return Object.freeze({ exists: true, content, path: filePath, missionId });
    } catch (error) {
      if (error.code === "ENOENT") {
        return Object.freeze({ exists: false, content: "", path: filePath, missionId });
      }
      if (error.code === "ELOOP") throw new TypeError("PLAN.md must be a regular file");
      throw error;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
}

module.exports = { PlanArtifactStore };
