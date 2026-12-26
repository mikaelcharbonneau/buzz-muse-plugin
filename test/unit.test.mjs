import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_CONFIG,
  adoptConfig,
  buildLaunchArgs,
  carryConfig,
  decidePermission,
  normalizeConfig,
  parseSelectOption,
  processFingerprint,
  validateConfig,
  withSyncedSettings,
} from "../src/config.js";
import {
  buildAttachmentBlocks,
  bytesToBase64,
  decodeUtf8Text,
  parseImetaAttachments,
  sniffImageBase64,
  sniffImageBytes,
} from "../src/attachments.js";
import { ActivityAndUsageStore, ConversationTranscript, PluginStore } from "../src/activity.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("normalizeConfig fills defaults and sanitizes invalid values", () => {
  const cfg = normalizeConfig({
    model: " muse-spark-1.3 ",
    effort: "XHIGH",
    scope: "channel",
    workspace: "~/projects",
    approvalMode: "invalid-mode",
    sandboxMode: "unknown",
    contributorMode: "OFF",
    allowEdits: true,
    allowShell: "yes",
  });
  assert.equal(cfg.model, "muse-spark-1.3");
  assert.equal(cfg.effort, "xhigh");
  assert.equal(cfg.scope, "channel");
  assert.equal(cfg.workspace, "~/projects");
  assert.equal(cfg.approvalMode, DEFAULT_CONFIG.approvalMode);
  assert.equal(cfg.sandboxMode, DEFAULT_CONFIG.sandboxMode);
  assert.equal(cfg.contributorMode, "off");
  assert.equal(cfg.allowEdits, true);
  assert.equal(cfg.allowShell, false);
});

test("validateConfig rejects empty, relative, and NUL-containing paths", () => {
  assert.equal(validateConfig(normalizeConfig({ workspace: "~/.buzz" })).length, 0);
  assert.equal(validateConfig(normalizeConfig({ workspace: "/Users/test/repo" })).length, 0);
  assert.ok(validateConfig(normalizeConfig({ workspace: "" })).length > 0);
  assert.ok(validateConfig(normalizeConfig({ workspace: "relative/dir" })).length > 0);
  assert.ok(validateConfig(normalizeConfig({ workspace: "/tmp/a\0b" })).length > 0);
});

test("withSyncedSettings preserves local safety toggles while applying synced fields", () => {
  const local = normalizeConfig({
    model: "muse-wonder-1.0",
    effort: "low",
    scope: "thread",
    workspace: "/custom/dir",
    allowShell: true,
    sandboxMode: "restricted",
  });
  const merged = withSyncedSettings(local, { model: "muse-spark-1.3", effort: "max", scope: "channel" });
  assert.equal(merged.model, "muse-spark-1.3");
  assert.equal(merged.effort, "max");
  assert.equal(merged.scope, "channel");
  assert.equal(merged.workspace, "/custom/dir");
  assert.equal(merged.allowShell, true);
  assert.equal(merged.sandboxMode, "restricted");
});

test("carryConfig and adoptConfig transfer workspace and instructions safely", () => {
  const carried = carryConfig({ workspace: " ~/work ", instructions: "Be brief", allowShell: true });
  assert.deepEqual(carried, { workspace: "~/work", instructions: "Be brief" });
  const adopted = adoptConfig(carried, DEFAULT_CONFIG);
  assert.equal(adopted.workspace, "~/work");
  assert.equal(adopted.instructions, "Be brief");
  assert.equal(adopted.allowShell, false);
});

test("buildLaunchArgs always passes --trust-workspace and --disable-request-user-input", () => {
  const args = buildLaunchArgs({
    effort: "high",
    sandboxMode: "proxy-only",
    contributorMode: "off",
    disableWrite: true,
    disableShell: true,
  });
  assert.deepEqual(args, [
    "--trust-workspace",
    "--disable-request-user-input",
    "-c",
    'reasoning_effort="high"',
    "--contributor-mode",
    "off",
    "--sandbox-network",
    "proxy-only",
    "--disable-write",
    "--disable-shell",
  ]);

  const disabledSandbox = buildLaunchArgs({ sandboxMode: "disabled" });
  assert.ok(disabledSandbox.includes("--disable-sandbox"));
  assert.ok(!disabledSandbox.includes("--sandbox-network"));
});

