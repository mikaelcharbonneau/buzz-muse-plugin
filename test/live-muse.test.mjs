// Live end-to-end integration test against the real local `muse acp` binary
// using Muse's deterministic built-in `--provider echo` backend (zero API cost).

import test from "node:test";
import assert from "node:assert/strict";
import { spawn as nodeSpawn, execFileSync } from "node:child_process";
import http from "node:http";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

import { ActivityAndUsageStore, PluginStore } from "../src/activity.js";
import { MuseRuntime } from "../src/runtime.js";

function findMuse() {
  const candidates = [
    path.join(os.homedir(), ".local/bin/muse"),
    "/opt/homebrew/bin/muse",
    "/usr/local/bin/muse",
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  try {
    return execFileSync("which", ["muse"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

const MUSE_BIN = findMuse();
const PNG_1X1_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function createMockHost(museBin, mcpLog) {
  return {
    resolveDirectory: async (dir) => {
      const resolved = dir.startsWith("~/") ? path.join(os.homedir(), dir.slice(2)) : dir;
      if (!fs.existsSync(resolved)) throw new Error(`Missing directory: ${resolved}`);
      return resolved;
    },
    readFile: async (filePath) => new Uint8Array(fs.readFileSync(filePath)),
    spawn: async (programId, opts) => {
      assert.equal(programId, "muse");
      const child = nodeSpawn(museBin, ["acp", ...(opts.args ?? [])], {
        cwd: opts.cwd,
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => opts.onStdout?.(chunk));
      child.stderr.on("data", (chunk) => opts.onStderr?.(chunk));
      const exited = new Promise((resolve) => {
        child.once("exit", (code) => resolve(code));
      });
      return {
        write: (data) =>
          new Promise((resolve, reject) => {
            child.stdin.write(data, (err) => (err ? reject(err) : resolve()));
          }),
        kill: async () => {
          if (!child.killed) child.kill("SIGTERM");
        },
        exited,
      };
    },
    serveMcp: async (handler) => {
      let closedResolve;
      const closed = new Promise((r) => {
        closedResolve = r;
      });
      const server = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", async () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          if (req.method === "GET") {
            res.writeHead(405).end();
            return;
          }
          let msg;
          try {
            msg = JSON.parse(raw);
          } catch {
            res.writeHead(400).end();
            return;
          }
          mcpLog.push({ method: msg.method, id: msg.id });
          if (msg.id === undefined || msg.id === null) {
            res.writeHead(202).end();
            return;
          }
          const reply = await handler(msg);
          const payload = JSON.stringify(reply);
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "buzz-test-session",
            "Content-Length": Buffer.byteLength(payload),
          });
          res.end(payload);
        });
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address();
      return {
        url: `http://127.0.0.1:${port}/mcp`,
        headers: [{ name: "Authorization", value: "Bearer test-token" }],
        closed,
        close: async () => {
          await new Promise((resolve) => server.close(() => resolve()));
          closedResolve();
        },
      };
    },
  };
}

test(
  "live Muse 1.5.5 ACP E2E: catalog, inline image turn, Buzz HTTP MCP handshake, /compact, resume, Activity & Usage",
  { skip: !MUSE_BIN && "muse binary not found", timeout: 60_000 },
  async () => {
    const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), "buzz-muse-e2e-"));
    const imgPath = path.join(tmpWorkspace, "pixel.png");
    fs.writeFileSync(imgPath, Buffer.from(PNG_1X1_B64, "base64"));

    const mcpLog = [];
    const replies = [];
    const steps = [];
    const host = createMockHost(MUSE_BIN, mcpLog);
    const store = new PluginStore();
    const activityStore = new ActivityAndUsageStore(store);

    const kit = {
      conversation: async () => ({
        key: "chan-live/thread-1",
        channel: "chan-live",
        root: "thread-1",
        topLevel: false,
        where: "#general",
      }),
      systemPrompt: async () => "You are a helpful Muse Code Buzz agent.",
      turnPrompt: async (_delivery, _conv, { cursor } = {}) => ({
        text: cursor ? "Follow-up turn" : "Hello Muse with image!",
        cursor: cursor ? "cursor-2" : "cursor-1",
        restore: () => {},
      }),
      standalonePrompt: (_agent, text) => text,
      tools: () => async (msg) => {
        if (msg.method === "initialize") {
          return {
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "buzz", version: "1" },
            },
          };
        }
        if (msg.method === "tools/list") {
          return {
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                { name: "send", description: "Send a Buzz message", inputSchema: { type: "object" } },
              ],
            },
          };
        }
        return { jsonrpc: "2.0", id: msg.id, result: {} };
      },
      reply: async (_agent, _conv, text) => {
        replies.push(text);
      },
    };

    const runtime = new MuseRuntime(host, kit, activityStore, { providerOverride: "echo" });
    const agent = {
      key: "agent-muse-1",
      pubkey: "a".repeat(64),
      owner: "b".repeat(64),
      name: "Muse",
      media: async () => ({
        path: imgPath,
        size: fs.statSync(imgPath).size,
        type: "image/png",
        data: PNG_1X1_B64,
      }),
    };

    try {
      // 1. Live catalog discovery
      const catalog = await runtime.catalog(tmpWorkspace, agent);
      assert.ok(catalog.version, "Expected Muse version from initialize");
      assert.equal(catalog.capabilities.mcpCapabilities?.http, true);
      assert.equal(catalog.capabilities.promptCapabilities?.image, true);

      // 2. Live turn with inline image + Buzz HTTP MCP verification
      const cfg = {
        workspace: tmpWorkspace,
        scope: "thread",
        effort: "medium",
        approvalMode: "allowAll",
        sandboxMode: "proxy-only",
      };
      const turn1 = await runtime.run({
        agent,
        config: cfg,
        signal: new AbortController().signal,
        trigger: {
          type: "mention",
          event: {
            id: "event-001",
            tags: [["imeta", "url https://media.example/pixel.png", "m image/png", "filename pixel.png", "size 68"]],
          },
        },
        step: (s) => steps.push(s),
      });
      assert.equal(turn1.ok, true);
      assert.ok(turn1.sessionId, "Expected real Muse sessionId");
      assert.ok(replies.length === 1, "Expected fallback reply posted via kit.reply");
      assert.match(replies[0], /\[Image #1\]/, "Muse echo provider should confirm inline image block arrived");

      // Verify Muse actually initialized and listed tools from Buzz's loopback HTTP MCP server!
      const mcpMethods = mcpLog.map((m) => m.method);
      assert.ok(mcpMethods.includes("initialize"), `Expected MCP initialize hit, got: ${JSON.stringify(mcpMethods)}`);
      assert.ok(mcpMethods.includes("tools/list"), `Expected MCP tools/list hit, got: ${JSON.stringify(mcpMethods)}`);

      // 3. Verify Activity transcript & Usage snapshot recorded
      const tx = runtime.liveTranscript(agent.key, "chan-live/thread-1");
      assert.ok(tx && tx.turns.length === 1);
      assert.equal(tx.turns[0].outcome, "ended");
      const usage = await activityStore.readUsageSnapshots(agent, { since: 0 });
      assert.ok(usage.length >= 1, "Expected recorded Muse usage snapshot");

      // 4. Live sessionControls -> compact (`/compact`)
      await runtime.sessionControl(
        { ...agent, config: cfg },
        { channelId: "chan-live", root: "thread-1" },
        "compact",
      );
      const txAfterCompact = runtime.liveTranscript(agent.key, "chan-live/thread-1");
      assert.equal(txAfterCompact.turns.length, 2, "Expected compact turn appended to Activity transcript");

      // 5. Evict warm worker and verify session/resume on follow-up turn!
      await runtime.stopIdle();
      const turn2 = await runtime.run({
        agent,
        config: cfg,
        signal: new AbortController().signal,
        trigger: { type: "mention", event: { id: "event-002", tags: [] } },
      });
      assert.equal(turn2.ok, true);
      assert.equal(turn2.sessionId, turn1.sessionId, "Follow-up turn should resume the same Muse session ID");
    } finally {
      await runtime.dispose();
      fs.rmSync(tmpWorkspace, { recursive: true, force: true });
    }
  },
);
