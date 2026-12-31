"use strict";

class ProviderAdapter {
  constructor(id) {
    if (new.target === ProviderAdapter) {
      throw new TypeError("ProviderAdapter is an abstract contract");
    }
    if (typeof id !== "string" || id.trim() === "") {
      throw new TypeError("provider adapter id must be a non-empty string");
    }
    this.id = id;
  }

  async detect() { throw new Error("ProviderAdapter.detect must be implemented"); }
  async capabilities() { throw new Error("ProviderAdapter.capabilities must be implemented"); }
  supportsReadOnlyReview() { return false; }
  // Declared surface capabilities for orchestration and durable admission.
  // These are provider-family facts, not proof that a specific account or
  // remote model is currently usable.
  async sessionCapabilities() {
    return Object.freeze({
      explicitModelSelection: typeof this.supportsExplicitModelLock === "function" && typeof this.observeModelLock === "function",
      sessionManagement: false,
      streamingEvents: false,
      toolExecution: false,
      permissionControl: false,
      interruption: false,
      contextInjection: true,
      usageMetrics: false,
      accountManagement: false,
      nonInteractiveExecution: false
    });
  }
  async execute() { throw new Error("ProviderAdapter.execute must be implemented"); }
}

module.exports = { ProviderAdapter };
