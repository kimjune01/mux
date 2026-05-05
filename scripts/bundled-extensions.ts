#!/usr/bin/env bun

/**
 * Bundled-extensions build pipeline.
 *
 * Subcommands:
 *   validate          Validate every packages/<name> with a `mux` field via the
 *                     production Manifest Validator (rootKind: "bundled").
 *   build             Run each bundled-extension package's `build` script if
 *                     one is declared in its package.json.
 *   assemble [--out]  Pack each bundled-extension via `bun pm pack` and extract
 *                     the tarballs into <out>/node_modules/<name>/. Generates
 *                     <out>/package.json listing the extensions as
 *                     dependencies so the Discovery Service can resolve them.
 *                     Deterministic and offline — no install, no network.
 *
 * Defaults:
 *   --out             build/extensions
 *
 * Used by Make targets bundled-extensions-{validate,build,assemble}.
 */

import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";

import {
  validateManifest,
  type ExtensionDiagnostic,
} from "../src/common/extensions/manifestValidator";

interface BundledExtensionPackage {
  /** Absolute path to the package directory under packages/. */
  packageDir: string;
  /** Directory name (e.g. mux-extension-platform-demo). */
  dirName: string;
  /** Parsed package.json contents. */
  pkg: Record<string, unknown>;
  /** The mux manifest object. */
  rawMux: unknown;
}

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const PACKAGES_DIR = path.join(REPO_ROOT, "packages");
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "build", "extensions");

