import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { EXPERIMENT_IDS } from "@/common/constants/experiments";
import { MULTI_PROJECT_CONFIG_KEY } from "@/common/constants/multiProject";
import { Config } from "@/node/config";
import { ExperimentsService } from "./experimentsService";
import { PolicyService } from "./policyService";
import { ServiceContainer } from "./serviceContainer";

describe("ServiceContainer", () => {
  let tempDir: string;
  let config: Config;
  let services: ServiceContainer | undefined;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-service-container-test-"));
    config = new Config(tempDir);
  });

  afterEach(async () => {
    if (services) {
      await services.dispose();
      await services.shutdown();
      services = undefined;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("attributes multi-project stream-end analytics to the primary project path", async () => {
    const primaryProjectPath = "/fake/project-a";
    const secondaryProjectPath = "/fake/project-b";
    const workspaceId = "workspace-1";
    const workspaceName = "feature-branch";
    const workspacePath = path.join(config.srcDir, "project-a+project-b", workspaceName);

    await config.editConfig((cfg) => {
      cfg.projects.set(MULTI_PROJECT_CONFIG_KEY, {
        workspaces: [
          {
            path: workspacePath,
            id: workspaceId,
            name: workspaceName,
            parentWorkspaceId: "parent-workspace",
            projects: [
              { projectName: "project-a", projectPath: primaryProjectPath },
              { projectName: "project-b", projectPath: secondaryProjectPath },
            ],
            runtimeConfig: { type: "local" },
          },
        ],
      });
      return cfg;
    });

    services = new ServiceContainer(config);
    const ingestWorkspaceSpy = spyOn(
      services.analyticsService,
      "ingestWorkspace"
    ).mockImplementation(() => undefined);

    services.aiService.emit("stream-end", {
      type: "stream-end",
      workspaceId,
      messageId: "message-1",
      metadata: { model: "openai:gpt-4o" },
      parts: [],
    });

    expect(ingestWorkspaceSpy).toHaveBeenCalledWith(
      workspaceId,
      config.getSessionDir(workspaceId),
      {
        projectPath: primaryProjectPath,
        projectName: path.basename(primaryProjectPath),
        workspaceName,
        parentWorkspaceId: "parent-workspace",
      }
    );
  });

  it("reloads the extension registry when Governor policy changes", async () => {
    let policyChanged: (() => void) | undefined;
    const unsubscribe = mock(() => undefined);
    const onPolicyChangedSpy = spyOn(PolicyService.prototype, "onPolicyChanged").mockImplementation(
      (callback) => {
        policyChanged = callback;
        return unsubscribe;
      }
    );

    try {
      services = new ServiceContainer(config);
      const reloadSpy = spyOn(services.extensionRegistry, "reload").mockImplementation(() =>
        Promise.resolve(undefined)
      );

      policyChanged?.();

      expect(reloadSpy).toHaveBeenCalledTimes(1);
      await services.dispose();
      services = undefined;
      expect(unsubscribe).toHaveBeenCalled();
    } finally {
      onPolicyChangedSpy.mockRestore();
    }
  });

  it("reloads the extension registry when the extension experiment changes", async () => {
    let experimentChanged: Parameters<ExperimentsService["onExperimentChanged"]>[0] | undefined;
    const unsubscribe = mock(() => undefined);
    const onExperimentChangedSpy = spyOn(
      ExperimentsService.prototype,
      "onExperimentChanged"
    ).mockImplementation((callback) => {
      experimentChanged = callback;
      return unsubscribe;
    });

    try {
      services = new ServiceContainer(config);
      const reloadSpy = spyOn(services.extensionRegistry, "reload").mockImplementation(() =>
        Promise.resolve(undefined)
      );

      experimentChanged?.(EXPERIMENT_IDS.PROGRAMMATIC_TOOL_CALLING);
      expect(reloadSpy).not.toHaveBeenCalled();

      experimentChanged?.(EXPERIMENT_IDS.EXTENSION_PLATFORM);
      expect(reloadSpy).toHaveBeenCalledTimes(1);

      await services.dispose();
      services = undefined;
      expect(unsubscribe).toHaveBeenCalled();
    } finally {
      onExperimentChangedSpy.mockRestore();
    }
  });

  it("exposes desktopSessionManager in the ORPC context", () => {
    services = new ServiceContainer(config);

    const context = services.toORPCContext();

    expect(context.desktopSessionManager).toBe(services.desktopSessionManager);
  });

  it("closes desktop sessions during shutdown", async () => {
    services = new ServiceContainer(config);
    const closeAllSpy = spyOn(services.desktopSessionManager, "closeAll").mockImplementation(() =>
      Promise.resolve(undefined)
    );

    await services.shutdown();

    expect(closeAllSpy).toHaveBeenCalledTimes(1);
  });

  it("closes desktop sessions during dispose", async () => {
    services = new ServiceContainer(config);
    const closeAllSpy = spyOn(services.desktopSessionManager, "closeAll").mockImplementation(() =>
      Promise.resolve(undefined)
    );

    await services.dispose();

    expect(closeAllSpy).toHaveBeenCalledTimes(1);
  });
});
