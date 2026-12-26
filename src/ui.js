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

/**
 * Clean inline SVG icon for Muse Code in Buzz's Harness menu & agent cards.
 */
export function createHarnessIcon(react) {
  const h = react.createElement;
  return function MuseHarnessIcon({ size = "1em", "aria-hidden": hidden = true, ...props }) {
    const dim = typeof size === "number" ? `${size / 16}rem` : size;
    return h(
      "svg",
      {
        width: dim,
        height: dim,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: "2",
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": hidden,
        focusable: "false",
        ...props,
      },
      h("path", { d: "M4 19V6.5a1.5 1.5 0 0 1 2.5-1.1L12 10.5l5.5-5.1A1.5 1.5 0 0 1 20 6.5V19" }),
      h("circle", { cx: "12", cy: "17.5", r: "2", fill: "currentColor", stroke: "none" }),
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
            if (active) setCatalogState({ workspace, revision, error: error?.message || "Could not probe Muse Code." });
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
              ? "Loading models from local Muse Code…"
              : catalog?.version
                ? `Detected Muse Code ${catalog.version} on this computer.`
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
            placeholder: "Standing guidance for this Muse Code agent…",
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
              h("p", { className: "buzz-preference-row-description" }, "Folder Muse Code starts in (use ~/ for your home folder)."),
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
      return h("p", { className: "text-body-sm text-subtle" }, "No recorded Muse Code turns in this conversation yet.");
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
      reading: "Reading Muse Code transcript…",
      failed: "Could not read Muse Code transcript.",
      missing: h("p", { className: "text-body-sm text-subtle" }, "Waiting for Muse Code activity…"),
      notes: ({ turns, clipped }) =>
        clipped
          ? h("p", { className: "text-body-sm text-subtle" }, "Showing recent Muse Code activity.")
          : !turns.length
            ? h("p", { className: "text-body-sm text-subtle" }, "No recorded Muse Code turns in this session.")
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
          : h("p", { className: "text-body-sm text-subtle" }, "No Muse Code conversations recorded on this device yet."),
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
        : h("p", { className: "text-body-sm text-subtle" }, "No Muse Code conversations recorded on this device yet."),
    );
  };
}
