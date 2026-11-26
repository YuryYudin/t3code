import { describe, expect, it } from "vite-plus/test";

import {
  cliArchiveTarCommand,
  cliReleaseDatabaseMigration,
  cliReleaseDownloadBaseUrl,
  cliReleaseIndexPageUrl,
  cliReleaseMigrationsUrl,
  newestCliReleaseVersion,
  parseChecksums,
} from "./cliRelease.ts";

describe("cliRelease", () => {
  it("keeps the default release index and archive downloads on the fork, retaining mirrors", () => {
    expect(cliReleaseIndexPageUrl(1)).toBe(
      "https://api.github.com/repos/YuryYudin/t3code/releases?per_page=100&page=1",
    );
    expect(cliReleaseDownloadBaseUrl("0.1.1-2")).toBe(
      "https://github.com/YuryYudin/t3code/releases/download/v0.1.1-2",
    );
    expect(cliReleaseDownloadBaseUrl("0.1.1-2", "https://mirror.example/t3/")).toBe(
      "https://mirror.example/t3/v0.1.1-2",
    );
    expect(cliReleaseMigrationsUrl("0.1.1-2")).toBe(
      "https://raw.githubusercontent.com/YuryYudin/t3code/v0.1.1-2/apps/server/src/persistence/Migrations.ts",
    );
  });

  it("reads the latest migration id from a tagged server manifest", () => {
    expect(
      cliReleaseDatabaseMigration(
        ['  [71, "Earlier", Migration0071],', '[72, "Latest", Migration0072],'].join("\n"),
      ),
    ).toBe(72);
    expect(cliReleaseDatabaseMigration("export const migrationManifest = [];")).toBeUndefined();
  });

  it("parses sha256sum output including binary-mode markers", () => {
    const checksums = parseChecksums(
      [
        `${"a".repeat(64)}  t3-1.2.3-linux-x64.tar.gz`,
        `${"B".repeat(64)} *t3-1.2.3-win32-x64.zip`,
        "not a checksum line",
        "",
      ].join("\n"),
    );
    expect(checksums.get("t3-1.2.3-linux-x64.tar.gz")).toBe("a".repeat(64));
    expect(checksums.get("t3-1.2.3-win32-x64.zip")).toBe("b".repeat(64));
    expect(checksums.size).toBe(2);
  });

  it("extracts with the System32 bsdtar on Windows and plain tar elsewhere", () => {
    expect(cliArchiveTarCommand("linux", {})).toBe("tar");
    expect(cliArchiveTarCommand("win32", { SystemRoot: "D:\\Win" })).toBe(
      "D:\\Win\\System32\\tar.exe",
    );
    expect(cliArchiveTarCommand("win32", {})).toBe("C:\\Windows\\System32\\tar.exe");
  });

  it("picks the newest non-draft release on the requested channel", () => {
    const releases = [
      { tag_name: "v1.2.4-preview.20260912.9", draft: true },
      { tag_name: "v1.2.4-preview.20260912.8" },
      { tag_name: "v1.2.4-nightly.20260912.7" },
      { tag_name: "desktop-preview" },
      { tag_name: "v1.2.4-1", prerelease: true },
      { tag_name: "v1.2.4" },
      { tag_name: "v1.2.4-rc.1" },
      { tag_name: "v1.2.3-2" },
      { tag_name: "v1.2.3-nightly.20260911.2" },
    ];
    expect(newestCliReleaseVersion(releases, "preview")).toBe("1.2.4-preview.20260912.8");
    expect(newestCliReleaseVersion(releases, "preview", { includeDrafts: true })).toBe(
      "1.2.4-preview.20260912.9",
    );
    expect(newestCliReleaseVersion(releases, "nightly")).toBe("1.2.4-nightly.20260912.7");
    expect(newestCliReleaseVersion(releases, "stable")).toBe("1.2.3-2");
    expect(newestCliReleaseVersion([{ tag_name: "v1.2.3-2" }], "preview")).toBeUndefined();
  });
});
