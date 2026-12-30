"use strict";

const crypto = require("node:crypto");

function createContextLedger({ projectId = null, taskId = null, maxEntries = 256, maxBytes = 1024 * 1024 } = {}) {
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 4096) {
    throw new TypeError("maxEntries must be an integer between 1 and 4096");
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1024 * 1024) {
    throw new TypeError("maxBytes must be an integer between 1 and 16 MiB");
  }
  const entries = [];
  const hashes = new Set();
  let totalBytes = 0;
  let droppedEntries = 0;
  let droppedBytes = 0;
  return Object.freeze({
    schemaVersion: 1,
    projectId,
    taskId,
    limits: Object.freeze({ maxEntries, maxBytes }),
    record({ key, content, kind = "FACT", source = null } = {}) {
      let serialized;
      if (typeof content === "string") serialized = content;
      else {
        try {
          const encoded = JSON.stringify(content ?? "");
          serialized = typeof encoded === "string" ? encoded : String(content ?? "");
        } catch {
          serialized = String(content ?? "");
        }
      }
      const bounded = (value, fallback, limit) => {
        const text = String(value ?? "");
        return text.length > 0 ? text.slice(0, limit) : fallback;
      };
      const safeKey = bounded(key, "unknown", 256);
      const safeKind = bounded(kind, "FACT", 64);
      const safeSource = source === null || source === undefined ? null : bounded(source, null, 512);
      const digest = crypto.createHash("sha256").update(serialized, "utf8").digest("hex");
      if (hashes.has(digest)) return Object.freeze({ added: false, digest, duplicate: true, key: safeKey });
      const bytes = Buffer.byteLength(serialized, "utf8");
      if (entries.length >= maxEntries || totalBytes + bytes > maxBytes) {
        const reason = entries.length >= maxEntries ? "entry-limit" : "byte-limit";
        droppedEntries += 1;
        droppedBytes += bytes;
        return Object.freeze({ added: false, digest, duplicate: false, reason, key: safeKey });
      }
      hashes.add(digest);
      const entry = Object.freeze({ key: safeKey, kind: safeKind, source: safeSource, digest, bytes });
      entries.push(entry);
      totalBytes += bytes;
      return Object.freeze({ added: true, digest, duplicate: false, key: entry.key });
    },
    snapshot() {
      return Object.freeze({ schemaVersion: 1, projectId, taskId, entries: Object.freeze([...entries]) });
    },
    totalBytes() { return totalBytes; },
    bounded() { return Object.freeze({ maxEntries, maxBytes, droppedEntries, droppedBytes, withinLimits: entries.length <= maxEntries && totalBytes <= maxBytes }); }
  });
}

module.exports = { createContextLedger };
