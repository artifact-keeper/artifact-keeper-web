import type { RepositoryFormat } from "@/types";
import type { FormatHandler } from "@/lib/api/format-handlers";

// ---------------------------------------------------------------------------
// Scan-on-proxy format coverage (backend artifact-keeper#1274)
//
// FALLBACK ONLY: backends from 1.11.0 report coverage per handler in
// `GET /api/v1/formats` (`scan_on_proxy`), which `supportsScanOnProxy` prefers
// (#1259). This list is what backend 1.10.0 enforced.
//
// Shared logic, so it lives in `src/lib` next to the sibling per-format
// capability predicates (`supportsPackageAnalysis`, `supportsVersioning`)
// rather than in the repositories route's `_lib/constants.ts`: both the
// repository settings forms and `@/lib/proxy-scan` gate on it, and `src/lib`
// must not import from `src/app`.
//
// `scan_configs.scan_on_proxy` is accepted for a repository of any format, but
// backend 1.10.0 only *enforces* the inline scan-and-block gate in four request
// handlers. A proxying repository of any other format serves upstream content
// unscanned while the toggle reads as on, so the UI must not offer it there.
//
// Derived from the backend 1.10.0 tree, not from the issue text:
//   * `backend/src/api/routes.rs` - which URL prefix nests which handler.
//   * `git grep -E 'serve_scanned_|is_proxy_scan_enabled' -- backend/src/api/handlers`
//     - only `npm.rs`, `pypi.rs`, `oci_v2.rs` and `vscode.rs` consult the flag.
//   * `RepositoryFormat::handler_key` + `formats::get_handler_for_format` in
//     `backend/src/models/repository.rs` / `backend/src/formats/mod.rs` - which
//     alias formats collapse onto which handler.
// ---------------------------------------------------------------------------

export const SCAN_ON_PROXY_GATED_FORMATS: ReadonlySet<RepositoryFormat> = new Set([
  // npm family, served at `/npm` by `api/handlers/npm.rs` (`serve_scanned_npm_tarball`).
  "npm",
  "yarn",
  "pnpm",
  "bower",
  // PyPI family, served at `/pypi` by `api/handlers/pypi.rs` (`serve_scanned_pypi_file`).
  // `conda` and `conda_native` are deliberately absent: both are served by the
  // `/conda` channel router (`api/handlers/conda.rs`), which never reads the
  // `scan_on_proxy` flag. Conda has not been a PyPI alias since backend
  // artifact-keeper#4118 gave it its own `conda` handler key (served by the
  // conda-native handler); it was never gated either way, because gating lives
  // in the request router, not in the FormatHandler.
  "pypi",
  "poetry",
  "jupyter",
  // OCI family, served at `/v2` by `api/handlers/oci_v2.rs` (manifest + blob re-block).
  "docker",
  "podman",
  "buildx",
  "oras",
  "wasm_oci",
  "helm_oci",
  // VS Code gallery, served at `/vscode` by `api/handlers/vscode.rs`
  // (`serve_scanned_gallery_package`, new in backend 1.10.0).
  "vscode",
]);

/**
 * Alias formats and the backend handler key that serves them, mirroring
 * `RepositoryFormat::handler_key` (`backend/src/models/repository.rs`).
 * `GET /api/v1/formats` lists one entry per handler key, so a `gradle`
 * repository is answered by the `maven` entry and `docker` by `oci`.
 * Unlisted formats are their own handler key.
 */
const FORMAT_HANDLER_KEY_ALIASES: Readonly<Record<string, string>> = {
  github: "generic",
  mise: "generic",
  aqua: "generic",
  gradle: "maven",
  yarn: "npm",
  bower: "npm",
  pnpm: "npm",
  poetry: "pypi",
  jupyter: "pypi",
  chocolatey: "nuget",
  powershell: "nuget",
  docker: "oci",
  podman: "oci",
  buildx: "oci",
  oras: "oci",
  wasm_oci: "oci",
  helm_oci: "oci",
  opentofu: "terraform",
  lxc: "incus",
};

/** The `GET /api/v1/formats` `format_key` that serves repository `format`. */
export function formatHandlerKey(format: string): string {
  return FORMAT_HANDLER_KEY_ALIASES[format] ?? format;
}

type ScanOnProxyHandler = Pick<FormatHandler, "format_key" | "scan_on_proxy">;

/**
 * Whether the backend actually enforces `scan_on_proxy` for this format.
 *
 * `false` means the flag is stored and echoed back but proxied content is
 * served without a scan verdict, so the toggle must not be presented as an
 * enableable control and no proxy-scan verdict view can have anything to show.
 *
 * The backend's own answer wins: from 1.11.0 `GET /api/v1/formats` reports
 * `scan_on_proxy` per handler (`enforced` / `accepted` / `unsupported`), and
 * the enforced set has grown well past the static list above (Maven, NuGet,
 * Cargo, Go, … — #1259). `SCAN_ON_PROXY_GATED_FORMATS` is only the fallback
 * for when `handlers` is not loaded yet, failed, or comes from an older
 * backend that does not report the field.
 *
 * Accepts a loose `string` (and a not-yet-loaded `null`/`undefined`) because
 * callers reach it from raw API shapes as well as typed `Repository` values;
 * an unknown format degrades to `false` rather than throwing.
 */
export function supportsScanOnProxy(
  format: string | null | undefined,
  handlers?: readonly ScanOnProxyHandler[] | null,
): boolean {
  if (!format) return false;
  const key = formatHandlerKey(format);
  const reported = handlers?.find((h) => h.format_key === key)?.scan_on_proxy;
  if (reported !== undefined) return reported === "enforced";
  return SCAN_ON_PROXY_GATED_FORMATS.has(format as RepositoryFormat);
}