test("processFingerprint changes when process-lifetime flags change", () => {
  const a = processFingerprint({ workspace: "~/.buzz", effort: "high", sandboxMode: "proxy-only" });
  const b = processFingerprint({ workspace: "~/.buzz", effort: "low", sandboxMode: "proxy-only" });
  const c = processFingerprint({ workspace: "~/.buzz", effort: "high", sandboxMode: "proxy-only", model: "muse-spark-1.3" });
  assert.notEqual(a, b);
  assert.equal(a, c); // model changes dynamically without restarting the host process
});

test("decidePermission enforces Buzz MCP allow, safety switches, and fail-closed default", () => {
  const opts = [
    { optionId: "once", kind: "allow_once" },
    { optionId: "reject", kind: "reject_once" },
  ];

  // Buzz MCP tool is always approved during active turn
  assert.deepEqual(
    decidePermission({ toolCall: { name: "buzz__send", title: "buzz: send" }, options: opts }, { approvalMode: "onRequest", allowEdits: false, allowShell: false }),
    { outcome: "selected", optionId: "once" },
  );

  // Shell denied by default in onRequest
  assert.deepEqual(
    decidePermission({ toolCall: { name: "bash", kind: "execute" }, options: opts }, { approvalMode: "onRequest", allowEdits: false, allowShell: false }),
    { outcome: "cancelled" },
  );

  // Shell approved when allowShell enabled
  assert.deepEqual(
    decidePermission({ toolCall: { name: "bash", kind: "execute" }, options: opts }, { approvalMode: "onRequest", allowEdits: false, allowShell: true }),
    { outcome: "selected", optionId: "once" },
  );

  // Edit approved when allowEdits enabled
  assert.deepEqual(
    decidePermission({ toolCall: { name: "write_file", kind: "edit" }, options: opts }, { approvalMode: "onRequest", allowEdits: true, allowShell: false }),
    { outcome: "selected", optionId: "once" },
  );

  // Read-only probe always cancels
  assert.deepEqual(
    decidePermission({ toolCall: { name: "buzz__send" }, options: opts }, { readOnly: true }),
    { outcome: "cancelled" },
  );
});

test("parseSelectOption extracts choices from flat and grouped ACP configOptions", () => {
  const opt = parseSelectOption(
    [
      {
        id: "model",
        category: "model",
        type: "select",
        currentValue: "muse-wonder-1.0",
        options: [
          { value: "muse-wonder-1.0", name: "Muse Wonder" },
          { options: [{ value: "muse-spark-1.3", name: "Muse Spark" }] },
        ],
      },
    ],
    "model",
  );
  assert.equal(opt.current, "muse-wonder-1.0");
  assert.deepEqual(opt.choices, [
    { id: "muse-wonder-1.0", label: "Muse Wonder" },
    { id: "muse-spark-1.3", label: "Muse Spark" },
  ]);
});

test("attachment parsing, image sniffing, and ACP block building work end-to-end", async () => {
  const pngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const pngBytes = Buffer.from(pngB64, "base64");
  assert.equal(sniffImageBytes(new Uint8Array(pngBytes)), "image/png");
  assert.equal(sniffImageBase64(pngB64), "image/png");
  assert.equal(decodeUtf8Text(new TextEncoder().encode("hello\nworld")), "hello\nworld");
  assert.equal(decodeUtf8Text(new Uint8Array([0, 1, 2, 3])), undefined);

  const tags = [
    ["imeta", "url https://media.example/shot.png", "m image/png", "filename shot.png", "size 68"],
    ["imeta", "url https://media.example/notes.md", "m text/markdown", "filename notes.md", "size 12"],
  ];
  const parsed = parseImetaAttachments(tags, { image: true, embeddedContext: true });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].kind, "image");
  assert.equal(parsed[1].kind, "text");

  const delivery = {
    trigger: { type: "mention", event: { tags } },
    agent: {
      media: async (url) =>
        url.endsWith(".png")
          ? { path: "/tmp/shot.png", size: pngBytes.length, type: "image/png", data: pngB64 }
          : { path: "/tmp/notes.md", size: 12, type: "text/markdown" },
    },
  };
  const { blocks, notes } = await buildAttachmentBlocks(
    delivery,
    { promptCapabilities: { image: true, embeddedContext: true } },
    "/tmp",
    async () => new TextEncoder().encode("# Hello note"),
    new AbortController().signal,
  );
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, "image");
  assert.equal(blocks[0].mimeType, "image/png");
  assert.equal(blocks[1].type, "resource");
  assert.equal(blocks[1].resource.text, "# Hello note");
  assert.equal(notes.length, 2);
  assert.ok(bytesToBase64(new Uint8Array(pngBytes)).startsWith("iVBORw0KGgo"));
});

