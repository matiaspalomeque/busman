import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import config from "../src-tauri/tauri.conf.json";

function verifyPackage(path: string, publicKey: string) {
  const signature = readFileSync(`${path}.sig`, "utf8").trim();
  const decoded = Buffer.from(signature, "base64");
  if (!signature || decoded.toString("base64") !== signature) {
    throw new Error(`Invalid updater signature encoding for ${path}`);
  }

  // Tauri wraps Minisign files in base64. Publish the original string after verification.
  const signaturePath = `${path}.minisig`;
  writeFileSync(signaturePath, decoded);
  execFileSync("minisign", ["-V", "-q", "-p", publicKey, "-m", path, "-x", signaturePath]);

  const version = decoded.toString("utf8").split("\n")[2]?.match(/\tversion:v?([^\t\r\n]+)/)?.[1];
  if (version && version !== config.version) {
    throw new Error(`Unexpected signed version ${version} for ${path}`);
  }
  return signature;
}

export function buildUpdateManifest(dir: string, tag: string, repository: string, notes: string) {
  const { version } = config;
  if (tag !== `v${version}` || !repository) {
    throw new Error(`Expected a repository and release tag v${version}, got ${repository} ${tag}`);
  }

  const publicKey = join(dir, "updater.pub");
  writeFileSync(publicKey, Buffer.from(config.plugins.updater.pubkey, "base64"));
  const entry = (name: string) => ({
    url: `https://github.com/${repository}/releases/download/${tag}/${name}`,
    signature: verifyPackage(join(dir, name), publicKey),
  });

  const mac = entry("Busman_aarch64.app.tar.gz");
  const linux = entry(`Busman_${version}_amd64.AppImage`);
  const nsis = entry(`Busman_${version}_x64-setup.exe`);
  return {
    version,
    notes,
    pub_date: new Date().toISOString(),
    platforms: {
      "darwin-aarch64": mac,
      "darwin-aarch64-app": mac,
      "linux-x86_64": linux,
      "linux-x86_64-appimage": linux,
      "windows-x86_64": nsis,
      "windows-x86_64-nsis": nsis,
      "windows-x86_64-msi": entry(`Busman_${version}_x64_en-US.msi`),
      "windows-x86_64-portable": entry("busman-portable-win64.exe"),
    },
  };
}

if (import.meta.main) {
  const manifest = buildUpdateManifest(
    process.argv[2],
    process.env.GITHUB_REF_NAME ?? "",
    process.env.GITHUB_REPOSITORY ?? "",
    process.env.RELEASE_NOTES ?? "",
  );
  writeFileSync("latest.json", JSON.stringify(manifest, null, 2) + "\n");
}

