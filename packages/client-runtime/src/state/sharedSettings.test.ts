import {
  DEFAULT_PROJECT_COLLECTIONS_DOCUMENT,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { splitDedicatedServerPatch, supportsSharedSettingsSync } from "./sharedSettings.ts";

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
