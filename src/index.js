// Buzz Desktop Plugin API v1 entrypoint for Muse Code (`muse acp`).

import { ActivityAndUsageStore, PluginStore } from "./activity.js";
import {
  MuseError,
  PLUGIN_NAME,
  SYNCED_SETTINGS_SCHEMA,
  TYPE_ID,
  adoptConfig,
  carryConfig,
  normalizeConfig,
  withSyncedSettings,
} from "./config.js";
import { MuseRuntime } from "./runtime.js";
import { createActivityView, createHarnessIcon, createSettingsViews } from "./ui.js";
import { SETUP_TIMEOUT_MS } from "./acp.js";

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
      if (agent?.protection) throw new MuseError("Protected agents are not supported by Muse Code.");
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
