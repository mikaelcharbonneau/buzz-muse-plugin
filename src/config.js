// Configuration, validation, launch argument construction, and permission policy
// for the Muse Code Buzz plugin.

export const PLUGIN_NAME = "Muse Code";
export const TYPE_ID = "muse";
export const STORAGE_PREFIX = "io.github.mikaelcharbonneau.muse-code.v1";

export const DEFAULT_WORKSPACE = "~/.buzz";

export const EFFORT_LEVELS = [
  { id: "none", label: "None" },
  { id: "minimal", label: "Minimal" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra" },
  { id: "max", label: "Max" },
  { id: "ultra", label: "Ultra" },
];

export const EFFORT_IDS = new Set(EFFORT_LEVELS.map((e) => e.id));

export const APPROVAL_MODES = [
  {
    id: "onRequest",
    label: "Ask on request",
    description: "Ask for approval only when an action requires it (Muse default).",
  },
  {
    id: "allowAll",
    label: "Allow all",
    description: "Approve every action automatically without prompting.",
  },
  {
    id: "promptUnmatched",
    label: "Ask before unmatched actions",
    description: "Prompt whenever no Muse permission rule already covers the action.",
  },
  {
    id: "denyUnmatched",
    label: "Deny unmatched actions",
    description: "Refuse any action not explicitly covered by a Muse permission rule.",
  },
];

export const APPROVAL_MODE_IDS = new Set(APPROVAL_MODES.map((m) => m.id));

export const SANDBOX_MODES = [
  {
    id: "proxy-only",
    label: "Proxy only (default)",
    description: "Muse OS sandbox enabled with proxy-only network access.",
  },
  {
    id: "restricted",
    label: "Restricted",
    description: "Muse OS sandbox enabled with restricted network access.",
  },
  {
    id: "enabled",
    label: "Sandbox + full network",
    description: "Muse OS sandbox enabled with outbound network access allowed.",
  },
  {
    id: "disabled",
    label: "Sandbox disabled",
    description: "Disables Muse shell filesystem and network sandboxing.",
  },
];

export const SANDBOX_MODE_IDS = new Set(SANDBOX_MODES.map((m) => m.id));

export const CONTRIBUTOR_MODES = [
  { id: "", label: "Muse default" },
  { id: "off", label: "Off (do not share data)" },
  { id: "on", label: "On" },
];

export const DEFAULT_CONFIG = Object.freeze({
  model: "",
  effort: "",
  scope: "thread",
  workspace: DEFAULT_WORKSPACE,
  instructions: "",
  approvalMode: "onRequest",
  sandboxMode: "proxy-only",
  contributorMode: "",
  allowEdits: false,
  allowShell: false,
  disableWrite: false,
  disableShell: false,
});

export class MuseError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "MuseError";
  }
}

export class SignedOutError extends MuseError {
  constructor(message = "Muse Code is not signed in. Run `muse login` in a terminal on this computer, then try again.") {
    super(message);
    this.name = "SignedOutError";
  }
}

export class ModelUnavailableError extends MuseError {
  constructor(model) {
    super(`Muse Code could not select model "${model}". Pick an available model in Settings and retry.`);
    this.name = "ModelUnavailableError";
    this.modelUnavailable = String(model).slice(0, 200);
  }
}

export class CapacityError extends MuseError {
  constructor(message = "Buzz reached its process limit. Try again once another agent finishes.") {
    super(message);
    this.name = "CapacityError";
  }
}

export class CleanupError extends MuseError {
  constructor(message = "Buzz could not confirm that Muse Code stopped cleanly.") {
    super(message);
    this.name = "CleanupError";
  }
}

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const VALID_DIRECTORY = /^(\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+|~$|~[\\/])/;

export function normalizeConfig(raw) {
  const saved = isRecord(raw) ? raw : {};
  const str = (key) => (typeof saved[key] === "string" ? saved[key] : DEFAULT_CONFIG[key]);
  const bool = (key) => (typeof saved[key] === "boolean" ? saved[key] : DEFAULT_CONFIG[key]);
  const effort = str("effort").trim().toLowerCase();
  const approvalMode = str("approvalMode").trim();
  const sandboxMode = str("sandboxMode").trim();
  const contributorMode = str("contributorMode").trim().toLowerCase();
  return {
    model: str("model").trim(),
    effort: EFFORT_IDS.has(effort) ? effort : "",
    scope: saved.scope === "channel" ? "channel" : "thread",
    workspace: str("workspace"),
    instructions: str("instructions"),
    approvalMode: APPROVAL_MODE_IDS.has(approvalMode) ? approvalMode : DEFAULT_CONFIG.approvalMode,
    sandboxMode: SANDBOX_MODE_IDS.has(sandboxMode) ? sandboxMode : DEFAULT_CONFIG.sandboxMode,
    contributorMode: contributorMode === "on" || contributorMode === "off" ? contributorMode : "",
    allowEdits: bool("allowEdits"),
    allowShell: bool("allowShell"),
    disableWrite: bool("disableWrite"),
    disableShell: bool("disableShell"),
  };
}

export function validateConfig(value) {
  const problems = [];
  const ws = (value.workspace ?? "").trim();
  if (!ws) problems.push("Enter a workspace directory.");
  else if (!VALID_DIRECTORY.test(ws)) problems.push("Workspace must be an absolute path or start with `~/`.");
  else if (ws.includes("\0")) problems.push("Workspace cannot contain NUL characters.");
  if (value.model && value.model.includes("\0")) problems.push("Model cannot contain NUL characters.");
  if (value.instructions && value.instructions.includes("\0")) problems.push("Instructions cannot contain NUL characters.");
  return problems;
}

export const SYNCED_SETTINGS_SCHEMA = Object.freeze({
  model: "string",
  effort: "string",
  scope: ["thread", "channel"],
});

