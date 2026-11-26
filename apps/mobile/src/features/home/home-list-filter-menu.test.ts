import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { findAppBarMenuItem } from "../../components/ui/menuActionItems";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";

function environment(
  environmentId: string,
  environmentLabel: string,
  isEnabled: boolean,
): WorkspaceEnvironment {
  return {
    environmentId: environmentId as EnvironmentId,
    environmentLabel,
    displayUrl: "",
    isRelayManaged: false,
    isEnabled,
    connectionState: isEnabled ? "connected" : "available",
    connectionError: null,
    connectionErrorTraceId: null,
  };
}

it("offers only switched-on environments, sorted by label", () => {
  expect(
    homeListFilterEnvironments([
      environment("env-studio", "Studio", true),
      environment("env-laptop", "Laptop", false),
      environment("env-desk", "Desk", true),
    ]),
  ).toEqual([
    { environmentId: "env-desk", label: "Desk", connectionState: "connected" },
    { environmentId: "env-studio", label: "Studio", connectionState: "connected" },
  ]);
});

it("filters to an environment whose ID is all instead of resetting on Android", () => {
  const changes: (EnvironmentId | null)[] = [];
  const items = buildHomeListFilterMenuItems({
    environments: [{ environmentId: "all" as EnvironmentId, label: "Alpha" }],
    projects: [],
    selectedEnvironmentId: null,
    selectedProjectKey: null,
    projectCollectionScope: { kind: "all" },
    projectCollectionScopeOptions: [],
    projectCollectionsAvailable: false,
    canManageProjectCollections: false,
    onEnvironmentChange: (environmentId) => changes.push(environmentId),
    onProjectChange: () => {},
    onProjectCollectionScopeChange: () => {},
    onManageProjectCollections: () => {},
  });
  findAppBarMenuItem(items, "environment:all")?.onPress();
  expect(changes).toEqual(["all"]);
});

describe("buildHomeListFilterMenuItems", () => {
  it("adds a project scope submenu that selects and clears the same scope as the chips", () => {
    const onProjectChange = vi.fn();
    const items = buildHomeListFilterMenuItems({
      environments: [],
      projects: [
        { key: "environment-1:project-1", label: "Codething" },
        { key: "environment-1:project-2", label: "Website" },
      ],
      selectedEnvironmentId: null,
      selectedProjectKey: "environment-1:project-1",
      projectCollectionScope: { kind: "project", projectKey: "environment-1:project-1" },
      projectCollectionScopeOptions: [],
      projectCollectionsAvailable: false,
      canManageProjectCollections: false,
      onEnvironmentChange: vi.fn(),
      onProjectChange,
      onProjectCollectionScopeChange: vi.fn(),
      onManageProjectCollections: vi.fn(),
    });

    const projectMenu = items.find((item) => item.title === "Project");
    expect(items.some((item) => item.title === "Settings")).toBe(false);
    expect(projectMenu).toMatchObject({
      items: [
        { title: "All projects", selected: false },
        { title: "Codething", selected: true },
        { title: "Website", selected: false },
      ],
    });
    if (!projectMenu || !("items" in projectMenu)) throw new Error("Expected project submenu");
    const allProjects = projectMenu.items[0];
    const website = projectMenu.items[2];
    if (!allProjects || "items" in allProjects || !website || "items" in website) {
      throw new Error("Expected project actions");
    }

    allProjects.onPress();
    website.onPress();
    expect(onProjectChange).toHaveBeenNthCalledWith(1, null);
    expect(onProjectChange).toHaveBeenNthCalledWith(2, "environment-1:project-2");
  });
});
