// Core Muse Code runtime for Buzz Desktop.
// Manages warm `muse acp` sessions, Buzz loopback HTTP MCP servers, inline
// attachments, live Activity transcripts, Usage tracking, Attention wakes,
// and Buzz session controls (Stop, Compact, New session).

import { MuseAcpClient, SETUP_TIMEOUT_MS } from "./acp.js";
import { ConversationTranscript, parseConversationKey } from "./activity.js";
import { buildAttachmentBlocks } from "./attachments.js";
import {
  CapacityError,
  ModelUnavailableError,
  MuseError,
  PLUGIN_NAME,
  SignedOutError,
  buildLaunchArgs,
  decidePermission,
  isRecord,
  normalizeConfig,
  parseSelectOption,
  processFingerprint,
  validateConfig,
} from "./config.js";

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

export class MuseRuntime {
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