export function withSyncedSettings(local, synced) {
  const base = normalizeConfig(local);
  const incoming = normalizeConfig(synced);
  return {
    ...base,
    model: incoming.model,
    effort: incoming.effort,
    scope: incoming.scope,
  };
}

export function carryConfig(saved) {
  const { workspace, instructions } = normalizeConfig(saved);
  return {
    ...(workspace.trim() && { workspace: workspace.trim() }),
    ...(instructions.trim() && { instructions }),
  };
}

export function adoptConfig(carried, saved) {
  return normalizeConfig({ ...normalizeConfig(saved), ...(isRecord(carried) ? carried : {}) });
}

/**
 * Builds the argv appended after `manifest.json`'s declared `["acp"]` args.
 * `--trust-workspace` is mandatory so Muse 1.5.5+ connects to Buzz's loopback
 * HTTP MCP server even when the workspace folder is not listed in trust.json.
 */
export function buildLaunchArgs(rawConfig, options = {}) {
  const cfg = normalizeConfig(rawConfig);
  const args = [];
  if (options.provider) args.push("--provider", options.provider);
  args.push("--trust-workspace", "--disable-request-user-input");
  if (cfg.effort) {
    args.push("-c", `reasoning_effort=${JSON.stringify(cfg.effort)}`);
  }
  if (cfg.contributorMode === "on" || cfg.contributorMode === "off") {
    args.push("--contributor-mode", cfg.contributorMode);
  }
  if (cfg.sandboxMode === "disabled") {
    args.push("--disable-sandbox");
  } else {
    args.push("--sandbox-network", cfg.sandboxMode);
  }
  if (cfg.disableWrite) args.push("--disable-write");
  if (cfg.disableShell) args.push("--disable-shell");
  return args;
}

/**
 * Fingerprint of settings that require restarting the underlying `muse acp`
 * host process (host-lifetime flags like sandbox, effort, contributor mode,
 * or disable-write/disable-shell).
 */
export function processFingerprint(rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  return JSON.stringify([
    cfg.workspace.trim(),
    cfg.effort,
    cfg.sandboxMode,
    cfg.contributorMode,
    cfg.disableWrite,
    cfg.disableShell,
  ]);
}

export function parseSelectOption(configOptions, category) {
  if (!Array.isArray(configOptions)) return undefined;
  const select = configOptions.find((opt) => isRecord(opt) && opt.category === category && opt.type === "select");
  if (!select || typeof select.id !== "string" || !Array.isArray(select.options)) return undefined;
  const flatten = (items) =>
    items.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      if (Array.isArray(entry.options)) return flatten(entry.options);
      if (typeof entry.value !== "string" || !entry.value) return [];
      return [{ id: entry.value, label: typeof entry.name === "string" && entry.name ? entry.name : entry.value }];
    });
  return {
    id: select.id,
    category,
    current: typeof select.currentValue === "string" ? select.currentValue : "",
    choices: flatten(select.options),
  };
}

export function pickAllowOption(options, preferOnce = true) {
  if (!Array.isArray(options)) return undefined;
  const order = preferOnce ? ["allow_once", "allow_always"] : ["allow_always", "allow_once"];
  for (const kind of order) {
    const match = options.find((item) => isRecord(item) && item.kind === kind && typeof item.optionId === "string");
    if (match) return { outcome: "selected", optionId: match.optionId };
  }
  return undefined;
}

const EDIT_TOOL_RE = /\b(edit|write|patch|apply_patch|create_file|delete_file|rename_file|notebook|fs_write)\b/i;
const SHELL_TOOL_RE = /\b(bash|shell|exec|execute|terminal|command|run_command)\b/i;
const READ_TOOL_RE = /\b(read|grep|glob|find|list|ls|search|view|inspect|stat)\b/i;

/**
 * Decides how to answer an ACP `session/request_permission` prompt from Muse.
 * Buzz's own loopback MCP server tools are always approved during an active
 * turn; workspace edits and shell commands honor the agent's local safety
 * toggles or `allowAll` mode. Anything else fails closed (`cancelled`).
 */
export function decidePermission(params, policy) {
  if (!policy || policy.readOnly) return { outcome: "cancelled" };
  const allow = pickAllowOption(params?.options, true);
  if (!allow) return { outcome: "cancelled" };

  const toolCall = isRecord(params?.toolCall) ? params.toolCall : {};
  const title = typeof toolCall.title === "string" ? toolCall.title : "";
  const name = typeof toolCall.name === "string" ? toolCall.name : "";
  const kind = typeof toolCall.kind === "string" ? toolCall.kind.toLowerCase() : "";
  const label = `${name} ${title}`.trim();
  const buzzPrefix = policy.buzzServerName || "buzz";

  // Always allow calls to this session's Buzz MCP server.
  if (
    name.startsWith(`${buzzPrefix}__`) ||
    name.startsWith(`mcp__${buzzPrefix}__`) ||
    title.startsWith(`${buzzPrefix}: `) ||
    title.startsWith(`${buzzPrefix}__`)
  ) {
    return allow;
  }

  if (policy.approvalMode === "allowAll") return allow;
  if (policy.approvalMode === "denyUnmatched") return { outcome: "cancelled" };

  if (kind === "read" || (READ_TOOL_RE.test(label) && !EDIT_TOOL_RE.test(label) && !SHELL_TOOL_RE.test(label))) {
    return allow;
  }
  if (policy.allowEdits && (kind === "edit" || kind === "delete" || kind === "move" || EDIT_TOOL_RE.test(label))) {
    return allow;
  }
  if (policy.allowShell && (kind === "execute" || SHELL_TOOL_RE.test(label))) {
    return allow;
  }
  return { outcome: "cancelled" };
}
