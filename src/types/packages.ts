export type PackageType =
  | 'maven'
  | 'gradle'
  | 'npm'
  | 'pypi'
  | 'nuget'
  | 'go'
  | 'rubygems'
  | 'docker'
  | 'helm'
  | 'rpm'
  | 'debian'
  | 'conan'
  | 'cargo'
  | 'generic'
  | 'github'
  | 'mise'
  | 'aqua'
  | 'podman'
  | 'buildx'
  | 'oras'
  | 'wasm_oci'
  | 'helm_oci'
  | 'poetry'
  | 'jupyter'
  | 'conda'
  | 'yarn'
  | 'bower'
  | 'pnpm'
  | 'chocolatey'
  | 'powershell'
  | 'terraform'
  | 'opentofu'
  | 'alpine'
  | 'conda_native'
  | 'composer'
  | 'hex'
  | 'cocoapods'
  | 'swift'
  | 'pub'
  | 'sbt'
  | 'chef'
  | 'puppet'
  | 'ansible'
  | 'gitlfs'
  | 'vscode'
  | 'jetbrains'
  | 'agentplugins'
  | 'mcp'
  | 'huggingface'
  | 'mlmodel'
  | 'cran'
  | 'vagrant'
  | 'opkg'
  | 'pacman'
  | 'p2'
  | 'bazel'
  | 'incus'
  | 'lxc';

export interface Package {
  id: string;
  repository_key: string;
  name: string;
  version: string;
  format: string;
  description?: string;
  size_bytes: number;
  /** Null when the backend cannot attribute downloads to this package, which is not zero. */
  download_count: number | null;
  created_at: string;
  updated_at: string;
  metadata?: Record<string, unknown>;
}

export interface PackageVersion {
  version: string;
  size_bytes: number;
  /** Null when the backend cannot attribute downloads to this package, which is not zero. */
  download_count: number | null;
  created_at: string;
  checksum_sha256: string;
}
