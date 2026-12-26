# Muse Code for Buzz

<p><img src="icon.png" alt="Muse Code for Buzz icon" width="96" height="96" /></p>

Run local [Meta Muse Code](https://dev.meta.ai) agents in [Buzz](https://buzz.xyz) Desktop over native ACP (`muse acp`, CLI v1.5.5+) using your Muse subscription—with **no third-party ACP adapter** and **no API key required**.

> Independent community plugin (`community.muse-code`). Not affiliated with, sponsored by, or endorsed by Meta or Block.

## Features

- **Native `muse acp` (zero extra adapters):** Talks directly to Muse Code 1.5.5+ over ACP v1 (`--trust-workspace` + `--disable-request-user-input`) so Buzz’s loopback HTTP MCP server connects reliably out of the box.
- **Uses your Muse login:** Runs the genuine `muse` binary signed in via `muse login` (or honors `META_API_KEY` from Buzz agent environment variables if you prefer API-key billing).
- **Dynamic models + Reasoning effort picker:** Discovers your installed Muse models (`muse-wonder-1.0`, `muse-spark-1.3`, `muse-ember-1.1`, etc.) and adds a **Reasoning effort** selector (`none` → `ultra`) passed via `-c reasoning_effort`.
- **Full Buzz MCP tools:** Reads threads, searches messages, edits canvases, manages Buzz `core` memory, and replies under the agent’s own Nostr identity.
- **Inline images & text attachments:** Forwards Buzz chat images (`image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/bmp`) and small UTF-8 text attachments inline into Muse sessions alongside saved disk paths.
- **Session controls & Attention:** Supports **Stop** (`session/cancel`), **Compact** (`/compact`), **New session**, conversation resume across restarts, Buzz **Attention** timers/watches, native **Activity** transcripts, and **Usage** tracking from Muse’s token/cost updates.
- **Per-agent safety & sandbox controls:** Configure Muse’s ACP approval mode (`Ask on request`, `Allow all`, `Ask before unmatched`, `Deny unmatched`), OS sandbox network mode (`proxy-only`, `restricted`, `enabled`, or disabled), contributor mode override, and per-agent toggles for workspace edits, shell commands, read-only mode (`--disable-write`), and no-shell mode (`--disable-shell`).

## Requirements

- **Buzz Desktop** `1.0.21+` (`1.0.22+` recommended for full `agent-env` forwarding).
- **Muse Code CLI** `1.5.5+` on Buzz Desktop’s `PATH`, signed in once with `muse login`:
  ```sh
  curl -fsSL https://dev.meta.ai/install.sh | bash
  muse --version   # confirm 1.5.5+
  muse login
  ```

## Installation

### From a local checkout (right now)

1. Open **Buzz Desktop** → **Settings → Plugins → Manage plugins → Add → Browse**.
2. Select this repository root folder (contains `manifest.json` and built `plugin.js`).
3. Review the declared `muse` process, file, and MCP access, then install and enable **Muse Code**.

### From GitHub (once published)

1. Open **Settings → Plugins → Manage plugins → Add → Git repository**.
2. Enter your public GitHub repository URL (`https://github.com/<owner>/buzz-muse-plugin`), branch `main`, Folder blank.
3. Click **Find**, review the requested access, and install + enable **Muse Code**.

## Publishing to the Buzz Community Marketplace

1. Push this repository to a public GitHub repo and update the two placeholder `OWNER` links in [`buzz-listing.yaml`](./buzz-listing.yaml).
2. Run the local check suite:
   ```sh
   npm run check
   npm run test:live
   ```
3. Run the official [`block/buzz-plugins`](https://github.com/block/buzz-plugins) checker against your checkout:
   ```sh
   pnpm run check-plugin /path/to/buzz-muse-plugin
   ```
4. Submit a PR adding one line to `block/buzz-plugins/sources.txt` (or use their **List a plugin** issue template):
   ```text
   https://github.com/<owner>/buzz-muse-plugin main
   ```

## Security & permissions

- Buzz plugins run unsandboxed inside Buzz Desktop; this plugin declares only the minimum host surface (`processes: [muse acp]`, `files: true`, `mcp: true`) with zero network origins and zero arbitrary shell commands.
- Muse Code executes tools inside its own process on your computer, so Buzz’s **Protected agent** mode is not supported.
- **Accept workspace edits** and **Allow shell commands** default to **off**, and Muse’s OS sandbox defaults to **Proxy only**.

## Development

Zero external runtime or build dependencies (Node.js 22+ only):

```sh
npm run build      # bundles src/*.js -> plugin.js
npm test           # runs unit tests
npm run test:live  # runs live E2E tests against local `muse acp --provider echo`
npm run check      # build + unit tests + Buzz static audit check
```

## License

MIT — see [LICENSE](./LICENSE).
