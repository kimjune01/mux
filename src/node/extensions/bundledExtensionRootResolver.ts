import * as path from "node:path";

// Dev mode: bun workspaces resolve `packages/<name>` directly as the bundled
// Extension root. Packaged Electron: electron-builder copies the assembled
// `extensions/` tree to `process.resourcesPath/extensions` via extraResources
// (see US-019 / US-020). Discovery Service consumes the resolved path without
// branching on environment.
export const BUNDLED_EXTENSIONS_DEV_SUBDIR = "packages";
export const BUNDLED_EXTENSIONS_PACKAGED_SUBDIR = "extensions";

export type BundledExtensionRootMode = "dev" | "packaged";

export interface ResolvedBundledExtensionRoot {
  mode: BundledExtensionRootMode;
  path: string;
}

export interface BundledExtensionRootEnv {
  isPackagedElectron: boolean;
  repoRoot: string;
  resourcesPath: string | undefined;
}

export function resolveBundledExtensionRoot(
  env: BundledExtensionRootEnv
): ResolvedBundledExtensionRoot {
  if (env.isPackagedElectron) {
    if (!env.resourcesPath) {
      throw new Error(
        "Cannot resolve bundled extension root: resourcesPath is required in packaged Electron mode"
      );
    }
    return {
      mode: "packaged",
      path: path.join(env.resourcesPath, BUNDLED_EXTENSIONS_PACKAGED_SUBDIR),
    };
  }
  if (!env.repoRoot) {
    throw new Error("Cannot resolve bundled extension root: repoRoot is required in dev mode");
  }
  return {
    mode: "dev",
    path: path.join(env.repoRoot, BUNDLED_EXTENSIONS_DEV_SUBDIR),
  };
}

// Mirrors `detectCliEnvironment()` in src/cli/argv.ts; inlined because node/
// cannot import from cli/ (local/no-cross-boundary-imports).
function detectIsPackagedElectron(): boolean {
  return "electron" in process.versions && !process.defaultApp;
}

export function detectBundledExtensionRoot(): ResolvedBundledExtensionRoot {
  return resolveBundledExtensionRoot({
    isPackagedElectron: detectIsPackagedElectron(),
    resourcesPath: process.resourcesPath,
    repoRoot: process.cwd(),
  });
}
