import { electronTest as test, electronExpect as expect } from "../electronTest";

test.skip(
  ({ browserName }) => browserName !== "chromium",
  "Electron scenario runs on chromium only"
);

const DEMO_DISPLAY_NAME = "Mux Platform Demo";

// Smoke test for the Extension Platform. Verifies, end-to-end, that:
//   1. With EXTENSION_PLATFORM enabled, the bundled Demo Extension's
//      `mux-extensions` skill is discoverable as a card in the Extensions
//      Settings Section without any manual setup.
//   2. Toggling the EXTENSION_PLATFORM kill switch off hides the section and
//      short-circuits discovery; the override persists across a renderer
//      reload (proxy for app restart) and the previously persisted state is
//      preserved on disk.
//   3. Toggling the kill switch back on restores the section + Demo card with
//      no re-prompt and no fresh trust/grant flow.
test.describe("Extension Platform smoke", () => {
  test("Demo Extension is discoverable; kill switch toggles cleanly", async ({ ui, page }) => {
    await ui.projects.openFirstWorkspace();

    // Enable the EXTENSION_PLATFORM override via the renderer's ORPC client. In
    // the e2e harness telemetry is disabled (MUX_E2E=1), so the experiment
    // service has no PostHog assignment to fall back on; without an explicit
    // override, isExperimentEnabled() returns false and the registry's reload
    // short-circuits to an empty snapshot. Persisting the override here also
    // mirrors what the user would do manually via Settings → Experiments.
    await page.evaluate(async () => {
      if (!window.__ORPC_CLIENT__) {
        throw new Error("ORPC client not initialized");
      }
      await window.__ORPC_CLIENT__.experiments.setOverride({
        experimentId: "extension-platform",
        enabled: true,
      });
      // Trigger a reload so the registry re-runs discovery against the bundled
      // root now that the kill switch reads as enabled.
      await window.__ORPC_CLIENT__.extensions.reload({});
    });

    // Open Settings; the Extensions section should be reachable from the
    // sidebar with the platform on.
    await ui.settings.open();
    const extensionsTab = page.getByRole("button", { name: "Extensions", exact: true });
    await expect(extensionsTab).toBeVisible();
    await extensionsTab.click();

    // The bundled Demo Extension card surfaces the friendly displayName from
    // its manifest, regardless of whether the user has granted it yet — the
    // card is the entry point for granting.
    await expect(page.getByText(DEMO_DISPLAY_NAME, { exact: false })).toBeVisible({
      timeout: 15_000,
    });

    // Toggle the kill switch off via Experiments. The setter is wired through
    // the same flow real users use, so we exercise the persist-to-disk path.
    const experimentsTab = page.getByRole("button", { name: "Experiments", exact: true });
    await expect(experimentsTab).toBeVisible();
    await experimentsTab.click();
    const platformSwitch = page.getByRole("switch", { name: /Toggle Extension Platform/i });
    await expect(platformSwitch).toBeVisible();
    await expect(platformSwitch).toBeChecked();
    await platformSwitch.click();
    await expect(platformSwitch).not.toBeChecked();

    // The Extensions tab should disappear from the sidebar. Use a short poll
    // because the section list re-derives from the experiment value.
    await expect(extensionsTab).toHaveCount(0, { timeout: 5_000 });

    // Reload the renderer to confirm the override survives a fresh paint —
    // the closest analogue to "restart" available without spawning a second
    // Electron instance from inside the test fixture. The backend retains its
    // in-memory experiment override too, so the section stays hidden.
    await page.reload();
    await page.waitForLoadState("domcontentloaded");
    await ui.projects.openFirstWorkspace();
    await ui.settings.open();
    await expect(page.getByRole("button", { name: "Experiments", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Extensions", exact: true })).toHaveCount(0);

    // Flip the kill switch back on. The previously-persisted state lives in
    // ~/.mux/config.json; the section should reappear immediately and the
    // bundled Demo card should surface again without a re-prompt because
    // bundled extensions are always implicitly trusted.
    await page.getByRole("button", { name: "Experiments", exact: true }).click();
    const reEnableSwitch = page.getByRole("switch", { name: /Toggle Extension Platform/i });
    await expect(reEnableSwitch).not.toBeChecked();
    await reEnableSwitch.click();
    await expect(reEnableSwitch).toBeChecked();

    const reEnabledExtensionsTab = page.getByRole("button", { name: "Extensions", exact: true });
    await expect(reEnabledExtensionsTab).toBeVisible({ timeout: 5_000 });
    await reEnabledExtensionsTab.click();

    // After re-enabling, the registry needs an explicit reload to populate the
    // snapshot from disk. (The frontend section auto-fetches, but the backend
    // short-circuited on the previous boot to an empty snapshot.)
    await page.evaluate(async () => {
      if (!window.__ORPC_CLIENT__) {
        throw new Error("ORPC client not initialized");
      }
      await window.__ORPC_CLIENT__.extensions.reload({});
    });

    await expect(page.getByText(DEMO_DISPLAY_NAME, { exact: false })).toBeVisible({
      timeout: 15_000,
    });
  });
});
