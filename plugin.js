// Built from src/*.js by `npm run build` — do not edit by hand.
// Self-contained Buzz Desktop Plugin API v1 module (zero runtime imports).

// === src/config.js ===
// Configuration, validation, launch argument construction, and permission policy
// for the Muse Code Buzz plugin.

const PLUGIN_NAME = "Muse";
const TYPE_ID = "muse";
const STORAGE_PREFIX = "io.github.mikaelcharbonneau.muse-code.v1";

const DEFAULT_WORKSPACE = "~/.buzz";

const EFFORT_LEVELS = [
  { id: "none", label: "None" },
  { id: "minimal", label: "Minimal" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra" },
  { id: "max", label: "Max" },
  { id: "ultra", label: "Ultra" },
];

const EFFORT_IDS = new Set(EFFORT_LEVELS.map((e) => e.id));

const APPROVAL_MODES = [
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

const APPROVAL_MODE_IDS = new Set(APPROVAL_MODES.map((m) => m.id));

const SANDBOX_MODES = [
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

const SANDBOX_MODE_IDS = new Set(SANDBOX_MODES.map((m) => m.id));

const CONTRIBUTOR_MODES = [
  { id: "", label: "Muse default" },
  { id: "off", label: "Off (do not share data)" },
  { id: "on", label: "On" },
];

const DEFAULT_CONFIG = Object.freeze({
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

class MuseError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "MuseError";
  }
}

class SignedOutError extends MuseError {
  constructor(message = "Muse Code is not signed in. Run `muse login` in a terminal on this computer, then try again.") {
    super(message);
    this.name = "SignedOutError";
  }
}

class ModelUnavailableError extends MuseError {
  constructor(model) {
    super(`Muse Code could not select model "${model}". Pick an available model in Settings and retry.`);
    this.name = "ModelUnavailableError";
    this.modelUnavailable = String(model).slice(0, 200);
  }
}

class CapacityError extends MuseError {
  constructor(message = "Buzz reached its process limit. Try again once another agent finishes.") {
    super(message);
    this.name = "CapacityError";
  }
}

class CleanupError extends MuseError {
  constructor(message = "Buzz could not confirm that Muse Code stopped cleanly.") {
    super(message);
    this.name = "CleanupError";
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const VALID_DIRECTORY = /^(\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+|~$|~[\\/])/;

function normalizeConfig(raw) {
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

function validateConfig(value) {
  const problems = [];
  const ws = (value.workspace ?? "").trim();
  if (!ws) problems.push("Enter a workspace directory.");
  else if (!VALID_DIRECTORY.test(ws)) problems.push("Workspace must be an absolute path or start with `~/`.");
  else if (ws.includes("\0")) problems.push("Workspace cannot contain NUL characters.");
  if (value.model && value.model.includes("\0")) problems.push("Model cannot contain NUL characters.");
  if (value.instructions && value.instructions.includes("\0")) problems.push("Instructions cannot contain NUL characters.");
  return problems;
}

const SYNCED_SETTINGS_SCHEMA = Object.freeze({
  model: "string",
  effort: "string",
  scope: ["thread", "channel"],
});

function withSyncedSettings(local, synced) {
  const base = normalizeConfig(local);
  const incoming = normalizeConfig(synced);
  return {
    ...base,
    model: incoming.model,
    effort: incoming.effort,
    scope: incoming.scope,
  };
}

function carryConfig(saved) {
  const { workspace, instructions } = normalizeConfig(saved);
  return {
    ...(workspace.trim() && { workspace: workspace.trim() }),
    ...(instructions.trim() && { instructions }),
  };
}

function adoptConfig(carried, saved) {
  return normalizeConfig({ ...normalizeConfig(saved), ...(isRecord(carried) ? carried : {}) });
}

/**
 * Builds the argv appended after `manifest.json`'s declared `["acp"]` args.
 * `--trust-workspace` is mandatory so Muse 1.5.5+ connects to Buzz's loopback
 * HTTP MCP server even when the workspace folder is not listed in trust.json.
 */
function buildLaunchArgs(rawConfig, options = {}) {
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
function processFingerprint(rawConfig) {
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

function parseSelectOption(configOptions, category) {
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

function pickAllowOption(options, preferOnce = true) {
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
function decidePermission(params, policy) {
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

// === src/attachments.js ===
// Attachment extraction and ACP content-block building for Buzz messages.
// Supports Muse 1.5.5+ inline image blocks (`promptCapabilities.image`) and
// small embedded UTF-8 text resources (`promptCapabilities.embeddedContext`).

const MIB = 1024 * 1024;
const MAX_FETCH_BYTES = 50 * MIB;
const MAX_IMAGE_BYTES = 10 * MIB;
const MAX_TEXT_BYTES = 32 * 1024;
const MAX_TOTAL_INLINE_BYTES = 15 * MIB;
const TEXT_SAMPLE_BYTES = 512;

const INLINE_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
]);

const IMAGE_EXTENSIONS = Object.freeze({
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
});

const TEXT_MIMES = new Set([
  "application/json",
  "application/ld+json",
  "application/javascript",
  "application/typescript",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/x-sh",
]);

const GENERIC_MIMES = new Set([
  "",
  "application/octet-stream",
  "binary/octet-stream",
  "application/unknown",
  "application/x-unknown",
  "unknown/unknown",
]);

const TEXT_EXTENSIONS = new Set(
  (
    "txt md mdx markdown json jsonc json5 jsonl ndjson yaml yml toml xml csv tsv " +
    "js jsx mjs cjs ts tsx mts cts html htm css scss sass less py rs go java kt swift " +
    "c h cc cpp hpp cs rb php sh bash zsh fish sql graphql svelte vue astro log diff " +
    "patch ini conf cfg env proto tf hcl gradle scala ex exs zig nix lua r tex rst adoc"
  ).split(" "),
);

const TEXT_FILENAMES = new Set([
  "dockerfile",
  "makefile",
  "cmakelists.txt",
  "cargo.lock",
  "go.mod",
  "go.sum",
  "gemfile",
  "justfile",
  "license",
  "readme",
  "changelog",
]);

function normalizeMime(raw) {
  return typeof raw === "string" ? raw.split(";", 1)[0].trim().toLowerCase() : "";
}

function isTextMime(mime) {
  return mime.startsWith("text/") || TEXT_MIMES.has(mime);
}

function normalizeImageMime(raw) {
  const mime = normalizeMime(raw);
  if (mime === "image/jpg" || mime === "image/jfif") return "image/jpeg";
  if (/^image\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime)) return mime;
  return undefined;
}

function urlBasename(raw) {
  try {
    const seg = new URL(raw).pathname.split("/").at(-1) ?? "";
    return decodeURIComponent(seg).split("/").at(-1)?.trim() ?? "";
  } catch {
    const seg = String(raw).split(/[?#]/, 1)[0].split("/").at(-1) ?? "";
    return seg.trim();
  }
}

function fileBasename(path) {
  return String(path).split(/[\\/]/).at(-1) ?? "file";
}

function fileUri(path) {
  return "file://" + String(path).split("/").map(encodeURIComponent).join("/");
}

function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 0x6000) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
  }
  return chunks.join("");
}

function sniffImageBytes(bytes) {
  if (!(bytes instanceof Uint8Array)) return undefined;
  const n = bytes.length;
  if (n >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (n >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (n >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "image/gif";
  if (n >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (n >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  return undefined;
}

function sniffImageBase64(data) {
  if (typeof data !== "string" || data.length < 4) return undefined;
  const prefix = data.slice(0, 16);
  if (prefix.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(prefix)) return undefined;
  try {
    const raw = atob(prefix);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return sniffImageBytes(bytes);
  } catch {
    return undefined;
  }
}

function decodeUtf8Text(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.includes(0)) return undefined;
  const sample = bytes.subarray(0, TEXT_SAMPLE_BYTES);
  let controls = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if ((b < 32 && b !== 9 && b !== 10 && b !== 12 && b !== 13) || b === 127) controls++;
  }
  if (controls * 10 > sample.length) return undefined;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

/**
 * Extracts attachment descriptors from Nostr `imeta` tags on a Buzz event.
 */
function parseImetaAttachments(tags, promptCapabilities = {}) {
  if (!Array.isArray(tags)) return [];
  const seen = new Map();
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== "imeta") continue;
    const entries = tag.slice(1).filter((e) => typeof e === "string");
    const attr = (key) => {
      const hit = entries.find((e) => e.startsWith(`${key} `));
      return hit ? hit.slice(key.length + 1).trim() : undefined;
    };
    const url = attr("url");
    if (!url || seen.has(url)) continue;
    const mimes = entries.filter((e) => e.startsWith("m ")).map((e) => e.slice(2));
    const rawMime = normalizeMime(mimes[0]);
    const name = attr("filename");
    const base = (name ? fileBasename(name) : urlBasename(url)).toLowerCase();
    const ext = base.match(/^.+\.([^.]+)$/)?.[1];
    const generic = !rawMime || GENERIC_MIMES.has(rawMime);
    const imageMime = mimes.map(normalizeImageMime).find(Boolean) ?? (generic && ext ? IMAGE_EXTENSIONS[ext] : undefined);
    const mimeType = imageMime ?? rawMime;
    const kind = imageMime
      ? promptCapabilities.image === true && INLINE_IMAGE_MIMES.has(imageMime) ? "image" : undefined
      : promptCapabilities.embeddedContext === true &&
          (isTextMime(mimeType) || (ext && TEXT_EXTENSIONS.has(ext)) || TEXT_FILENAMES.has(base) || generic)
        ? "text"
        : undefined;
    const size = Number(attr("size"));
    seen.set(url, {
      url,
      type: imageMime ? "image" : "file",
      mimeType,
      ...(name && { name }),
      ...(kind && { kind }),
      fetch: !(Number.isFinite(size) && size > MAX_FETCH_BYTES),
    });
  }
  return [...seen.values()];
}

/**
 * Downloads Buzz mention attachments and builds ACP content blocks + path notes.
 * Failures on individual optional attachments degrade gracefully to path/URL
 * notes instead of crashing the whole turn.
 */
async function buildAttachmentBlocks(delivery, capabilities, cwd, readFile, signal) {
  const blocks = [];
  const notes = [];
  if (delivery?.trigger?.type !== "mention" || typeof delivery?.agent?.media !== "function") {
    return { blocks, notes };
  }
  const attachments = parseImetaAttachments(
    delivery.trigger.event?.tags,
    capabilities?.promptCapabilities,
  );
  if (!attachments.length) return { blocks, notes };

  let totalInline = 0;
  for (const att of attachments) {
    signal?.throwIfAborted();
    const label = att.name?.trim() || urlBasename(att.url) || "file";
    if (!att.fetch) {
      notes.push(`[Attached file "${label}" is over 50 MiB and was not downloaded automatically: ${att.url}]`);
      continue;
    }
    let media;
    try {
      media = await delivery.agent.media(att.url);
    } catch {
      signal?.throwIfAborted();
      notes.push(`[Attached ${att.type} "${label}" could not be downloaded automatically: ${att.url}]`);
      continue;
    }
    signal?.throwIfAborted();
    if (!media?.path) continue;
    notes.push(`[Attached ${att.type} "${att.name?.trim() || fileBasename(media.path)}" is saved at: ${media.path}]`);

    if (!att.kind) continue;
    const size = Number(media.size ?? 0);
    if (att.kind === "image") {
      if (size > MAX_IMAGE_BYTES || totalInline + size > MAX_TOTAL_INLINE_BYTES) continue;
      if (typeof media.data === "string" && media.data) {
        const sniffed = sniffImageBase64(media.data);
        if (sniffed && INLINE_IMAGE_MIMES.has(sniffed)) {
          blocks.push({ type: "image", mimeType: sniffed, data: media.data });
          totalInline += size || Math.ceil((media.data.length * 3) / 4);
        }
        continue;
      }
      if (typeof readFile === "function") {
        try {
          const bytes = await readFile(media.path, cwd);
          if (bytes instanceof Uint8Array && bytes.length <= MAX_IMAGE_BYTES && totalInline + bytes.length <= MAX_TOTAL_INLINE_BYTES) {
            const sniffed = sniffImageBytes(bytes);
            if (sniffed && INLINE_IMAGE_MIMES.has(sniffed)) {
              blocks.push({ type: "image", mimeType: sniffed, data: bytesToBase64(bytes) });
              totalInline += bytes.length;
            }
          }
        } catch {
          signal?.throwIfAborted();
        }
      }
    } else if (att.kind === "text" && typeof readFile === "function") {
      if (size > MAX_TEXT_BYTES || totalInline + size > MAX_TOTAL_INLINE_BYTES) continue;
      try {
        const bytes = await readFile(media.path, cwd);
        if (bytes instanceof Uint8Array && bytes.length <= MAX_TEXT_BYTES && totalInline + bytes.length <= MAX_TOTAL_INLINE_BYTES) {
          const text = decodeUtf8Text(bytes);
          if (text !== undefined) {
            const resolvedMime = isTextMime(att.mimeType) ? att.mimeType
              : isTextMime(normalizeMime(media.type)) ? normalizeMime(media.type) : "text/plain";
            blocks.push({
              type: "resource",
              resource: { uri: fileUri(media.path), mimeType: resolvedMime, text },
            });
            totalInline += bytes.length;
          }
        }
      } catch {
        signal?.throwIfAborted();
      }
    }
  }
  return { blocks, notes };
}

// === src/acp.js ===
// Line-delimited JSON-RPC 2.0 ACP v1 client for Meta Muse Code (`muse acp`).

const SETUP_TIMEOUT_MS = 45_000;
const TURN_TIMEOUT_MS = 30 * 60_000;
const STOP_TIMEOUT_MS = 5_000;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_STDERR_CHARS = 4_000;

const HOST_LIMIT_MESSAGES = new Set([
  "Too many plugin processes running",
  "Too many MCP servers running",
]);

const ACP_CLIENT_INFO = Object.freeze({
  protocolVersion: 1,
  clientCapabilities: {},
  clientInfo: { name: "buzz-muse-code", version: "0.1.0" },
});

function isAuthFailure(code, message) {
  if (code === -32000) return true;
  return /\b(unauthenticated|not signed in|authentication required|no_allowance|no subscription allowance|login required|expired token)\b/i.test(
    String(message ?? ""),
  );
}

function isModelFailure(message) {
  return /\b(unknown model|model .* not found|unsupported model|model unavailable|invalid model)\b/i.test(
    String(message ?? ""),
  );
}

class MuseAcpClient {
  constructor(host, handlers = {}) {
    this.host = host;
    this.handlers = handlers;
    this.process = null;
    this.exited = Promise.resolve(null);
    this.hasExited = false;
    this.failure = null;
    this.closing = null;
    this.buffer = "";
    this.stderr = "";
    this.nextId = 0;
    this.calls = new Map();
    this.promptId = undefined;
    this.promptEnded = undefined;
    this.endPrompt = undefined;
    this.capabilities = {};
    this.agentInfo = {};
  }

  get promptPending() {
    return this.promptId !== undefined && this.calls.has(this.promptId);
  }

  async spawnMuse(options, signal, envAgent) {
    try {
      return await this.host.spawn("muse", {
        ...options,
        secrets: ["agent-env"],
        ...(envAgent && { envAgent }),
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.name === "AbortError" ||
          (error?.message ?? error) !== "That secret is not available to this process") {
        throw error;
      }
      // Buzz 1.0.21 compatibility: retry without agent-env secret grant.
      return this.host.spawn("muse", options);
    }
  }

  async open(cwd, args, signal, { envAgent, makeRoom } = {}) {
    signal?.throwIfAborted();
    try {
      const spawning = this.spawnMuse(
        {
          cwd,
          args,
          ...(makeRoom && { makeRoom }),
          onStdout: (chunk) => this.receive(chunk),
          onStderr: (chunk) => this.appendStderr(chunk),
        },
        signal,
        envAgent,
      );
      this.process = await new Promise((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          reject(signal.reason);
          void spawning.then((late) => late.kill().catch(() => {})).catch(() => {});
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        spawning.then(
          (proc) => {
            signal?.removeEventListener("abort", onAbort);
            if (settled) {
              void proc.kill().catch(() => {});
              return;
            }
            settled = true;
            resolve(proc);
          },
          (err) => {
            signal?.removeEventListener("abort", onAbort);
            if (settled) return;
            settled = true;
            reject(err);
          },
        );
      });
    } catch (error) {
      signal?.throwIfAborted();
      const msg = error?.message ?? String(error);
      if (HOST_LIMIT_MESSAGES.has(msg)) throw new CapacityError(msg);
      if (/os error [23]\b|no such file|not found|cannot find the path|enoent/i.test(msg)) {
        throw new MuseError(
          "Muse Code (`muse`) was not found on Buzz Desktop's PATH. Install Muse Code 1.5.5+ and restart Buzz.",
        );
      }
      throw new MuseError("Buzz could not start Muse Code (`muse acp`). Check that `muse` works in a terminal.");
    }

    this.exited = this.process.exited;
    void this.exited.then(
      (code) => {
        this.hasExited = true;
        const hint = this.stderr.trim().split("\n").at(-1) || "";
        const text =
          code === 126 || code === 127
            ? "Muse Code (`muse`) was not found or could not be executed on Buzz Desktop's PATH."
            : /unrecognized subcommand|unexpected argument.*acp/i.test(hint)
              ? "Your installed Muse Code CLI is too old for native `muse acp`. Update Muse Code to v1.5.5 or newer."
              : "Muse Code exited before finishing the request. Check `muse --version` and `muse login` in a terminal.";
        this.fail(new MuseError(text));
      },
      () => this.fail(new MuseError("The Muse Code connection closed unexpectedly.")),
    );
  }

  appendStderr(chunk) {
    if (typeof chunk !== "string" || !chunk) return;
    this.stderr = (this.stderr + chunk).slice(-MAX_STDERR_CHARS);
  }

  fail(error) {
    if (this.failure) return;
    this.failure = error;
    for (const call of this.calls.values()) call.reject(error);
    this.calls.clear();
    this.endPrompt?.();
    this.handlers.onClose?.(error);
  }

  receive(chunk) {
    if (this.failure || typeof chunk !== "string") return;
    this.buffer += chunk;
    for (;;) {
      const nl = this.buffer.indexOf("\n");
      if (nl > MAX_FRAME_BYTES || (nl < 0 && this.buffer.length > MAX_FRAME_BYTES)) {
        this.fail(new MuseError("Muse Code sent an ACP frame larger than Buzz can process."));
        return;
      }
      if (nl < 0) return;
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(msg) || msg.jsonrpc !== "2.0") continue;
      this.dispatch(msg);
    }
  }

  dispatch(msg) {
    if (msg.method && msg.id != null) {
      if (msg.method === "session/request_permission") {
        this.handlePermission(msg.id, msg.params);
      } else {
        void this.write({
          id: msg.id,
          error: { code: -32601, message: `Unsupported ACP client method: ${String(msg.method)}` },
        }).catch((err) => this.fail(err));
      }
      return;
    }
    if (msg.method === "session/update") {
      this.handlers.onUpdate?.(msg.params);
      return;
    }
    if (msg.id != null) {
      if (this.promptId === msg.id) this.endPrompt?.();
      const pending = this.calls.get(msg.id);
      this.calls.delete(msg.id);
      if (!pending) return;
      if (msg.error) {
        pending.reject(this.classifyRpcError(pending.method, msg.error, pending.meta));
      } else {
        pending.resolve(msg.result);
      }
    }
  }

  handlePermission(id, params) {
    const activePromptId = this.promptId;
    let outcome;
    if (!this.promptPending) {
      outcome = { outcome: "cancelled" };
    } else if (typeof this.handlers.onPermission === "function") {
      outcome = this.handlers.onPermission(params);
    } else {
      outcome = decidePermission(params, { readOnly: true });
    }
    if (this.failure || this.hasExited) return;
    if (this.promptId !== activePromptId || !this.promptPending) {
      outcome = { outcome: "cancelled" };
    }
    void this.write({ id, result: { outcome } }).catch((err) => this.fail(err));
  }

  classifyRpcError(method, error, meta = {}) {
    const code = typeof error?.code === "number" ? error.code : undefined;
    const rawMsg = [error?.message, typeof error?.data === "string" ? error.data : ""].filter(Boolean).join(": ");
    if (isAuthFailure(code, rawMsg)) {
      return new SignedOutError();
    }
    if (meta.model && isModelFailure(rawMsg)) {
      return new ModelUnavailableError(meta.model);
    }
    if (method === "session/load" || method === "session/resume") {
      return new MuseError("Muse Code could not resume the saved session.");
    }
    if (method === "session/set_config_option" || method === "session/set_mode") {
      return new MuseError(`Muse Code could not apply the selected ${meta.label ?? "setting"}.`);
    }
    return new MuseError(`Muse Code could not complete ${method}. Check Muse Code in a terminal and retry.`);
  }

  async write(payload) {
    if (this.failure) throw this.failure;
    if (!this.process) throw new MuseError("Muse Code process is not running.");
    try {
      await this.process.write(JSON.stringify({ jsonrpc: "2.0", ...payload }) + "\n");
    } catch {
      throw new MuseError("Buzz could not send a message to Muse Code.");
    }
  }

  async request(method, params, signal, timeoutMs = SETUP_TIMEOUT_MS, meta = {}) {
    signal?.throwIfAborted();
    if (this.failure) throw this.failure;
    const id = ++this.nextId;
    if (method === "session/prompt") {
      this.promptId = id;
      this.promptEnded = new Promise((resolve) => {
        this.endPrompt = () => {
          this.promptId = undefined;
          this.endPrompt = undefined;
          resolve();
        };
      });
    }
    let timer;
    let onAbort;
    try {
      return await new Promise((resolve, reject) => {
        this.calls.set(id, { method, resolve, reject, meta });
        onAbort = () => reject(signal.reason);
        signal?.addEventListener("abort", onAbort, { once: true });
        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            reject(new MuseError(`Muse Code timed out waiting for ${method}.`));
          }, timeoutMs);
        }
        void this.write({ id, method, params }).catch(reject);
      });
    } finally {
      this.calls.delete(id);
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  async initialize(signal) {
    const result = await this.request("initialize", ACP_CLIENT_INFO, signal, SETUP_TIMEOUT_MS);
    if (result?.protocolVersion !== 1) {
      throw new MuseError("Muse Code did not negotiate ACP v1. Update Muse Code to v1.5.5 or newer.");
    }
    if (result?.agentCapabilities?.mcpCapabilities?.http !== true) {
      throw new MuseError("This Muse Code version does not advertise HTTP MCP support required for Buzz tools.");
    }
    this.capabilities = isRecord(result.agentCapabilities) ? result.agentCapabilities : {};
    this.agentInfo = isRecord(result.agentInfo) ? result.agentInfo : {};
    return result;
  }

  newSession(cwd, mcpServers, signal) {
    return this.request("session/new", { cwd, mcpServers }, signal, SETUP_TIMEOUT_MS);
  }

  resumeSession(sessionId, cwd, mcpServers, signal) {
    return this.request("session/resume", { sessionId, cwd, mcpServers }, signal, SETUP_TIMEOUT_MS);
  }

  loadSession(sessionId, cwd, mcpServers, signal) {
    return this.request("session/load", { sessionId, cwd, mcpServers }, signal, SETUP_TIMEOUT_MS);
  }

  setConfigOption(sessionId, configId, value, signal, meta = {}) {
    return this.request(
      "session/set_config_option",
      { sessionId, configId, value },
      signal,
      SETUP_TIMEOUT_MS,
      meta,
    );
  }

  prompt(sessionId, blocks, signal, meta = {}) {
    return this.request(
      "session/prompt",
      { sessionId, prompt: blocks },
      signal,
      TURN_TIMEOUT_MS,
      meta,
    );
  }

  async cancel(sessionId) {
    if (!sessionId || this.failure || this.hasExited) return;
    let timer;
    try {
      await Promise.race([
        this.write({ method: "session/cancel", params: { sessionId } }).then(() =>
          Promise.race([this.exited, this.promptEnded ?? this.exited]),
        ),
        new Promise((resolve) => {
          timer = setTimeout(resolve, STOP_TIMEOUT_MS);
        }),
      ]);
    } catch {
      // Ignore write failures during shutdown.
    } finally {
      clearTimeout(timer);
    }
  }

  async close() {
    if (!this.process || this.hasExited) return;
    this.closing ??= this.terminate().finally(() => {
      this.closing = null;
    });
    await this.closing;
  }

  async terminate() {
    this.fail(new MuseError("The Muse Code session was closed."));
    const err = new CleanupError();
    let timer;
    try {
      await Promise.race([
        this.exited,
        this.process.kill().then(() => this.exited),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(err), STOP_TIMEOUT_MS);
        }),
      ]);
    } catch {
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

// === src/activity.js ===
// Native Buzz Activity transcript recording + Usage observation storage
// for Muse Code agents.

const MAX_CONVERSATIONS_PER_AGENT = 30;
const MAX_TURNS_PER_CONVERSATION = 40;
const MAX_ITEMS_PER_TURN = 200;
const MAX_TEXT_CHARS = 16_000;
const MAX_USAGE_SESSIONS = 60;
const MAX_OBSERVATIONS_PER_SESSION = 200;
const USAGE_RETENTION_DAYS = 32;
const DAY_MS = 86_400_000;

function clipText(text, limit = MAX_TEXT_CHARS) {
  if (typeof text !== "string") return "";
  return text.length > limit ? text.slice(0, limit) + "\n… [truncated]" : text;
}

function parseConversationKey(key) {
  if (typeof key !== "string" || !key) return null;
  const slash = key.indexOf("/");
  if (slash < 0) return { channelId: key };
  return { channelId: key.slice(0, slash), root: key.slice(slash + 1) || undefined };
}

function uniqueEventIds(list) {
  const out = [];
  const seen = new Set();
  for (const id of list ?? []) {
    if (typeof id === "string" && id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function summarizeToolInput(raw) {
  if (!isRecord(raw)) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") out[k] = clipText(v, 2_000);
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (v != null) {
      try {
        out[k] = clipText(JSON.stringify(v), 2_000);
      } catch {
        // Skip unserializable fields.
      }
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function extractContentText(content) {
  if (typeof content === "string") return clipText(content, 4_000);
  if (!Array.isArray(content)) return undefined;
  const parts = [];
  for (const block of content) {
    if (typeof block === "string") parts.push(block);
    else if (isRecord(block) && typeof block.text === "string") parts.push(block.text);
    else if (isRecord(block) && isRecord(block.content) && typeof block.content.text === "string") {
      parts.push(block.content.text);
    }
  }
  const joined = parts.join("\n").trim();
  return joined ? clipText(joined, 4_000) : undefined;
}

/**
 * Maintains one conversation's Buzz-compatible Transcript (`{ turns, clipped }`)
 * as live Muse ACP updates stream in.
 */
class ConversationTranscript {
  constructor(conversationKey, sessionId, initial) {
    this.key = conversationKey;
    this.place = parseConversationKey(conversationKey);
    this.sessionId = sessionId;
    this.turns = Array.isArray(initial?.turns) ? initial.turns.slice(-MAX_TURNS_PER_CONVERSATION) : [];
    this.clipped = Boolean(initial?.clipped);
    this.ordinal = this.turns.length;
    this.current = null;
    this.toolIndex = new Map();
    this.lastTextKind = null;
    this.lastTextIdx = -1;
    this.seq = 0;
  }

  snapshot() {
    return { turns: this.turns.slice(), clipped: this.clipped };
  }

  startTurn({ promptText, eventIds = [], model = "", startedAt = Date.now(), isCompact = false } = {}) {
    const turnId = `${this.sessionId}:${++this.ordinal}`;
    const items = [];
    if (promptText) {
      items.push({
        id: `${turnId}:prompt`,
        type: "prompt",
        at: startedAt,
        text: clipText(promptText, 4_000),
      });
    } else if (isCompact) {
      items.push({
        id: `${turnId}:compact`,
        type: "notice",
        severity: "info",
        at: startedAt,
        title: "Compacting session context",
      });
    }
    const turn = {
      turnId,
      sessionId: this.sessionId,
      channelId: this.place?.channelId ?? null,
      threadRootId: this.place?.root ?? null,
      triggeringEventIds: uniqueEventIds(eventIds),
      newSession: this.ordinal === 1,
      config: model ? [{ label: "Model", value: model }] : [],
      startedAt,
      partial: false,
      items,
    };
    this.current = turn;
    this.toolIndex.clear();
    this.lastTextKind = null;
    this.lastTextIdx = -1;
    this.turns = [...this.turns, turn];
    while (this.turns.length > MAX_TURNS_PER_CONVERSATION) {
      this.turns.shift();
      this.clipped = true;
    }
    return turn;
  }

  ensureTurn() {
    return this.current ?? this.startTurn();
  }

  appendText(kind, text) {
    if (!text) return;
    const turn = this.ensureTurn();
    const items = turn.items.slice();
    if (this.lastTextKind === kind && this.lastTextIdx >= 0 && items[this.lastTextIdx]) {
      const prev = items[this.lastTextIdx];
      items[this.lastTextIdx] = { ...prev, text: clipText((prev.text ?? "") + text) };
    } else {
      const item = {
        id: `${turn.turnId}:${++this.seq}`,
        type: kind,
        at: Date.now(),
        text: clipText(text),
      };
      items.push(item);
      this.lastTextKind = kind;
      this.lastTextIdx = items.length - 1;
    }
    this.updateCurrent({ items });
  }

  recordToolCall(update) {
    const turn = this.ensureTurn();
    const callId = typeof update.toolCallId === "string" && update.toolCallId
      ? update.toolCallId
      : `${turn.turnId}:tool:${++this.seq}`;
    const items = turn.items.slice();
    const existingIdx = this.toolIndex.get(callId);
    const prev = existingIdx !== undefined ? items[existingIdx] : undefined;
    const output = extractContentText(update.content) ?? extractContentText(update.rawOutput);
    const rawInput = summarizeToolInput(update.rawInput);
    const status =
      update.status === "completed" ? "completed"
      : update.status === "failed" || update.status === "error" ? "failed"
      : prev?.status ?? "running";
    const item = {
      id: prev?.id ?? callId,
      type: "tool",
      at: prev?.at ?? Date.now(),
      tool:
        (typeof update.name === "string" && update.name) ||
        (typeof update.title === "string" && update.title) ||
        prev?.tool ||
        "Tool",
      ...(typeof update.title === "string" && update.title ? { title: update.title } : prev?.title ? { title: prev.title } : {}),
      status,
      ...(rawInput ? { input: rawInput } : prev?.input ? { input: prev.input } : {}),
      ...(output ? { output } : prev?.output ? { output: prev.output } : {}),
    };
    this.lastTextKind = null;
    this.lastTextIdx = -1;
    if (existingIdx !== undefined) {
      items[existingIdx] = item;
    } else {
      items.push(item);
      this.toolIndex.set(callId, items.length - 1);
    }
    this.updateCurrent({ items });
  }

  addNotice(title, description, severity = "info") {
    const turn = this.ensureTurn();
    const items = turn.items.slice();
    items.push({
      id: `${turn.turnId}:notice:${++this.seq}`,
      type: "notice",
      severity,
      at: Date.now(),
      title,
      ...(description ? { description: clipText(description, 2_000) } : {}),
    });
    this.lastTextKind = null;
    this.lastTextIdx = -1;
    this.updateCurrent({ items });
  }

  applyUpdate(update) {
    if (!isRecord(update)) return;
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
      case "agent_message": {
        const text = typeof update.content?.text === "string" ? update.content.text : "";
        this.appendText("message", text);
        break;
      }
      case "agent_thought_chunk":
      case "agent_thought": {
        const text = typeof update.content?.text === "string" ? update.content.text : "";
        this.appendText("thought", text);
        break;
      }
      case "tool_call":
      case "tool_call_update":
        this.recordToolCall(update);
        break;
      default:
        break;
    }
  }

  finish(outcome, endedAt = Date.now()) {
    if (!this.current || this.current.outcome) return;
    this.updateCurrent({ outcome, endedAt });
    this.current = null;
  }

  updateCurrent(fields) {
    if (!this.current) return;
    let items = fields.items ?? this.current.items;
    let partial = fields.partial ?? this.current.partial;
    if (items.length > MAX_ITEMS_PER_TURN) {
      items = items.slice(-MAX_ITEMS_PER_TURN);
      partial = true;
      this.toolIndex.clear();
      items.forEach((it, idx) => {
        if (it.type === "tool") this.toolIndex.set(it.id, idx);
      });
      this.lastTextIdx = this.lastTextKind ? items.length - 1 : -1;
    }
    this.current = { ...this.current, ...fields, items, partial };
    this.turns = [...this.turns.slice(0, -1), this.current];
  }
}

/**
 * Storage wrapper that works with Buzz's native `agents.storage` (async/sync)
 * and falls back cleanly to `localStorage` or an in-memory Map for tests.
 */
class PluginStore {
  constructor(agentStorage, localStorageRef) {
    this.agentStorage = agentStorage;
    this.local = localStorageRef;
    this.memory = new Map();
  }

  get(key) {
    try {
      if (this.agentStorage && typeof this.agentStorage.get === "function") {
        const val = this.agentStorage.get(key);
        if (typeof val === "string") return val;
      }
    } catch {
      // Fall through to local/memory storage.
    }
    try {
      if (this.local && typeof this.local.getItem === "function") {
        const val = this.local.getItem(key);
        if (typeof val === "string") return val;
      }
    } catch {
      // Fall through to memory storage.
    }
    return this.memory.get(key) ?? null;
  }

  async set(key, value) {
    if (value == null) this.memory.delete(key);
    else this.memory.set(key, value);
    try {
      if (this.agentStorage && typeof this.agentStorage.set === "function") {
        await this.agentStorage.set(key, value);
        return;
      }
    } catch {
      // Fall through.
    }
    try {
      if (this.local && typeof this.local.setItem === "function") {
        if (value == null) this.local.removeItem(key);
        else this.local.setItem(key, value);
      }
    } catch {
      // Keep memory copy only.
    }
  }

  getJson(key, fallback) {
    const raw = this.get(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  setJson(key, value) {
    return this.set(key, value == null ? null : JSON.stringify(value));
  }
}

/**
 * Tracks per-agent saved conversation transcripts and Muse usage observations.
 */
class ActivityAndUsageStore {
  constructor(store) {
    this.store = store;
    this.listeners = new Set();
  }

  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  notify() {
    for (const listener of this.listeners) listener();
  }

  indexKey(agentKey) {
    return `${STORAGE_PREFIX}:conversations:${agentKey}`;
  }

  transcriptKey(agentKey, convKey) {
    return `${STORAGE_PREFIX}:transcript:${agentKey}:${convKey}`;
  }

  usageKey(agentKey) {
    return `${STORAGE_PREFIX}:usage:${agentKey}`;
  }

  listConversations(agentKey) {
    const raw = this.store.getJson(this.indexKey(agentKey), []);
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => isRecord(item) && typeof item.key === "string").sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }

  getBinding(agentKey, convKey) {
    return this.listConversations(agentKey).find((row) => row.key === convKey);
  }

  async saveBinding(agentKey, binding) {
    const rows = this.listConversations(agentKey).filter((r) => r.key !== binding.key);
    rows.unshift(binding);
    const evicted = rows.splice(MAX_CONVERSATIONS_PER_AGENT);
    await this.store.setJson(this.indexKey(agentKey), rows);
    for (const old of evicted) {
      await this.store.set(this.transcriptKey(agentKey, old.key), null);
    }
    this.notify();
  }

  async removeBinding(agentKey, convKey) {
    const rows = this.listConversations(agentKey).filter((r) => r.key !== convKey);
    await this.store.setJson(this.indexKey(agentKey), rows);
    await this.store.set(this.transcriptKey(agentKey, convKey), null);
    this.notify();
  }

  readTranscript(agentKey, convKey) {
    const saved = this.store.getJson(this.transcriptKey(agentKey, convKey), null);
    if (!isRecord(saved) || !Array.isArray(saved.turns)) return null;
    return { turns: saved.turns, clipped: Boolean(saved.clipped) };
  }

  async saveTranscript(agentKey, convKey, transcript) {
    await this.store.setJson(this.transcriptKey(agentKey, convKey), transcript);
    this.notify();
  }

  async recordUsage(agentKey, { sessionId, model, usedTokens, windowTokens, costUsd, place, wake, at = Date.now() }) {
    if (!sessionId) return;
    const cutoff = Date.now() - USAGE_RETENTION_DAYS * DAY_MS;
    const all = this.store.getJson(this.usageKey(agentKey), {});
    const map = isRecord(all) ? { ...all } : {};

    // Prune stale sessions.
    for (const [id, entry] of Object.entries(map)) {
      if (!isRecord(entry) || (entry.lastAt ?? 0) < cutoff) delete map[id];
    }

    const existing = isRecord(map[sessionId])
      ? map[sessionId]
      : { id: sessionId, startedAt: at, lastAt: at, observations: [], ...(place && { place }), ...(wake && { wake }) };

    const observations = Array.isArray(existing.observations) ? existing.observations.slice() : [];
    const lastObs = observations.at(-1);
    const deltaTokens = Math.max(0, (Number(usedTokens) || 0) - (Number(existing.lastUsedTokens) || 0));
    const deltaCost =
      typeof costUsd === "number" && Number.isFinite(costUsd)
        ? Math.max(0, costUsd - (Number(existing.lastCostUsd) || 0))
        : undefined;

    if (deltaTokens > 0 || (deltaCost !== undefined && deltaCost > 0) || !lastObs) {
      observations.push({
        at,
        ...(model ? { model } : {}),
        tokens: {
          input: deltaTokens,
          output: 0,
          total: deltaTokens,
        },
        ...(deltaCost !== undefined && deltaCost > 0 ? { costUsd: Number(deltaCost.toFixed(6)) } : {}),
      });
      while (observations.length > MAX_OBSERVATIONS_PER_SESSION) observations.shift();
    }

    map[sessionId] = {
      ...existing,
      ...(place && !existing.place ? { place } : {}),
      ...(wake && !existing.wake ? { wake } : {}),
      lastAt: Math.max(existing.lastAt ?? at, at),
      lastUsedTokens: Number(usedTokens) || existing.lastUsedTokens || 0,
      ...(Number.isFinite(windowTokens) && windowTokens > 0 ? { windowTokens } : {}),
      ...(typeof costUsd === "number" && Number.isFinite(costUsd) ? { lastCostUsd: costUsd } : {}),
      observations,
    };

    const keys = Object.keys(map).sort((a, b) => (map[b].lastAt ?? 0) - (map[a].lastAt ?? 0));
    for (const stale of keys.slice(MAX_USAGE_SESSIONS)) delete map[stale];

    await this.store.setJson(this.usageKey(agentKey), map);
  }

  async readUsageSnapshots(agent, { since = 0, signal } = {}, agentsService) {
    signal?.throwIfAborted();
    const raw = this.store.getJson(this.usageKey(agent.key), {});
    if (!isRecord(raw)) return [];
    const reads = agentsService?.conversationReads?.(agent.key);
    const snapshots = [];
    const encoder = new TextEncoder();

    const entries = Object.values(raw)
      .filter((e) => isRecord(e) && typeof e.id === "string" && (e.lastAt ?? 0) >= since)
      .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.id.localeCompare(b.id));

    for (const entry of entries) {
      signal?.throwIfAborted();
      const canShowPlace = entry.place && (!reads?.ownerReadable || reads.ownerReadable(entry.place.channelId) === true);
      const snapshot = {
        id: entry.id,
        startedAt: entry.startedAt ?? entry.lastAt,
        lastAt: entry.lastAt,
        observations: Array.isArray(entry.observations) ? entry.observations : [],
        gaps: [],
        ...(entry.wake ? { wake: entry.wake } : {}),
        ...(canShowPlace ? { place: entry.place } : {}),
      };
      const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(snapshot)));
      const revision = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      snapshots.push({ ...snapshot, revision });
    }
    return snapshots;
  }

  async pruneAgent(agentKey) {
    const rows = this.listConversations(agentKey);
    for (const row of rows) {
      await this.store.set(this.transcriptKey(agentKey, row.key), null);
    }
    await this.store.set(this.indexKey(agentKey), null);
    await this.store.set(this.usageKey(agentKey), null);
    this.notify();
  }
}

// === src/runtime.js ===
// Core Muse Code runtime for Buzz Desktop.
// Manages warm `muse acp` sessions, Buzz loopback HTTP MCP servers, inline
// attachments, live Activity transcripts, Usage tracking, Attention wakes,
// and Buzz session controls (Stop, Compact, New session).

const IDLE_EVICT_MS = 20 * 60_000;
const CATALOG_CACHE_MS = 2 * 60_000;
const BUZZ_MCP_SERVER_NAME = "buzz";

const REPLY_TOOL_NAMES = new Set([
  "send",
  "send_message",
  "send_diff",
  "reply",
  "reply_in_subthread",
  "edit",
  "react",
  "post_message",
]);

function isReplyTool(toolName) {
  if (typeof toolName !== "string") return false;
  const bare = toolName.split(/__|: /).at(-1)?.trim().toLowerCase() ?? "";
  return REPLY_TOOL_NAMES.has(bare);
}

function stepFromUpdate(update) {
  if (!isRecord(update)) return undefined;
  switch (update.sessionUpdate) {
    case "agent_thought_chunk":
    case "agent_thought":
      return { tool: "Thinking" };
    case "agent_message_chunk":
    case "agent_message":
      return { tool: "Writing reply" };
    case "tool_call": {
      const name = typeof update.name === "string" && update.name ? update.name : "";
      const title = typeof update.title === "string" && update.title ? update.title : "";
      const raw = name || title.split(" · ")[0] || "Tool";
      const isBuzz = /^(?:mcp__)?buzz__|^buzz: /i.test(raw);
      const tool = raw.split(/__|: /).at(-1)?.trim() || "Tool";
      const input = isRecord(update.rawInput) ? update.rawInput : {};
      const targetKey = ["path", "file_path", "command", "pattern", "query", "url", "description"].find(
        (k) => typeof input[k] === "string" && input[k].trim(),
      );
      const target = targetKey ? String(input[targetKey]).slice(0, 80) : title && title !== tool ? title.slice(0, 80) : undefined;
      return { tool, ...(target ? { target } : {}), ...(isBuzz ? { origin: "buzz" } : {}) };
    }
    default:
      return undefined;
  }
}

function extractEventIds(trigger) {
  if (!isRecord(trigger)) return [];
  if (trigger.type === "catch-up" && Array.isArray(trigger.events)) {
    return trigger.events.map((e) => e?.event?.id).filter((id) => typeof id === "string" && id);
  }
  return typeof trigger.event?.id === "string" ? [trigger.event.id] : [];
}

function conversationPlaceKey(place, scope) {
  if (!place?.channelId) return "";
  if (scope === "channel" || !place.root) return place.channelId;
  return `${place.channelId}/${place.root}`;
}

class MuseRuntime {
  constructor(host, kit, activityStore, options = {}) {
    this.host = host;
    this.kit = kit;
    this.activityStore = activityStore;
    this.options = options;
    this.providerOverride = options.providerOverride;
    this.lanes = new Map();
    this.warm = new Map(); // `${agentKey}:${convKey}` -> WorkerEntry
    this.activeTurns = new Map(); // `${agentKey}:${convKey}` -> { cancel, signal }
    this.catalogs = new Map();
    this.settingsDrafts = new Map();
    this.listeners = new Set();
    this.authListeners = new Set();
    this.revision = 0;
    this.disposed = false;
  }

  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.revision;

  changed() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }

  credentialsRenewed = (listener) => {
    this.authListeners.add(listener);
    return () => this.authListeners.delete(listener);
  };

  notifyCredentialsChanged() {
    for (const listener of this.authListeners) listener();
  }

  workerKey(agentKey, convKey) {
    return `${agentKey}:${convKey}`;
  }

  /**
   * Probes `muse acp` once to discover live available models for the Create /
   * Settings dropdowns. Cached briefly per workspace.
   */
  async catalog(workspace, agent, { force = false } = {}) {
    const ws = (workspace ?? "").trim();
    const cacheKey = `${ws}|${agent?.pubkey ?? ""}`;
    const now = Date.now();
    const cached = this.catalogs.get(cacheKey);
    if (!force && cached && cached.expires > now) {
      return cached.promise;
    }

    const promise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new MuseError("Timed out checking Muse Code models.")), SETUP_TIMEOUT_MS);
      const acp = new MuseAcpClient(this.host, {
        onPermission: () => ({ outcome: "cancelled" }),
      });
      try {
        const cwd = await this.resolveWorkspace(ws, controller.signal);
        const args = buildLaunchArgs({ workspace: ws }, { provider: this.providerOverride });
        await acp.open(cwd, args, controller.signal, { envAgent: agent?.pubkey });
        const init = await acp.initialize(controller.signal);
        const session = await acp.newSession(cwd, [], controller.signal);
        const modelOpt = parseSelectOption(session?.configOptions, "model");
        const modeOpt = parseSelectOption(session?.configOptions, "mode");
        return {
          version: typeof init?.agentInfo?.version === "string" ? init.agentInfo.version : "",
          currentModel: modelOpt?.current ?? "",
          models: modelOpt?.choices ?? [],
          modes: modeOpt?.choices ?? [],
          capabilities: init?.agentCapabilities ?? {},
        };
      } finally {
        clearTimeout(timer);
        await acp.close().catch(() => {});
      }
    })();

    const entry = { expires: now + CATALOG_CACHE_MS, promise, resolved: null };
    this.catalogs.set(cacheKey, entry);
    promise.then(
      (res) => {
        entry.resolved = res;
        this.changed();
      },
      () => {
        if (this.catalogs.get(cacheKey) === entry) this.catalogs.delete(cacheKey);
      },
    );
    return promise;
  }

  models(agent) {
    const cfg = normalizeConfig(agent?.config);
    const cached = this.catalogs.get(`${cfg.workspace.trim()}|${agent?.pubkey ?? ""}`);
    if (!cached?.resolved) return [];
    return cached.resolved.models.map((m) => ({ id: m.id, label: m.label }));
  }

  async resolveWorkspace(workspace, signal) {
    const trimmed = (workspace ?? "").trim();
    if (!trimmed) throw new MuseError("Enter a workspace directory in the agent's Settings.");
    try {
      return await this.host.resolveDirectory(trimmed, { create: false });
    } catch {
      signal?.throwIfAborted();
      throw new MuseError(`Buzz could not open workspace "${trimmed}". Check that the folder exists.`);
    }
  }

  /**
   * Serializes operations on one `(agentKey, convKey)` conversation lane.
   */
  enqueue(laneKey, task) {
    const prior = this.lanes.get(laneKey) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(task);
    const tracked = next.finally(() => {
      if (this.lanes.get(laneKey) === tracked) this.lanes.delete(laneKey);
    });
    this.lanes.set(laneKey, tracked);
    return next;
  }

  scheduleIdleClose(wKey, entry) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(() => {
      if (this.warm.get(wKey) === entry && !entry.busy) {
        void this.closeWorker(wKey, entry);
      }
    }, IDLE_EVICT_MS);
  }

  async closeWorker(wKey, entry) {
    if (!entry || entry.closed) return;
    entry.closed = true;
    clearTimeout(entry.idleTimer);
    if (this.warm.get(wKey) === entry) this.warm.delete(wKey);
    await Promise.allSettled([
      entry.acp.close(),
      entry.mcpServer?.close?.(),
    ]);
    this.changed();
  }

  async stopIdle() {
    const idle = [...this.warm.entries()].filter(([, e]) => !e.busy);
    if (!idle.length) return;
    idle.sort((a, b) => (a[1].lastUsedAt ?? 0) - (b[1].lastUsedAt ?? 0));
    const [wKey, entry] = idle[0];
    await this.closeWorker(wKey, entry);
  }

  conversations(agentKey) {
    const saved = this.activityStore.listConversations(agentKey);
    const byKey = new Map(saved.map((row) => [row.key, { ...row, working: false }]));
    for (const [wKey, entry] of this.warm) {
      if (!wKey.startsWith(`${agentKey}:`)) continue;
      const convKey = entry.convKey;
      const existing = byKey.get(convKey);
      byKey.set(convKey, {
        key: convKey,
        channelId: existing?.channelId ?? parseConversationKey(convKey)?.channelId ?? convKey,
        root: existing?.root ?? parseConversationKey(convKey)?.root,
        label: existing?.label ?? entry.where ?? convKey.slice(0, 8),
        sessionId: entry.sessionId,
        at: Math.max(existing?.at ?? 0, entry.lastUsedAt ?? 0),
        working: entry.busy,
      });
    }
    return [...byKey.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }

  liveTranscript(agentKey, convKey) {
    const entry = this.warm.get(this.workerKey(agentKey, convKey));
    if (entry?.transcript) return entry.transcript.snapshot();
    return this.activityStore.readTranscript(agentKey, convKey);
  }

  sessionState(agent, place) {
    const cfg = normalizeConfig(agent?.config);
    const convKey = conversationPlaceKey(place, cfg.scope);
    const wKey = this.workerKey(agent.key, convKey);
    const entry = this.warm.get(wKey);
    return entry?.busy || this.activeTurns.has(wKey) ? "active" : "idle";
  }

  async sessionControl(agent, place, action) {
    const cfg = normalizeConfig(agent?.config);
    const convKey = conversationPlaceKey(place, cfg.scope);
    const wKey = this.workerKey(agent.key, convKey);

    if (action === "interrupt") {
      const active = this.activeTurns.get(wKey);
      if (active) await active.cancel();
      return;
    }

    if (action === "compact") {
      if (this.sessionState(agent, place) !== "idle") {
        throw new MuseError("Wait for the active turn to finish before compacting.");
      }
      await this.enqueue(wKey, () => this.runCompact(agent, convKey, cfg));
      return;
    }

    // "new" / "reset"
    if (this.sessionState(agent, place) !== "idle") {
      throw new MuseError("Wait for the active turn to finish before starting a new session.");
    }
    await this.enqueue(wKey, async () => {
      const entry = this.warm.get(wKey);
      if (entry) await this.closeWorker(wKey, entry);
      await this.activityStore.removeBinding(agent.key, convKey);
      this.changed();
    });
  }

  async runCompact(agent, convKey, cfg) {
    const wKey = this.workerKey(agent.key, convKey);
    const controller = new AbortController();
    let entry = this.warm.get(wKey);
    const binding = this.activityStore.getBinding(agent.key, convKey);
    if (!entry && !binding?.sessionId) {
      throw new MuseError("There is no saved Muse Code session to compact for this conversation.");
    }
    if (!entry) {
      const cwd = await this.resolveWorkspace(cfg.workspace, controller.signal);
      entry = await this.openWorker({
        agentKey: agent.key,
        envAgent: agent.pubkey,
        convKey,
        cwd,
        cfg,
        savedSessionId: binding.sessionId,
        where: binding.label,
        signal: controller.signal,
      });
    }
    if (entry.commands.size > 0 && !entry.commands.has("compact")) {
      throw new MuseError("This Muse Code session does not advertise `/compact`.");
    }
    entry.busy = true;
    entry.lastUsedAt = Date.now();
    this.activeTurns.set(wKey, {
      cancel: async () => {
        controller.abort(new MuseError("Compaction cancelled."));
        await entry.acp.cancel(entry.sessionId);
      },
    });
    this.changed();
    entry.transcript.startTurn({ isCompact: true, model: entry.currentModel });
    try {
      await entry.acp.prompt(entry.sessionId, [{ type: "text", text: "/compact" }], controller.signal);
      entry.transcript.finish("ended", Date.now());
      await this.activityStore.saveTranscript(agent.key, convKey, entry.transcript.snapshot());
    } catch (error) {
      entry.transcript.addNotice("Compaction failed", error?.message || "Unknown error", "error");
      entry.transcript.finish("error", Date.now());
      await this.activityStore.saveTranscript(agent.key, convKey, entry.transcript.snapshot());
      throw error;
    } finally {
      entry.busy = false;
      this.activeTurns.delete(wKey);
      this.scheduleIdleClose(wKey, entry);
      this.changed();
    }
  }

  async openWorker({ agentKey, envAgent, convKey, cwd, cfg, savedSessionId, where, signal }) {
    const wKey = this.workerKey(agentKey, convKey);
    const fingerprint = processFingerprint(cfg);
    const entry = {
      agentKey,
      convKey,
      cwd,
      where: where ?? convKey.slice(0, 8),
      fingerprint,
      acp: null,
      mcpServer: null,
      sessionId: "",
      capabilities: {},
      configOptions: [],
      commands: new Set(),
      currentModel: "",
      currentMode: "",
      contextTokens: undefined,
      presentedStanding: "",
      busy: false,
      closed: false,
      lastUsedAt: Date.now(),
      idleTimer: null,
      activeTurn: null,
      transcript: null,
    };

    const mcpServer = await this.host.serveMcp(async (message) => {
      if (entry.closed) {
        return {
          jsonrpc: "2.0",
          id: message?.id ?? 0,
          error: { code: -32000, message: "Buzz MCP bridge has closed." },
        };
      }
      const turn = entry.activeTurn;
      const handler = turn?.mcpHandler ?? entry.fallbackMcpHandler;
      if (!handler) {
        if (message?.method === "initialize") {
          return {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "buzz", version: "1" },
            },
          };
        }
        if (message?.method === "tools/list") {
          return { jsonrpc: "2.0", id: message.id, result: { tools: [] } };
        }
        return {
          jsonrpc: "2.0",
          id: message?.id ?? 0,
          error: { code: -32000, message: "No active Buzz turn." },
        };
      }
      const response = await handler(message);
      if (
        turn &&
        message?.method === "tools/call" &&
        !response?.error &&
        !response?.result?.isError &&
        isReplyTool(message?.params?.name)
      ) {
        turn.repliedViaTool = true;
      }
      return response;
    });
    entry.mcpServer = mcpServer;

    const acp = new MuseAcpClient(this.host, {
      onPermission: (params) => {
        const policy = entry.activeTurn?.permissionPolicy ?? { readOnly: true };
        const decision = decidePermission(params, policy);
        if (decision.outcome === "cancelled" && entry.activeTurn) {
          entry.activeTurn.permissionDeclined = true;
        }
        return decision;
      },
      onUpdate: (params) => {
        if (!isRecord(params) || !isRecord(params.update)) return;
        const update = params.update;
        if (update.sessionUpdate === "available_commands_update" && Array.isArray(update.availableCommands)) {
          entry.commands = new Set(
            update.availableCommands
              .map((c) => (typeof c?.name === "string" ? c.name.replace(/^\/+/, "").toLowerCase() : ""))
              .filter(Boolean),
          );
          return;
        }
        if (update.sessionUpdate === "config_option_update" && Array.isArray(update.configOptions)) {
          entry.configOptions = update.configOptions;
          entry.currentModel = parseSelectOption(entry.configOptions, "model")?.current || entry.currentModel;
          entry.currentMode = parseSelectOption(entry.configOptions, "mode")?.current || entry.currentMode;
          return;
        }
        if (update.sessionUpdate === "current_mode_update" && typeof update.currentModeId === "string") {
          entry.currentMode = update.currentModeId;
          return;
        }
        if (update.sessionUpdate === "session_info_update" && typeof update.title === "string" && update.title.trim()) {
          entry.activeTurn?.onTitle?.(update.title.trim());
          return;
        }
        if (update.sessionUpdate === "usage_update") {
          if (typeof update.used === "number" && Number.isFinite(update.used) && update.used > 0) {
            entry.contextTokens = update.used;
          }
          const costAmount = typeof update.cost?.amount === "number" && Number.isFinite(update.cost.amount)
            ? update.cost.amount
            : undefined;
          entry.activeTurn?.onUsage?.({
            usedTokens: typeof update.used === "number" ? update.used : 0,
            windowTokens: typeof update.size === "number" ? update.size : undefined,
            costUsd: costAmount,
          });
          return;
        }

        if (entry.activeTurn) {
          if (
            (update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "agent_message") &&
            typeof update.content?.text === "string"
          ) {
            entry.activeTurn.replyText += update.content.text;
          }
          const step = stepFromUpdate(update);
          if (step) entry.activeTurn.onStep?.(step);
        }

        if (entry.transcript) {
          entry.transcript.applyUpdate(update);
          this.changed();
        }
      },
      onClose: () => {
        if (!entry.closed) {
          entry.closed = true;
          clearTimeout(entry.idleTimer);
          if (this.warm.get(wKey) === entry) this.warm.delete(wKey);
          void entry.mcpServer?.close?.().catch(() => {});
          this.changed();
        }
      },
    });
    entry.acp = acp;

    const buzzMcp = {
      type: "http",
      name: BUZZ_MCP_SERVER_NAME,
      url: mcpServer.url,
      headers: mcpServer.headers,
    };

    try {
      const args = buildLaunchArgs(cfg, { provider: this.providerOverride });
      await acp.open(cwd, args, signal, { envAgent, makeRoom: { signal } });
      await acp.initialize(signal);
      entry.capabilities = acp.capabilities;

      let sessionResult = null;
      let resumed = false;
      if (savedSessionId) {
        try {
          if (isRecord(acp.capabilities?.sessionCapabilities?.resume)) {
            sessionResult = await acp.resumeSession(savedSessionId, cwd, [buzzMcp], signal);
            entry.sessionId = savedSessionId;
            resumed = true;
          } else if (acp.capabilities?.loadSession === true) {
            sessionResult = await acp.loadSession(savedSessionId, cwd, [buzzMcp], signal);
            entry.sessionId = savedSessionId;
            resumed = true;
          }
        } catch {
          // Saved session unavailable on disk; fall back cleanly to a fresh session.
          resumed = false;
        }
      }

      if (!resumed) {
        sessionResult = await acp.newSession(cwd, [buzzMcp], signal);
        entry.sessionId = typeof sessionResult?.sessionId === "string" ? sessionResult.sessionId : "";
        if (!entry.sessionId) {
          throw new MuseError("Muse Code did not return a session ID.");
        }
      }

      entry.configOptions = Array.isArray(sessionResult?.configOptions) ? sessionResult.configOptions : [];
      entry.currentModel = parseSelectOption(entry.configOptions, "model")?.current ?? "";
      entry.currentMode = parseSelectOption(entry.configOptions, "mode")?.current ?? "";
      entry.resumed = resumed;

      const savedTranscript = resumed ? this.activityStore.readTranscript(agentKey, convKey) : null;
      entry.transcript = new ConversationTranscript(convKey, entry.sessionId, savedTranscript);

      this.warm.set(wKey, entry);
      this.changed();
      return entry;
    } catch (error) {
      await this.closeWorker(wKey, entry);
      throw error;
    }
  }

  async applySessionSettings(entry, cfg, requestedModel, signal) {
    const modeOpt = parseSelectOption(entry.configOptions, "mode");
    const desiredMode = cfg.approvalMode;
    if (modeOpt && desiredMode && entry.currentMode !== desiredMode && modeOpt.choices.some((c) => c.id === desiredMode)) {
      const updated = await entry.acp.setConfigOption(entry.sessionId, modeOpt.id, desiredMode, signal, {
        label: "approval mode",
      });
      if (Array.isArray(updated?.configOptions)) {
        entry.configOptions = updated.configOptions;
      }
      entry.currentMode = desiredMode;
    }

    const modelOpt = parseSelectOption(entry.configOptions, "model");
    const desiredModel = (requestedModel || cfg.model || "").trim();
    if (modelOpt && desiredModel && entry.currentModel !== desiredModel) {
      if (modelOpt.choices.length > 0 && !modelOpt.choices.some((c) => c.id === desiredModel)) {
        throw new ModelUnavailableError(desiredModel);
      }
      const updated = await entry.acp.setConfigOption(entry.sessionId, modelOpt.id, desiredModel, signal, {
        label: "model",
        model: desiredModel,
      });
      if (Array.isArray(updated?.configOptions)) {
        entry.configOptions = updated.configOptions;
      }
      entry.currentModel = desiredModel;
    }
  }

  async run(delivery) {
    const cfg = normalizeConfig(delivery.config);
    const conversation = await this.kit.conversation(delivery, cfg.scope);
    if (!conversation) {
      delivery.ignored?.();
      return;
    }
    delivery.signal?.throwIfAborted();

    const wKey = this.workerKey(delivery.agent.key, conversation.key);
    const task = this.enqueue(wKey, () => this.executeTurn({
      delivery,
      conversation,
      convKey: conversation.key,
      cfg,
    }));
    delivery.workingUntil?.(task.catch(() => {}));
    return task;
  }

  async runOnce(turn) {
    const delivery = turn.delivery;
    const cfg = normalizeConfig(delivery.config);
    const convKey = `${turn.key}/${crypto.randomUUID()}`;
    const wKey = this.workerKey(delivery.agent.key, convKey);
    const standaloneText = typeof turn.prompt === "function" ? await turn.prompt(turn.signal) : String(turn.prompt ?? "");
    return this.enqueue(wKey, () =>
      this.executeTurn({
        delivery: { ...delivery, signal: turn.signal ?? delivery.signal },
        conversation: undefined,
        convKey,
        cfg,
        standaloneText,
        standaloneWake: turn.key,
      }),
    );
  }

  async executeTurn({ delivery, conversation, convKey, cfg, standaloneText, standaloneWake }) {
    const agent = delivery.agent;
    const wKey = this.workerKey(agent.key, convKey);
    const stopController = new AbortController();
    const forwardAbort = () => stopController.abort(delivery.signal.reason);
    if (delivery.signal?.aborted) stopController.abort(delivery.signal.reason);
    else delivery.signal?.addEventListener("abort", forwardAbort, { once: true });
    const signal = stopController.signal;

    let entry = null;
    let promptHandle = null;
    let started = false;
    let failed = false;
    let stopReason = "";
    let usageSnapshot = null;

    const cleanupInterrupt = delivery.interruptible?.(async () => {
      stopController.abort(new MuseError("Turn stopped by user."));
      if (entry?.sessionId) await entry.acp.cancel(entry.sessionId);
    });

    try {
      const problems = validateConfig(cfg);
      if (problems.length) throw new MuseError(problems[0]);

      const cwd = await this.resolveWorkspace(cfg.workspace, signal);
      const fingerprint = processFingerprint(cfg);
      const savedBinding = conversation ? this.activityStore.getBinding(agent.key, convKey) : undefined;

      // Reuse warm worker only when process-level flags & cwd match.
      const existing = this.warm.get(wKey);
      if (existing && (existing.closed || existing.fingerprint !== fingerprint || existing.cwd !== cwd)) {
        await this.closeWorker(wKey, existing);
      }

      const mcpHandler = this.kit.tools(agent, conversation, {
        workspaceAccess: true,
        read: (path) => this.host.readFile(path, { cwd }),
        contextTokens: () => entry?.contextTokens,
      });

      entry = this.warm.get(wKey);
      if (!entry) {
        entry = await this.openWorker({
          agentKey: agent.key,
          envAgent: agent.pubkey,
          convKey,
          cwd,
          cfg,
          savedSessionId: savedBinding?.sessionId,
          where: conversation?.where ?? standaloneWake,
          signal,
        });
      }
      entry.fallbackMcpHandler = mcpHandler;
      entry.busy = true;
      entry.lastUsedAt = Date.now();
      clearTimeout(entry.idleTimer);
      this.activeTurns.set(wKey, {
        cancel: async () => {
          stopController.abort(new MuseError("Turn stopped by user."));
          await entry.acp.cancel(entry.sessionId);
        },
      });
      this.changed();

      const requestedModel = typeof delivery.model === "string" ? delivery.model.trim() : "";
      await this.applySessionSettings(entry, cfg, requestedModel, signal);

      const standing = await this.kit.systemPrompt(delivery, {
        scope: cfg.scope,
        cwd,
        instructions: cfg.instructions,
        tools: true,
        ...(conversation && { conversation }),
      });

      let turnText = "";
      if (conversation) {
        const cursor = entry.resumed || savedBinding?.sessionId === entry.sessionId ? savedBinding?.cursor : undefined;
        promptHandle = await this.kit.turnPrompt(delivery, conversation, { ...(cursor ? { cursor } : {}) });
        turnText = promptHandle.text;
      } else {
        turnText = this.kit.standalonePrompt(agent, standaloneText ?? "");
      }

      const { blocks: attachmentBlocks, notes: attachmentNotes } = await buildAttachmentBlocks(
        delivery,
        entry.capabilities,
        cwd,
        (path, dir) => this.host.readFile(path, { cwd: dir }),
        signal,
      );

      const parts = [];
      if (standing && standing !== entry.presentedStanding) {
        parts.push(
          entry.presentedStanding
            ? `Updated standing instructions:\n\n${standing}`
            : standing,
        );
      }
      if (turnText) parts.push(turnText);
      if (attachmentNotes.length) parts.push(attachmentNotes.join("\n"));

      const combinedText = parts.join("\n\n").trim();
      const promptBlocks = [{ type: "text", text: combinedText }, ...attachmentBlocks];

      const turnState = {
        mcpHandler,
        repliedViaTool: false,
        permissionDeclined: false,
        replyText: "",
        permissionPolicy: {
          readOnly: false,
          buzzServerName: BUZZ_MCP_SERVER_NAME,
          approvalMode: cfg.approvalMode,
          allowEdits: cfg.allowEdits,
          allowShell: cfg.allowShell,
        },
        onStep: (step) => delivery.step?.(step),
        onTitle: (title) => {
          if (conversation?.topLevel) delivery.named?.(title);
        },
        onUsage: (u) => {
          usageSnapshot = u;
        },
      };
      entry.activeTurn = turnState;

      entry.transcript.startTurn({
        promptText: turnText || combinedText,
        eventIds: extractEventIds(delivery.trigger),
        model: entry.currentModel || requestedModel || cfg.model,
        startedAt: Date.now(),
      });
      this.changed();

      started = true;
      delivery.acknowledged?.();
      delivery.accepted?.();

      const result = await entry.acp.prompt(entry.sessionId, promptBlocks, signal, {
        model: entry.currentModel || requestedModel || cfg.model,
      });
      stopReason = result?.stopReason ?? "";
      entry.presentedStanding = standing;
      entry.lastUsedAt = Date.now();

      if (usageSnapshot) {
        await this.activityStore.recordUsage(agent.key, {
          sessionId: entry.sessionId,
          model: entry.currentModel || requestedModel || cfg.model,
          usedTokens: usageSnapshot.usedTokens,
          windowTokens: usageSnapshot.windowTokens,
          costUsd: usageSnapshot.costUsd,
          place: conversation
            ? {
                channelId: conversation.channel,
                ...(conversation.root ? { root: conversation.root } : {}),
                ...(conversation.where ? { label: conversation.where } : {}),
              }
            : undefined,
          wake: standaloneWake,
          at: Date.now(),
        });
      }

      if (conversation && !turnState.repliedViaTool) {
        const fallbackReply = turnState.replyText.trim();
        if (fallbackReply) {
          await this.kit.reply(agent, conversation, fallbackReply);
        } else if (turnState.permissionDeclined) {
          await this.kit.reply(
            agent,
            conversation,
            "Muse Code stopped because a tool permission request was declined. Adjust Approval mode or safety toggles in Settings if you want to permit it.",
            { notifyOwner: true },
          );
        }
      }

      if (conversation) {
        await this.activityStore.saveBinding(agent.key, {
          key: convKey,
          channelId: conversation.channel,
          ...(conversation.root ? { root: conversation.root } : {}),
          label: conversation.where,
          sessionId: entry.sessionId,
          cursor: promptHandle?.cursor ?? savedBinding?.cursor ?? "",
          at: Date.now(),
        });
      }

      return { ok: true, stopReason, sessionId: entry.sessionId, replyText: turnState.replyText };
    } catch (error) {
      failed = true;
      if (!started && promptHandle) promptHandle.restore();
      if (signal.aborted) return { ok: false, stopped: true };

      const safe =
        error instanceof MuseError
          ? error
          : new MuseError(`${PLUGIN_NAME} could not finish this turn. Check the agent's Activity tab for details.`);

      if (safe instanceof SignedOutError) {
        this.notifyCredentialsChanged();
      }
      if (entry?.transcript && started) {
        entry.transcript.addNotice("Turn failed", safe.message, "error");
      }
      if (conversation) {
        await this.kit
          .reply(agent, conversation, safe.message, {
            notifyOwner: true,
            ...(safe instanceof ModelUnavailableError && { modelUnavailable: safe.modelUnavailable }),
          })
          .catch(() => {});
      }
      throw safe;
    } finally {
      delivery.signal?.removeEventListener("abort", forwardAbort);
      if (typeof cleanupInterrupt === "function") cleanupInterrupt();
      this.activeTurns.delete(wKey);
      if (entry) {
        entry.activeTurn = null;
        entry.busy = false;
        if (started && entry.transcript) {
          const outcome = signal.aborted || stopReason === "cancelled" ? "stopped" : failed ? "error" : "ended";
          entry.transcript.finish(outcome, Date.now());
          if (conversation) {
            await this.activityStore.saveTranscript(agent.key, convKey, entry.transcript.snapshot()).catch(() => {});
          }
        }
        if (!conversation) {
          // One-off Attention wake sessions don't stay warm.
          await this.closeWorker(wKey, entry);
        } else if (!entry.closed) {
          this.scheduleIdleClose(wKey, entry);
        }
      }
      this.changed();
    }
  }

  async retire(agentKey) {
    const keys = [...this.warm.keys()].filter((k) => k.startsWith(`${agentKey}:`));
    await Promise.allSettled(keys.map((k) => this.closeWorker(k, this.warm.get(k))));
    this.settingsDrafts.delete(agentKey);
    await this.activityStore.pruneAgent(agentKey).catch(() => {});
    this.changed();
  }

  async dispose() {
    this.disposed = true;
    const entries = [...this.warm.entries()];
    this.warm.clear();
    await Promise.allSettled(entries.map(([k, e]) => this.closeWorker(k, e)));
    this.listeners.clear();
    this.authListeners.clear();
  }
}

// === src/ui.js ===
// Native Buzz React UI for Muse Code: HarnessIcon, Create & Settings tabs,
// and native Activity transcript viewer. Uses classic `React.createElement`
// from `ctx.react` with zero runtime imports.

const MUSE_LOGO_PATH = [
  "M5.53 3.91C5.78 3.85 6.03 3.85 6.25 3.90C6.46 3.95 6.67 4.05 6.84 4.20C7.03 4.37 7.21 4.68 7.30 4.91",
  "C7.38 5.10 7.39 5.22 7.40 5.46C7.43 5.92 7.36 6.61 7.26 7.48C7.09 9.04 6.60 11.86 6.27 14.05",
  "C7.67 11.46 9.66 7.54 10.48 6.28C10.76 5.85 10.85 5.67 11.11 5.46C11.38 5.25 11.78 5.07 12.07 5.02",
  "C12.29 4.98 12.47 5.01 12.67 5.07C12.89 5.14 13.15 5.24 13.31 5.42C13.50 5.62 13.61 5.89 13.69 6.26",
  "C13.81 6.87 13.70 7.78 13.64 8.79C13.55 10.30 13.28 12.54 13.10 14.42",
  "C14.23 12.50 15.74 9.66 16.48 8.67C16.76 8.29 16.91 8.13 17.16 7.95C17.38 7.78 17.66 7.65 17.89 7.60",
  "C18.08 7.56 18.25 7.57 18.44 7.60C18.63 7.64 18.87 7.73 19.03 7.85C19.18 7.96 19.31 8.12 19.40 8.28",
  "C19.50 8.46 19.55 8.56 19.59 8.88C19.74 10.03 19.30 14.24 19.16 16.91",
  "C20.12 15.45 21.35 13.16 22.05 12.52C22.33 12.27 22.55 12.19 22.76 12.14",
  "C22.91 12.11 23.03 12.11 23.17 12.15C23.34 12.19 23.56 12.28 23.69 12.42",
  "C23.85 12.58 23.97 12.84 24.00 13.10C24.04 13.44 23.94 13.85 23.76 14.31",
  "C23.47 15.06 22.73 16.18 22.15 17.01C21.59 17.81 20.92 18.71 20.37 19.22",
  "C19.99 19.57 19.67 19.81 19.28 19.96C18.90 20.10 18.43 20.16 18.07 20.11",
  "C17.76 20.07 17.47 19.93 17.25 19.76C17.05 19.59 16.91 19.34 16.80 19.12",
  "C16.71 18.93 16.67 18.78 16.64 18.54C16.59 18.18 16.62 17.78 16.64 17.18",
  "C16.69 16.01 16.94 13.74 17.09 12.02C16.14 13.72 15.04 15.80 14.24 17.13",
  "C13.72 18.00 13.24 18.82 12.87 19.26C12.66 19.50 12.52 19.64 12.33 19.76",
  "C12.15 19.87 11.95 19.94 11.74 19.97C11.52 20.00 11.25 19.98 11.05 19.91",
  "C10.87 19.85 10.72 19.77 10.59 19.62C10.44 19.43 10.33 19.12 10.27 18.82",
  "C10.20 18.47 10.23 18.21 10.27 17.65C10.35 16.14 10.91 12.15 11.23 9.39",
  "C9.95 12.00 8.27 15.60 7.40 17.22C6.99 17.97 6.73 18.44 6.44 18.84C6.25 19.11 6.12 19.30 5.90 19.48",
  "C5.68 19.66 5.39 19.83 5.12 19.91C4.88 19.98 4.63 20.01 4.39 19.96C4.13 19.91 3.82 19.79 3.63 19.59",
  "C3.43 19.38 3.31 19.01 3.24 18.72C3.18 18.44 3.20 18.32 3.24 17.88C3.35 16.35 4.32 10.95 4.87 7.49",
  "C4.05 8.74 3.00 10.50 2.41 11.25C2.14 11.60 2.00 11.83 1.73 11.98C1.49 12.11 1.15 12.16 0.92 12.14",
  "C0.73 12.12 0.56 12.03 0.42 11.93C0.29 11.82 0.17 11.67 0.10 11.50C0.02 11.29 -0.02 11.00 0.00 10.76",
  "C0.02 10.53 0.10 10.33 0.21 10.08C0.37 9.72 0.59 9.35 0.92 8.86C1.45 8.05 2.58 6.52 3.26 5.72",
  "C3.72 5.18 4.08 4.74 4.50 4.43C4.84 4.18 5.21 3.99 5.53 3.91Z",
].join("");

/**
 * Muse brand mark SVG icon for Buzz's Harness menu & agent cards.
 */
function createHarnessIcon(react) {
  const h = react.createElement;
  const useIdHook = react.useId;
  return function MuseHarnessIcon({ size = "1em", "aria-hidden": hidden = true, ...props }) {
    const dim = typeof size === "number" ? `${size / 16}rem` : size;
    const rawId = typeof useIdHook === "function" ? useIdHook() : "muse-grad";
    const gradId = `muse-logo-${String(rawId).replace(/[^a-zA-Z0-9_-]/g, "")}`;
    return h(
      "svg",
      {
        width: dim,
        height: dim,
        viewBox: "0 0 24 24",
        fill: "none",
        "aria-hidden": hidden,
        focusable: "false",
        ...props,
      },
      h(
        "defs",
        null,
        h(
          "linearGradient",
          { id: gradId, x1: "0%", y1: "30%", x2: "100%", y2: "70%" },
          h("stop", { offset: "0%", stopColor: "#0052DE" }),
          h("stop", { offset: "50%", stopColor: "#006AE6" }),
          h("stop", { offset: "100%", stopColor: "#007BF5" }),
        ),
      ),
      h("path", { fill: `url(#${gradId})`, d: MUSE_LOGO_PATH }),
    );
  };
}

function createSettingsViews(react, runtime) {
  const { createElement: h, useEffect, useId, useState, useSyncExternalStore } = react;
  const stack = { display: "grid", gap: "var(--space-4)", minWidth: 0 };

  const group = (...children) =>
    h("div", { className: "buzz-settings-group", "data-layout": "rows" }, ...children);

  const actionBtn = (label, props) =>
    h(
      "button",
      { type: "button", className: "buzz-button", "data-size": "sm", ...props },
      h("span", { className: "buzz-button-label" }, label),
    );

  function Fields({ value, onChange, disabled, discoveryDisabled, section, harnessControl, agent }) {
    const id = useId();
    const showIdentity = section !== "runtime";
    const showRuntime = section !== "identity";
    const workspace = value.workspace.trim();

    const [revision, setRevision] = useState(0);
    const [catalogState, setCatalogState] = useState(null);

    useEffect(() => {
      if (!showIdentity || !workspace || discoveryDisabled) return;
      let active = true;
      const timer = setTimeout(() => {
        void runtime.catalog(workspace, agent, { force: revision > 0 }).then(
          (catalog) => {
            if (active) setCatalogState({ workspace, revision, catalog });
          },
          (error) => {
            if (active) setCatalogState({ workspace, revision, error: error?.message || "Could not probe Muse." });
          },
        );
      }, 200);
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [showIdentity, workspace, revision, discoveryDisabled, agent?.key, agent?.pubkey]);

    const currentResult =
      catalogState?.workspace === workspace && catalogState.revision === revision ? catalogState : null;
    const catalog = currentResult?.catalog;
    const catalogError = currentResult?.error;
    const loadingCatalog = Boolean(showIdentity && workspace && !discoveryDisabled && !currentResult);

    const models = catalog?.models ?? [];
    const defaultModelObj = models.find((m) => m.id === catalog?.currentModel);
    const defaultModelLabel = defaultModelObj ? `Muse default · ${defaultModelObj.label}` : "Muse default";

    const selectRow = (key, label, currentVal, options, description) =>
      h(
        "div",
        { className: "buzz-preference-row" },
        h(
          "div",
          { className: "buzz-preference-row-content" },
          h("label", { htmlFor: id + key, className: "buzz-preference-row-label" }, label),
          description && h("p", { className: "buzz-preference-row-description" }, description),
        ),
        h(
          "div",
          { className: "buzz-preference-row-trailing" },
          h(
            "select",
            {
              id: id + key,
              className: "buzz-select",
              value: currentVal,
              disabled,
              onChange: (event) => onChange({ ...value, [key]: event.target.value }),
            },
            options,
          ),
        ),
      );

    const toggleRow = (key, label, description) =>
      h(
        "div",
        { className: "buzz-preference-row" },
        h(
          "div",
          { className: "buzz-preference-row-content" },
          h("label", { htmlFor: id + key, className: "buzz-preference-row-label" }, label),
          description && h("p", { id: id + key + "-help", className: "buzz-preference-row-description" }, description),
        ),
        h(
          "div",
          { className: "buzz-preference-row-trailing" },
          h("input", {
            id: id + key,
            type: "checkbox",
            checked: Boolean(value[key]),
            disabled,
            "aria-describedby": description ? id + key + "-help" : undefined,
            onChange: (event) => onChange({ ...value, [key]: event.target.checked }),
          }),
        ),
      );

    const modelOptions = [
      h("option", { key: "", value: "" }, defaultModelLabel),
      ...models.map((m) => h("option", { key: m.id, value: m.id }, m.label)),
      value.model && !models.some((m) => m.id === value.model) &&
        h("option", { key: value.model, value: value.model }, catalog ? `${value.model} (unavailable)` : value.model),
    ];

    const effortOptions = [
      h("option", { key: "", value: "" }, "Muse default"),
      ...EFFORT_LEVELS.map((e) => h("option", { key: e.id, value: e.id }, e.label)),
    ];

    return h(
      "div",
      { style: stack },
      showIdentity && harnessControl,
      showIdentity &&
        group(
          selectRow(
            "model",
            "Model",
            value.model,
            modelOptions,
            loadingCatalog
              ? "Loading models from local Muse…"
              : catalog?.version
                ? `Detected Muse ${catalog.version} on this computer.`
                : "Uses your local `muse login` subscription (or META_API_KEY from agent env).",
          ),
          selectRow(
            "effort",
            "Reasoning effort",
            value.effort,
            effortOptions,
            "Passed to Muse via `-c reasoning_effort` when starting a session.",
          ),
        ),
      showIdentity &&
        catalogError &&
        h(
          "div",
          { role: "alert", className: "buzz-field-error", style: { display: "flex", alignItems: "center", gap: "var(--space-2)" } },
          h("span", null, catalogError),
          actionBtn("Retry", { disabled, onClick: () => setRevision((n) => n + 1) }),
        ),
      showIdentity &&
        h(
          "div",
          { style: { display: "grid", gap: "var(--space-2)" } },
          h("label", { htmlFor: id + "instructions", className: "buzz-preference-row-label" }, "Instructions"),
          h("textarea", {
            id: id + "instructions",
            className: "buzz-textarea",
            rows: 4,
            value: value.instructions,
            disabled,
            placeholder: "Standing guidance for this Muse agent…",
            onChange: (event) => onChange({ ...value, instructions: event.target.value }),
          }),
        ),
      showRuntime &&
        group(
          h(
            "div",
            { className: "buzz-preference-row" },
            h(
              "div",
              { className: "buzz-preference-row-content" },
              h("label", { htmlFor: id + "workspace", className: "buzz-preference-row-label" }, "Workspace"),
              h("p", { className: "buzz-preference-row-description" }, "Folder Muse starts in (use ~/ for your home folder)."),
            ),
            h(
              "div",
              { className: "buzz-preference-row-trailing" },
              h("input", {
                id: id + "workspace",
                type: "text",
                className: "buzz-input",
                value: value.workspace,
                disabled,
                onChange: (event) => onChange({ ...value, workspace: event.target.value }),
              }),
            ),
          ),
          selectRow(
            "scope",
            "Sessions",
            value.scope,
            [
              h("option", { key: "thread", value: "thread" }, "One session per thread"),
              h("option", { key: "channel", value: "channel" }, "One session per channel"),
            ],
            "How conversations map to persistent Muse sessions.",
          ),
          selectRow(
            "approvalMode",
            "Approval mode",
            value.approvalMode,
            APPROVAL_MODES.map((m) => h("option", { key: m.id, value: m.id }, m.label)),
            "Controls Muse's per-session ACP approval mode. Buzz MCP tools are always permitted during active turns.",
          ),
          selectRow(
            "sandboxMode",
            "OS sandbox",
            value.sandboxMode,
            SANDBOX_MODES.map((m) => h("option", { key: m.id, value: m.id }, m.label)),
            "Controls Muse's built-in shell filesystem and network sandbox for this agent.",
          ),
          selectRow(
            "contributorMode",
            "Contributor mode",
            value.contributorMode,
            CONTRIBUTOR_MODES.map((m) => h("option", { key: m.id, value: m.id }, m.label)),
            "Optional per-agent override for Muse's contributor mode (`--contributor-mode`).",
          ),
        ),
      showRuntime &&
        group(
          toggleRow(
            "allowEdits",
            "Accept workspace edits",
            "Automatically approve file edit and write tool prompts when Approval mode asks.",
          ),
          toggleRow(
            "allowShell",
            "Allow shell commands",
            "Automatically approve shell execution tool prompts when Approval mode asks. Runs with your OS user permissions.",
          ),
          toggleRow(
            "disableWrite",
            "Disable file writes (read-only)",
            "Passes `--disable-write` to Muse so non-shell filesystem writes are withheld.",
          ),
          toggleRow(
            "disableShell",
            "Disable shell execution",
            "Passes `--disable-shell` to Muse for chat and read-only research agents.",
          ),
        ),
    );
  }

  function Create({ config: raw, onChange, disabled }) {
    return h(Fields, {
      value: normalizeConfig(raw),
      onChange,
      disabled,
    });
  }

  function Editor({ agent, save, settingsHost, settingsSection, settingsContent }) {
    const [stagedDrafts] = useState(() => (settingsHost?.pendingSave ? new Map() : null));
    const drafts = stagedDrafts ?? runtime.settingsDrafts;
    const getDraft = () => drafts.get(agent.key);
    const draft = useSyncExternalStore(runtime.subscribe, getDraft);

    const setDraft = (next) => {
      if (next) drafts.set(agent.key, next);
      else drafts.delete(agent.key);
      runtime.changed();
    };

    const saved = normalizeConfig(agent.config);
    const value = draft?.value ?? saved;
    const saving = Boolean(draft?.saving);
    const error = draft?.error || "";
    const dirty = Boolean(draft?.original);
    const disabled = saving || Boolean(agent.configProblem || agent.protection);
    const canSave = !disabled && (dirty || Boolean(settingsHost?.pendingSave));

    return h(
      "form",
      {
        "data-buzz-ui": "",
        style: stack,
        onSubmit: async (event) => {
          event.preventDefault();
          const current = getDraft();
          if (disabled || current?.saving || (!current?.original && !settingsHost?.pendingSave)) return;
          const latest = normalizeConfig(current?.value ?? saved);
          const sanitized = { ...latest, workspace: latest.workspace.trim() };
          const problems = validateConfig(sanitized);
          if (problems.length) {
            setDraft({ ...(current ?? { original: saved, base: agent.configBase ?? {} }), value: latest, error: problems[0] });
            return;
          }
          const pending = { ...(current ?? { original: saved, base: agent.configBase ?? {} }), value: sanitized, saving: true, error: "" };
          setDraft(pending);
          try {
            if (settingsHost?.pendingSave) await settingsHost.pendingSave(sanitized);
            else await save(sanitized, { base: current?.base });
            if (getDraft() === pending) setDraft(null);
          } catch (err) {
            if (getDraft() === pending) {
              setDraft({
                ...current,
                saving: false,
                error: err?.message || `Buzz could not save ${PLUGIN_NAME} settings.`,
              });
            }
          }
        },
      },
      h(Fields, {
        agent: settingsHost?.pendingSave ? undefined : agent,
        value,
        section: settingsSection,
        harnessControl: settingsSection !== "runtime" ? settingsHost?.typeControl?.(dirty) : undefined,
        onChange: (next) => {
          const current = getDraft();
          if (current?.saving) return;
          const original = current?.original ?? saved;
          setDraft(
            JSON.stringify(next) === JSON.stringify(original)
              ? null
              : { value: next, original, base: current?.base ?? agent.configBase ?? {} },
          );
        },
        disabled,
        discoveryDisabled: Boolean(agent.configProblem || agent.protection),
      }),
      error && h("p", { role: "alert", className: "buzz-field-error" }, error),
      (canSave || saving || dirty || error) &&
        h(
          "div",
          { style: { display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: "var(--space-2)" } },
          (dirty || error) &&
            actionBtn("Discard changes", {
              "data-variant": "subtle",
              disabled: saving,
              onClick: () => setDraft(null),
            }),
          actionBtn(saving ? "Saving…" : "Save", {
            type: "submit",
            "data-variant": "prominent",
            disabled: !canSave,
          }),
        ),
      settingsSection !== "identity" && settingsContent,
    );
  }

  function Settings(props) {
    const key = JSON.stringify([props.agent.key, Boolean(props.settingsHost?.pendingSave)]);
    return h(Editor, { ...props, key });
  }

  return { Create, Settings };
}

function createActivityView(react, runtime, ui) {
  const { createElement: h, useEffect, useState, useSyncExternalStore } = react;
  const { Transcript: HostTranscript, Subview, useOpenTranscript } = ui ?? {};
  const stack = { display: "grid", gap: "var(--space-3)", minWidth: 0 };

  const formatTitle = (row) => {
    const base = row.label || row.channelId.slice(0, 8);
    return row.root ? `${base} · Thread ${row.root.slice(0, 8)}` : `${base} · Channel`;
  };

  function FallbackTranscript({ transcript }) {
    if (!transcript?.turns?.length) {
      return h("p", { className: "text-body-sm text-subtle" }, "No recorded Muse turns in this conversation yet.");
    }
    return h(
      "div",
      { style: stack },
      transcript.turns.map((turn) =>
        h(
          "section",
          {
            key: turn.turnId,
            style: { ...stack, borderTop: "1px solid var(--border-standard)", paddingTop: "var(--space-3)" },
          },
          h("div", { className: "text-label-sm" }, `${turn.outcome || "running"} · ${turn.sessionId.slice(0, 8)}`),
          turn.items.map((item) =>
            h(
              "div",
              { key: item.id, className: "text-body-sm", style: { whiteSpace: "pre-wrap" } },
              item.type === "tool"
                ? `[${item.status}] ${item.tool}${item.title ? ` — ${item.title}` : ""}`
                : item.type === "notice"
                  ? `${item.title}${item.description ? `: ${item.description}` : ""}`
                  : item.text || "",
            ),
          ),
        ),
      ),
    );
  }

  function NativeTranscriptView({ agent, selected, openConversation }) {
    const rev = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
    const read = async () => runtime.liveTranscript(agent.key, selected.key) ?? { turns: [], clipped: false };
    return h(HostTranscript, {
      agent,
      working: Boolean(selected.working),
      readKey: selected.key,
      readAgain: `${selected.sessionId ?? ""}:${rev}`,
      read,
      openConversation,
      reading: "Reading Muse transcript…",
      failed: "Could not read Muse transcript.",
      missing: h("p", { className: "text-body-sm text-subtle" }, "Waiting for Muse activity…"),
      notes: ({ turns, clipped }) =>
        clipped
          ? h("p", { className: "text-body-sm text-subtle" }, "Showing recent Muse activity.")
          : !turns.length
            ? h("p", { className: "text-body-sm text-subtle" }, "No recorded Muse turns in this session.")
            : undefined,
    });
  }

  if (HostTranscript && Subview && typeof useOpenTranscript === "function") {
    return function NativeActivityTab({ agent, conversation, initialTranscript, openConversation, close }) {
      useSyncExternalStore(runtime.subscribe, runtime.snapshot);
      const rows = runtime.conversations(agent.key);
      const match =
        conversation &&
        (rows.find((r) => r.channelId === conversation.channelId && r.root === conversation.rootId) ??
          rows.find((r) => r.channelId === conversation.channelId && !r.root));
      const view = useOpenTranscript(
        conversation,
        formatTitle,
        initialTranscript && { initial: match, ...initialTranscript },
        close,
      );
      if (view.open) {
        return h(
          Subview,
          { title: formatTitle(view.open), backLabel: "Back to conversations", onBack: view.back },
          h(NativeTranscriptView, { agent, selected: view.open, openConversation }),
        );
      }
      return h(
        "div",
        { style: stack },
        rows.length
          ? h(
              "ul",
              { style: { ...stack, margin: 0, padding: 0, listStyle: "none" } },
              rows.map((row) =>
                h(
                  "li",
                  {
                    key: row.key,
                    style: {
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "var(--space-3)",
                      paddingBlock: "var(--space-2)",
                      borderBlockEnd: "1px solid var(--border-standard)",
                    },
                  },
                  h(
                    "div",
                    null,
                    h("div", { className: "text-label-sm" }, formatTitle(row)),
                    h(
                      "div",
                      { className: "text-body-sm text-subtle" },
                      row.working ? "Working…" : "Idle",
                    ),
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "buzz-button",
                      "data-variant": "subtle",
                      "data-size": "sm",
                      onClick: () => view.show(row),
                    },
                    "View transcript",
                  ),
                ),
              ),
            )
          : h("p", { className: "text-body-sm text-subtle" }, "No Muse conversations recorded on this device yet."),
      );
    };
  }

  return function FallbackActivityTab({ agent }) {
    useSyncExternalStore(runtime.subscribe, runtime.snapshot);
    const rows = runtime.conversations(agent.key);
    const [selectedKey, setSelectedKey] = useState(rows[0]?.key ?? "");
    useEffect(() => {
      if (!selectedKey && rows[0]?.key) setSelectedKey(rows[0].key);
    }, [rows, selectedKey]);
    const selected = rows.find((r) => r.key === selectedKey) ?? rows[0];
    return h(
      "div",
      { style: stack },
      selected
        ? h(FallbackTranscript, { transcript: runtime.liveTranscript(agent.key, selected.key) })
        : h("p", { className: "text-body-sm text-subtle" }, "No Muse conversations recorded on this device yet."),
    );
  };
}

// === src/index.js ===
// Buzz Desktop Plugin API v1 entrypoint for Muse Code (`muse acp`).

export const inject = ["agents", "host", "react", "settingsCards"];

export function apply(ctx) {
  const { agents, host, react } = ctx;
  const kit = agents?.harness;
  if (
    !kit?.conversation ||
    !kit.systemPrompt ||
    !kit.turnPrompt ||
    !kit.standalonePrompt ||
    !kit.tools ||
    !kit.reply ||
    !host?.spawn ||
    !host.serveMcp ||
    !host.resolveDirectory ||
    !host.readFile
  ) {
    throw new MuseError(`${PLUGIN_NAME} requires Buzz Desktop with process, MCP, and file access.`);
  }

  const store = new PluginStore(agents.storage, globalThis.localStorage);
  const activityStore = new ActivityAndUsageStore(store);
  const runtime = new MuseRuntime(host, kit, activityStore);
  const HarnessIcon = createHarnessIcon(react);
  const { Create, Settings } = createSettingsViews(react, runtime);
  const Activity = createActivityView(react, runtime, agents.ui);

  agents.register({
    id: TYPE_ID,
    title: PLUGIN_NAME,
    description: "Run Meta Muse Code locally via native `muse acp` using your Muse subscription.",
    icon: HarnessIcon,
    conversationFolders: true,
    conversationSections: true,
    notes: true,
    defaults: () => ({ config: normalizeConfig() }),
    syncedSettings: {
      schema: SYNCED_SETTINGS_SCHEMA,
      withSynced: withSyncedSettings,
    },
    summary: (agent) => {
      const cfg = normalizeConfig(agent?.config);
      return cfg.model || PLUGIN_NAME;
    },
    models: (agent) => runtime.models(agent),
    readModelSettings: (raw) => {
      const { model, effort } = normalizeConfig(raw);
      return {
        model: model ? { source: "configured", value: model } : { source: "default" },
        effort: effort ? { source: "configured", value: effort } : { source: "default" },
      };
    },
    carry: carryConfig,
    adopt: adoptConfig,
    Create,
    tabs: [
      {
        id: "settings",
        role: "settings",
        title: "Settings",
        splitSettings: true,
        reconcilesConfig: true,
        component: Settings,
      },
      {
        id: "activity",
        role: "activity",
        title: "Activity",
        component: Activity,
      },
    ],
    sessions: {
      list: (agentKey) =>
        runtime.conversations(agentKey).map(({ channelId, root, at, working }) => ({
          channelId,
          ...(root ? { root } : {}),
          at: at || Date.now(),
          ...(working ? { status: "Working" } : {}),
        })),
      subscribe: runtime.subscribe,
    },
    sessionControls: {
      scope: (agent) => normalizeConfig(agent?.config).scope,
      state: (agent, place) => runtime.sessionState(agent, place),
      run: (agent, place, action) => runtime.sessionControl(agent, place, action),
      subscribe: runtime.subscribe,
    },
    usage: (agent, request) => activityStore.readUsageSnapshots(agent, request, agents),
    timeoutMs: SETUP_TIMEOUT_MS,
    resumes: true,
    supportsGuardedWake: true,
    credentialsRenewed: runtime.credentialsRenewed,
    protectionUnavailable: `${PLUGIN_NAME} executes tools inside Muse Code and does not support Buzz protected-agent containment.`,
    readFile: (agent, path, signal) => {
      signal?.throwIfAborted();
      if (agent?.protection) throw new MuseError("Protected agents are not supported by Muse.");
      return host.readFile(path, { cwd: normalizeConfig(agent?.config).workspace.trim() });
    },
    run: (delivery) => runtime.run(delivery),
    runOnce: (turn) => runtime.runOnce(turn),
    retire: (agentKey) => runtime.retire(agentKey),
  });

  ctx.effect(() => {
    const unsubLimit = host.onProcessLimit?.(() => runtime.stopIdle());
    return () => {
      unsubLimit?.();
      return runtime.dispose();
    };
  });
}
