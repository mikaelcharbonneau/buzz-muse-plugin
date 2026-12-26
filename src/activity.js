// Native Buzz Activity transcript recording + Usage observation storage
// for Muse Code agents.

import { STORAGE_PREFIX, isRecord } from "./config.js";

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

export function parseConversationKey(key) {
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
export class ConversationTranscript {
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
export class PluginStore {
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
export class ActivityAndUsageStore {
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
