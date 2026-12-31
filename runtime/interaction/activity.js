"use strict";
// Turns a harness's own event stream into one short line about what it is doing now ("editando form.js").
// Only the kind of tool and a project path are used: never model text, commands, output or paths outside the task.
const path = require("node:path");
const fs = require("node:fs");

function canonicalPath(value) {
  let current = path.resolve(value);
  const suffix = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(value);
    suffix.unshift(path.basename(current));
    current = parent;
  }
  try { return path.join(fs.realpathSync(current), ...suffix); }
  catch { return path.resolve(value); }
}

const VERBS = [[/^(?:read|view|cat|open|notebookread|read_file|view_file)$/i, "lendo"], [/^(?:edit|write|multiedit|patch|apply_patch|write_file|replace|str_replace.*|file_change|create_file)$/i, "editando"],
  [/^(?:glob|grep|ls|list|search|find.*|codebase_search|grep_search|list_dir)$/i, "procurando no projeto"], [/^(?:bash|shell|command_execution|run_command)$/i, "executando um comando"]];

function relative(value, workspace) {
  if (typeof value !== "string" || !value || value.length > 1000) return "";
  const full = canonicalPath(path.resolve(workspace, value));
  const rel = path.relative(canonicalPath(workspace), full);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || !/^[^\x00-\x1f\x7f]{1,240}$/.test(rel)) return "";
  return rel.split(path.sep).join("/");
}
function describe(tool, file, workspace) {
  const verb = VERBS.find(([pattern]) => pattern.test(String(tool || "")))?.[1];
  if (!verb) return null;
  const name = relative(file, workspace);
  return verb === "lendo" || verb === "editando" ? verb + (name ? " " + name : " arquivos") : verb;
}

function activityOf(event, workspace) {
  if (!event || typeof event !== "object") return null;
  // Claude Code
  if (event.type === "assistant") {
    const tool = event.message?.content?.filter?.(part => part?.type === "tool_use").at(-1);
    return tool ? describe(tool.name, tool.input?.file_path ?? tool.input?.path, workspace) : null;
  }
  // Codex
  if (event.type === "item.started" || event.type === "item.completed") {
    const item = event.item || {};
    return item.type === "file_change" || item.type === "command_execution" ? describe(item.type, item.changes?.[0]?.path, workspace) : null;
  }
  // OpenCode
  if (event.type === "tool_use" || event.type === "tool") {
    const input = event.part?.state?.input || {};
    return describe(event.part?.tool, input.filePath ?? input.path, workspace);
  }
  // Antigravity
  if (event.event === "step_update") {
    const call = event.step_update?.tool_call || event.step_update?.tool || {};
    return describe(call.name, call.args?.path ?? call.args?.file_path, workspace);
  }
  return null;
}

// Feeds raw stdout chunks; calls back at most once per interval and only when the description changes.
function createActivityTracker(onActivity, { intervalMs = 500, now = Date.now } = {}) {
  let tail = "", last = "", lastAt = -Infinity, workspace = process.cwd();
  return {
    workspace(value) { workspace = value; },
    reset() { tail = ""; last = ""; lastAt = -Infinity; },
    push(chunk) {
      const lines = (tail + String(chunk)).split("\n");
      tail = lines.pop().slice(-1e6);
      let text = null;
      for (const line of lines) { try { text = activityOf(JSON.parse(line), workspace) || text; } catch { /* not an event */ } }
      if (!text || text === last || now() - lastAt < intervalMs) return;
      last = text; lastAt = now();
      onActivity(text);
    }
  };
}

module.exports = { activityOf, createActivityTracker };
