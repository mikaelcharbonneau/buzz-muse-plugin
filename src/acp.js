// Line-delimited JSON-RPC 2.0 ACP v1 client for Meta Muse Code (`muse acp`).

import {
  CapacityError,
  CleanupError,
  ModelUnavailableError,
  MuseError,
  SignedOutError,
  decidePermission,
  isRecord,
} from "./config.js";

export const SETUP_TIMEOUT_MS = 45_000;
export const TURN_TIMEOUT_MS = 30 * 60_000;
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

export class MuseAcpClient {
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
