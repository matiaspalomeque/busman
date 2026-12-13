// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { version } from "../src-tauri/tauri.conf.json";
import { buildUpdateManifest } from "./build-update-manifest";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));

const tag = `v${version}`;
const mac = "Busman_aarch64.app.tar.gz";
const linux = `Busman_${version}_amd64.AppImage`;
const nsis = `Busman_${version}_x64-setup.exe`;
const msi = `Busman_${version}_x64_en-US.msi`;
const portable = "busman-portable-win64.exe";
const signature = (name: string) => Buffer.from(name).toString("base64");
let dir: string;

beforeEach(() => {
  vi.resetAllMocks();
  dir = mkdtempSync(join(tmpdir(), "busman-manifest-"));
  for (const name of [mac, linux, nsis, msi, portable]) {
    writeFileSync(join(dir, `${name}.sig`), signature(name));
  }
  return () => rmSync(dir, { recursive: true, force: true });
});

const build = () => buildUpdateManifest(dir, tag, "owner/busman", "Release notes");

it("includes every update target even when only some platform jobs were retried", () => {
  const entry = (name: string) => ({
    url: `https://github.com/owner/busman/releases/download/${tag}/${name}`,
    signature: signature(name),
  });
  expect(build().platforms).toEqual({
    "darwin-aarch64": entry(mac),
    "darwin-aarch64-app": entry(mac),
    "linux-x86_64": entry(linux),
    "linux-x86_64-appimage": entry(linux),
    "windows-x86_64": entry(nsis),
    "windows-x86_64-nsis": entry(nsis),
    "windows-x86_64-msi": entry(msi),
    "windows-x86_64-portable": entry(portable),
  });
  expect(execFileSync).toHaveBeenCalledTimes(5);
});

it("rejects an incomplete draft instead of dropping macOS", () => {
  unlinkSync(join(dir, `${mac}.sig`));
  expect(build).toThrow(mac);
});

it("stops when package signature verification fails", () => {
  vi.mocked(execFileSync).mockImplementationOnce(() => {
    throw new Error("Signature verification failed");
  });
  expect(build).toThrow("Signature verification failed");
});