async function readJson(filePath: string): Promise<Record<string, unknown>> {
  const text = await readFile(filePath, "utf-8");
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${filePath} is not a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

async function discoverBundledExtensionPackages(): Promise<BundledExtensionPackage[]> {
  let entries;
  try {
    entries = await readdir(PACKAGES_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: BundledExtensionPackage[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const packageDir = path.join(PACKAGES_DIR, entry.name);
    const pkgPath = path.join(packageDir, "package.json");
    let pkg: Record<string, unknown>;
    try {
      pkg = await readJson(pkgPath);
    } catch {
      continue;
    }
    if (!("mux" in pkg)) continue;
    out.push({ packageDir, dirName: entry.name, pkg, rawMux: pkg.mux });
  }
  // Stable ordering: directory name asc.
  out.sort((a, b) => (a.dirName < b.dirName ? -1 : a.dirName > b.dirName ? 1 : 0));
  return out;
}

function formatDiagnostic(d: ExtensionDiagnostic): string {
  const ref = d.contributionRef
    ? ` [${d.contributionRef.type}#${d.contributionRef.id ?? d.contributionRef.index}]`
    : "";
  return `  [${d.severity}] ${d.code}${ref}: ${d.message}`;
}

async function cmdValidate(): Promise<number> {
  const packages = await discoverBundledExtensionPackages();
  if (packages.length === 0) {
    console.log("[bundled-extensions] validate: no packages with `mux` field found");
    return 0;
  }
  let failed = 0;
  for (const p of packages) {
    const result = validateManifest({ rawMux: p.rawMux, pkg: p.pkg, rootKind: "bundled" });
    const tag = result.ok ? "OK" : "FAILED";
    const out = result.ok ? console.log : console.error;
    out(`[bundled-extensions] validate: ${p.dirName} ${tag}`);
    for (const d of result.diagnostics) out(formatDiagnostic(d));
    if (!result.ok) failed++;
  }

  // Lockstep version enforcement (PRD §441): every bundled extension must
  // ship at the same version as the Mux app so packaged artifacts are
  // upgraded as a single unit. Drift breaks `make static-check`.
  const rootPkg = await readJson(path.join(REPO_ROOT, "package.json"));
  const rootVersion = typeof rootPkg.version === "string" ? rootPkg.version : "";
  for (const p of packages) {
    const pkgVersion = typeof p.pkg.version === "string" ? p.pkg.version : "";
    if (pkgVersion !== rootVersion) {
      console.error(
        `[bundled-extensions] validate: ${p.dirName} version ${pkgVersion} does not match Mux app version ${rootVersion} (lockstep required)`
      );
      failed++;
    }
  }

  return failed === 0 ? 0 : 1;
}

async function cmdBuild(): Promise<number> {
  const packages = await discoverBundledExtensionPackages();
  for (const p of packages) {
    const scripts = p.pkg.scripts;
    const hasBuild =
      typeof scripts === "object" &&
      scripts !== null &&
      "build" in scripts &&
      typeof (scripts as Record<string, unknown>).build === "string";
    if (!hasBuild) {
      console.log(`[bundled-extensions] build: ${p.dirName} (no build script, skipping)`);
      continue;
    }
    console.log(`[bundled-extensions] build: ${p.dirName} (running bun run build)`);
    const result = spawnSync("bun", ["run", "build"], {
      cwd: p.packageDir,
      stdio: "inherit",
    });
    if (result.status !== 0) {
      console.error(`[bundled-extensions] build: ${p.dirName} FAILED (exit ${result.status})`);
      return 1;
    }
  }
  return 0;
}

async function packPackage(packageDir: string, destDir: string): Promise<string> {
  // bun pm pack writes <destDir>/<filename>.tgz. The filename is deterministic
  // for a given package.json (name + version) so subsequent assemblies overwrite.
  const result = spawnSync(
    "bun",
    ["pm", "pack", "--ignore-scripts", "--quiet", "--destination", destDir],
    {
      cwd: packageDir,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf-8",
    }
  );
  if (result.status !== 0) {
    throw new Error(
      `bun pm pack failed for ${packageDir}: ${result.stderr ?? ""} ${result.stdout ?? ""}`
    );
  }
  // `bun pm pack --quiet` prints the absolute tarball path. Older Bun
  // versions print just the basename; fall back to joining when the printed
  // value is not absolute.
  const printed = (result.stdout ?? "").trim().split(/\s+/).pop();
  if (!printed) {
    throw new Error(`bun pm pack produced no tarball name for ${packageDir}`);
  }
  return path.isAbsolute(printed) ? printed : path.join(destDir, printed);
}

function extractTarball(tarball: string, destDir: string): void {
  // tar -xzf strips the leading "package/" wrapper via --strip-components=1.
  const result = spawnSync("tar", ["-xzf", tarball, "-C", destDir, "--strip-components=1"], {
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`tar extraction failed for ${tarball} (exit ${result.status})`);
  }
}

interface AssembleOptions {
  outDir: string;
}

async function assembleBundledExtensions(
  options: AssembleOptions
): Promise<{ outDir: string; packages: BundledExtensionPackage[] }> {
  const packages = await discoverBundledExtensionPackages();
  const outDir = path.resolve(options.outDir);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, "node_modules"), { recursive: true });

  const tarballDir = await mkdtemp(path.join(tmpdir(), "mux-bundled-extensions-pack-"));
  try {
    const dependencies: Record<string, string> = {};
    for (const p of packages) {
      const pkgName = typeof p.pkg.name === "string" ? p.pkg.name : "";
      const pkgVersion = typeof p.pkg.version === "string" ? p.pkg.version : "0.0.0";
      if (!pkgName) {
        throw new Error(`Package at ${p.packageDir} has no name field in package.json`);
      }
      const tarball = await packPackage(p.packageDir, tarballDir);
      // For scoped names like @coder/mux-extension-platform-demo, target is
      // <outDir>/node_modules/@coder/mux-extension-platform-demo.
      const targetDir = path.join(outDir, "node_modules", ...pkgName.split("/"));
      await mkdir(targetDir, { recursive: true });
      extractTarball(tarball, targetDir);
      dependencies[pkgName] = pkgVersion;
      console.log(`[bundled-extensions] assemble: ${p.dirName} → ${targetDir}`);
    }

    // Top-level package.json so the Discovery Service can iterate the
    // extensions via `dependencies` (the Discovery contract is
    // <root>/package.json + <root>/node_modules/<dep>/package.json).
    const rootPkg = {
      name: "mux-bundled-extensions",
      version: "0.0.0",
      private: true,
      description: "Assembled root for bundled Mux Extensions. Generated; do not edit.",
      dependencies,
    };
    await writeFile(
      path.join(outDir, "package.json"),
      JSON.stringify(rootPkg, null, 2) + "\n",
      "utf-8"
    );
    return { outDir, packages };
  } finally {
    await rm(tarballDir, { recursive: true, force: true });
  }
}

async function cmdAssemble(args: string[]): Promise<number> {
  let outDir = DEFAULT_OUT_DIR;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--out" || a === "--out-dir") {
      const next = args[i + 1];
      if (!next) {
        console.error("[bundled-extensions] assemble: --out requires a value");
        return 2;
      }
      outDir = path.resolve(next);
      i++;
    } else {
      console.error(`[bundled-extensions] assemble: unknown argument: ${a}`);
      return 2;
    }
  }
  const { packages } = await assembleBundledExtensions({ outDir });
  if (packages.length === 0) {
    console.log("[bundled-extensions] assemble: no packages found, wrote empty root");
  }
  return 0;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case "validate":
      return cmdValidate();
    case "build":
      return cmdBuild();
    case "assemble":
      return cmdAssemble(rest);
    default:
      console.error(`Usage: bun scripts/bundled-extensions.ts <validate|build|assemble> [options]`);
      return command === undefined ? 0 : 2;
  }
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? (err.stack ?? err.message) : err);
      process.exit(1);
    }
  );
}
