import { describe, it, expect } from 'vitest';
import {
  SCAN_ON_PROXY_GATED_FORMATS,
  formatHandlerKey,
  supportsScanOnProxy,
} from '@/lib/scan-on-proxy-formats';
import type { RepositoryFormat } from '@/types';

// ---------------------------------------------------------------------------
// Scan-on-proxy format coverage (backend artifact-keeper#1274)
// ---------------------------------------------------------------------------

// Every `RepositoryFormat` mapped to whether backend 1.10.0 enforces the
// inline proxy-scan gate for it. Typed as a total `Record`, so adding a format
// to the union without deciding its answer here fails `tsc --noEmit`.
const EXPECTED_GATED: Record<RepositoryFormat, boolean> = {
  // npm handler (`/npm`).
  npm: true,
  yarn: true,
  pnpm: true,
  bower: true,
  // PyPI handler (`/pypi`).
  pypi: true,
  poetry: true,
  jupyter: true,
  // OCI handler (`/v2`).
  docker: true,
  podman: true,
  buildx: true,
  oras: true,
  wasm_oci: true,
  helm_oci: true,
  // VS Code gallery handler (`/vscode`).
  vscode: true,
  // Everything else is served by a handler that never consults the flag.
  maven: false,
  gradle: false,
  helm: false,
  rpm: false,
  debian: false,
  go: false,
  nuget: false,
  rubygems: false,
  conan: false,
  cargo: false,
  generic: false,
  // Generic-handler aliases (artifact-keeper#3656): not gated.
  github: false,
  mise: false,
  aqua: false,
  conda: false,
  conda_native: false,
  chocolatey: false,
  powershell: false,
  terraform: false,
  opentofu: false,
  alpine: false,
  composer: false,
  hex: false,
  cocoapods: false,
  swift: false,
  pub: false,
  sbt: false,
  chef: false,
  puppet: false,
  ansible: false,
  gitlfs: false,
  jetbrains: false,
  // Hosted only: no proxy route to gate (artifact-keeper#5251).
  agentplugins: false,
  mcp: false,
  huggingface: false,
  mlmodel: false,
  cran: false,
  vagrant: false,
  opkg: false,
  // Hosted only (artifact-keeper#3343).
  pacman: false,
  p2: false,
  bazel: false,
  protobuf: false,
  incus: false,
  lxc: false,
};

describe('supportsScanOnProxy (backend artifact-keeper#1274)', () => {
  it.each(Object.entries(EXPECTED_GATED))(
    '%s -> %s',
    (format, gated) => {
      expect(supportsScanOnProxy(format as RepositoryFormat)).toBe(gated);
    },
  );

  it('matches SCAN_ON_PROXY_GATED_FORMATS exactly', () => {
    const expected = Object.entries(EXPECTED_GATED)
      .filter(([, gated]) => gated)
      .map(([format]) => format)
      .sort();
    expect([...SCAN_ON_PROXY_GATED_FORMATS].sort()).toEqual(expected);
  });

  // Both conda format ids are served by the `/conda` channel router
  // (`api/handlers/conda.rs`), which never reads the `scan_on_proxy` flag.
  // Conda has its own handler key since artifact-keeper#4118 (it used to
  // share PyPI's), and gating follows the request router, not the handler.
  it('excludes both conda formats, unlike pypi', () => {
    expect(supportsScanOnProxy('conda')).toBe(false);
    expect(supportsScanOnProxy('conda_native')).toBe(false);
    expect(supportsScanOnProxy('pypi')).toBe(true);
  });

  // `helm` (ChartMuseum at `/helm`) and `helm_oci` (`/v2`) are different
  // handlers; only the OCI one enforces the gate.
  it('distinguishes helm from helm_oci', () => {
    expect(supportsScanOnProxy('helm')).toBe(false);
    expect(supportsScanOnProxy('helm_oci')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Backend-reported coverage (#1259): `GET /api/v1/formats` `scan_on_proxy`
// (backend 1.11.0+) wins over the static list, keyed by handler key.
// ---------------------------------------------------------------------------

describe('supportsScanOnProxy with the backend format list (#1259)', () => {
  const handlers = [
    { format_key: 'maven', scan_on_proxy: 'enforced' as const },
    { format_key: 'oci', scan_on_proxy: 'enforced' as const },
    { format_key: 'nuget', scan_on_proxy: 'enforced' as const },
    { format_key: 'npm', scan_on_proxy: 'accepted' as const },
    { format_key: 'my-plugin', scan_on_proxy: 'unsupported' as const },
  ];

  it('trusts an `enforced` report the static list does not know', () => {
    expect(supportsScanOnProxy('maven')).toBe(false);
    expect(supportsScanOnProxy('maven', handlers)).toBe(true);
  });

  it('resolves alias formats through their handler key', () => {
    expect(formatHandlerKey('gradle')).toBe('maven');
    expect(formatHandlerKey('helm_oci')).toBe('oci');
    expect(formatHandlerKey('powershell')).toBe('nuget');
    expect(formatHandlerKey('cargo')).toBe('cargo');
    expect(supportsScanOnProxy('gradle', handlers)).toBe(true);
    expect(supportsScanOnProxy('docker', handlers)).toBe(true);
    expect(supportsScanOnProxy('chocolatey', handlers)).toBe(true);
  });

  it('trusts `accepted` and `unsupported` over the static list', () => {
    expect(supportsScanOnProxy('npm', handlers)).toBe(false);
    expect(supportsScanOnProxy('yarn', handlers)).toBe(false);
    expect(supportsScanOnProxy('my-plugin', handlers)).toBe(false);
  });

  it('falls back to the static list when the format is not reported', () => {
    // `pypi` is absent from the list; `cargo` is listed without the field,
    // as an older backend would.
    const old = [{ format_key: 'cargo' }, { format_key: 'npm' }];
    expect(supportsScanOnProxy('pypi', handlers)).toBe(true);
    expect(supportsScanOnProxy('cargo', old)).toBe(false);
    expect(supportsScanOnProxy('npm', old)).toBe(true);
  });

  it('falls back to the static list while the list is loading or failed', () => {
    expect(supportsScanOnProxy('npm', undefined)).toBe(true);
    expect(supportsScanOnProxy('npm', null)).toBe(true);
    expect(supportsScanOnProxy('maven', undefined)).toBe(false);
  });
});
