// Native Buzz React UI for Muse Code: HarnessIcon, Create & Settings tabs,
// and native Activity transcript viewer. Uses classic `React.createElement`
// from `ctx.react` with zero runtime imports.

import {
  APPROVAL_MODES,
  CONTRIBUTOR_MODES,
  EFFORT_LEVELS,
  PLUGIN_NAME,
  SANDBOX_MODES,
  normalizeConfig,
  validateConfig,
} from "./config.js";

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
export function createHarnessIcon(react) {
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

export function createSettingsViews(react, runtime) {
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

export function createActivityView(react, runtime, ui) {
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