test("ConversationTranscript and ActivityAndUsageStore track turns and usage snapshots", async () => {
  const store = new PluginStore();
  const activity = new ActivityAndUsageStore(store);

  const tx = new ConversationTranscript("chan-1/root-9", "sess-1");
  tx.startTurn({ promptText: "Check status", eventIds: ["ev-1"], model: "muse-wonder-1.0" });
  tx.applyUpdate({ sessionUpdate: "agent_thought_chunk", content: { text: "Thinking..." } });
  tx.applyUpdate({ sessionUpdate: "tool_call", toolCallId: "tc-1", name: "buzz__channels_list", status: "in_progress" });
  tx.applyUpdate({ sessionUpdate: "tool_call_update", toolCallId: "tc-1", status: "completed", content: [{ type: "text", text: "ok" }] });
  tx.applyUpdate({ sessionUpdate: "agent_message_chunk", content: { text: "All " } });
  tx.applyUpdate({ sessionUpdate: "agent_message_chunk", content: { text: "good." } });
  tx.finish("ended");

  const snap = tx.snapshot();
  assert.equal(snap.turns.length, 1);
  assert.equal(snap.turns[0].outcome, "ended");
  assert.equal(snap.turns[0].items.length, 4); // prompt, thought, tool, merged message
  assert.equal(snap.turns[0].items[3].text, "All good.");

  await activity.saveBinding("agent-1", { key: "chan-1/root-9", channelId: "chan-1", root: "root-9", label: "#dev", sessionId: "sess-1", at: 1000 });
  await activity.saveTranscript("agent-1", "chan-1/root-9", snap);
  assert.equal(activity.listConversations("agent-1").length, 1);
  assert.equal(activity.readTranscript("agent-1", "chan-1/root-9").turns.length, 1);

  await activity.recordUsage("agent-1", {
    sessionId: "sess-1",
    model: "muse-wonder-1.0",
    usedTokens: 1200,
    windowTokens: 1000000,
    costUsd: 0.042,
    place: { channelId: "chan-1", root: "root-9", label: "#dev" },
    at: Date.now(),
  });
  const usage = await activity.readUsageSnapshots({ key: "agent-1" }, { since: 0 });
  assert.equal(usage.length, 1);
  assert.equal(usage[0].observations[0].tokens.total, 1200);
  assert.equal(usage[0].observations[0].costUsd, 0.042);
  assert.match(usage[0].revision, /^[0-9a-f]{64}$/);
});

test("built plugin.js exports valid Buzz Plugin API v1 module and registers cleanly", async () => {
  const pluginPath = path.join(root, "plugin.js");
  assert.ok(fs.existsSync(pluginPath), "plugin.js must be built before running unit tests");
  const mod = await import(`file://${pluginPath}`);
  assert.deepEqual(mod.inject, ["agents", "host", "react", "settingsCards"]);

  let registered = null;
  let cleanup = null;
  const ctx = {
    react: {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useEffect: () => {},
      useId: () => ":r0:",
      useState: (v) => [v, () => {}],
      useSyncExternalStore: () => 0,
    },
    host: {
      spawn: async () => {},
      serveMcp: async () => {},
      resolveDirectory: async (p) => p,
      readFile: async () => new Uint8Array(),
      onProcessLimit: () => () => {},
    },
    agents: {
      harness: {
        conversation: async () => undefined,
        systemPrompt: async () => "",
        turnPrompt: async () => ({ text: "", cursor: "", restore: () => {} }),
        standalonePrompt: () => "",
        tools: () => async () => ({}),
        reply: async () => {},
      },
      register: (def) => {
        registered = def;
      },
      ui: {},
    },
    effect: (fn) => {
      cleanup = fn();
    },
  };

  mod.apply(ctx);
  assert.ok(registered);
  assert.equal(registered.id, "muse");
  assert.equal(registered.title, "Muse");
  const iconEl = registered.icon({ size: 20 });
  assert.equal(iconEl.type, "svg");
  assert.equal(iconEl.props.viewBox, "0 0 24 24");
  assert.equal(iconEl.children[0].type, "defs");
  assert.equal(iconEl.children[1].type, "path");
  assert.match(iconEl.children[1].props.fill, /^url\(#muse-logo-/);
  assert.equal(registered.resumes, true);
  assert.equal(registered.supportsGuardedWake, true);
  assert.equal(typeof registered.sessionControls.run, "function");
  assert.equal(typeof registered.usage, "function");
  if (typeof cleanup === "function") await cleanup();
});
