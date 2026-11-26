import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_PROJECT_COLLECTIONS_DOCUMENT,
  DEFAULT_SERVER_SETTINGS,
} from "@t3tools/contracts/settings";

import type { ProjectGroup } from "./projectGrouping.ts";
import {
  isSettingsConfigPending,
  isSettingsScopeConfigPending,
  splitDedicatedServerPatch,
  supportsSharedSettingsSync,
} from "./sharedSettings.ts";

const ready = { connection: { phase: "connected" as const }, serverConfig: {} };
const awaitingConfig = { connection: { phase: "connected" as const }, serverConfig: null };
const connecting = { connection: { phase: "connecting" as const }, serverConfig: null };
const offline = { connection: { phase: "offline" as const }, serverConfig: null };

describe("isSettingsConfigPending", () => {
  it("waits while an environment is connecting or its config is arriving, unless one is ready", () => {
    expect(isSettingsConfigPending([offline, connecting])).toBe(true);
    expect(isSettingsConfigPending([awaitingConfig])).toBe(true);
    expect(isSettingsConfigPending([connecting, ready])).toBe(false);
    expect(isSettingsConfigPending([offline])).toBe(false);
  });
});

describe("isSettingsScopeConfigPending", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const environments = [
    [local, connecting],
    [remote, ready],
  ] as const;
  const projectGroups = [
    { key: "app", members: [{ project: { environmentId: local } }] },
  ] as unknown as ProjectGroup[];

  it("a selected project waits for its own environments even when another is ready", () => {
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: null,
        selectedProjectKey: null,
        projectGroups,
      }),
    ).toBe(false);
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: null,
        selectedProjectKey: "app",
        projectGroups,
      }),
    ).toBe(true);
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: new Set([remote]),
        selectedProjectKey: "app",
        projectGroups,
      }),
    ).toBe(false);
  });
});

describe("splitDedicatedServerPatch", () => {
  it("keeps collection documents out of ordinary environment settings writes", () => {
    expect(
      splitDedicatedServerPatch({
        projectCollections: DEFAULT_PROJECT_COLLECTIONS_DOCUMENT,
        textGenerationModelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
      }),
    ).toEqual({
      genericPatch: {
        textGenerationModelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
      },
      dedicatedPatch: { projectCollections: DEFAULT_PROJECT_COLLECTIONS_DOCUMENT },
    });
  });

  it("leaves environment-local settings in the ordinary patch", () => {
    expect(splitDedicatedServerPatch({ sidebarAutoSettleAfterDays: 7 })).toEqual({
      genericPatch: { sidebarAutoSettleAfterDays: 7 },
    });
  });
});

describe("supportsSharedSettingsSync", () => {
  it("requires a connected environment with loaded server configuration", () => {
    const environmentId = EnvironmentId.make("environment-a");
    expect(
      supportsSharedSettingsSync({
        connection: { phase: "connected" },
        serverConfig: { environmentId },
      }),
    ).toBe(true);
    expect(
      supportsSharedSettingsSync({
        connection: { phase: "reconnecting" },
        serverConfig: { environmentId },
      }),
    ).toBe(false);
    expect(
      supportsSharedSettingsSync({ connection: { phase: "connected" }, serverConfig: null }),
    ).toBe(false);
  });
});
