import * as fs from "fs/promises";
import * as path from "path";

import type { Config } from "@/node/config";
import { detectBundledExtensionRoot } from "@/node/extensions/bundledExtensionRootResolver";
import type { ExtensionRootDescriptor } from "@/node/extensions/extensionDiscoveryService";
import type { ProjectExtensionStateService } from "@/node/extensions/projectExtensionStateService";

export const USER_GLOBAL_EXTENSION_ROOT_ID = "user-global";
export const BUNDLED_EXTENSION_ROOT_ID = "bundled";
const PROJECT_LOCAL_ROOT_PREFIX = "project-local:";

export function projectLocalRootId(projectPath: string): string {
  return `${PROJECT_LOCAL_ROOT_PREFIX}${projectPath}`;
}

export function projectPathFromProjectLocalRootId(rootId: string): string | null {
  if (!rootId.startsWith(PROJECT_LOCAL_ROOT_PREFIX)) return null;
  return rootId.slice(PROJECT_LOCAL_ROOT_PREFIX.length);
}

export function getUserGlobalExtensionRootPath(config: Config): string {
  return path.join(config.rootDir, "extensions");
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function pathIsDirectory(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

interface ExtensionRootsProviderOptions {
  config: Config;
  projectState: ProjectExtensionStateService;
}

export function createExtensionRootsProvider(options: ExtensionRootsProviderOptions) {
  const resolvedBundledRoot = (() => {
    try {
      const resolved = detectBundledExtensionRoot();
      if (resolved.mode === "dev") {
        return { ...resolved, path: path.join(process.cwd(), "build", "extensions") };
      }
      return resolved;
    } catch {
      return null;
    }
  })();

  return async (): Promise<readonly ExtensionRootDescriptor[]> => {
    const roots: ExtensionRootDescriptor[] = [];
    if (resolvedBundledRoot) {
      roots.push({
        rootId: BUNDLED_EXTENSION_ROOT_ID,
        kind: "bundled",
        path: resolvedBundledRoot.path,
      });
    }

    roots.push({
      rootId: USER_GLOBAL_EXTENSION_ROOT_ID,
      kind: "user-global",
      path: getUserGlobalExtensionRootPath(options.config),
    });

    const cfg = options.config.loadConfigOrDefault();
    for (const [projectPath, projectConfig] of cfg.projects) {
      const rootPath = path.join(projectPath, ".mux", "extensions");
      const rootExists = await pathIsDirectory(rootPath);
      const stateExists = await pathExists(options.projectState.filePathFor(projectPath));
      if (!rootExists && !stateExists) continue;

      const projectState = await options.projectState.load(projectPath);
      roots.push({
        rootId: projectLocalRootId(projectPath),
        kind: "project-local",
        path: rootPath,
        trusted: projectConfig.trusted === true && projectState.state.rootTrusted,
      });
    }

    return roots;
  };
}
