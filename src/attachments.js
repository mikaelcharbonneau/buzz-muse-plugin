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

export function fileUri(path) {
  return "file://" + String(path).split("/").map(encodeURIComponent).join("/");
}

export function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 0x6000) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
  }
  return chunks.join("");
}

export function sniffImageBytes(bytes) {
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

export function sniffImageBase64(data) {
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

export function decodeUtf8Text(bytes) {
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
export function parseImetaAttachments(tags, promptCapabilities = {}) {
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
export async function buildAttachmentBlocks(delivery, capabilities, cwd, readFile, signal) {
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
