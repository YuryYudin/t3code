import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_PROJECT_COLLECTIONS_DOCUMENT,
  ProjectCollectionId,
} from "@t3tools/contracts/settings";
import { sanitizeProjectCollectionScope } from "@t3tools/client-runtime/state/project-collections";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { WINDOW_SCOPE_STORAGE_KEY } from "./windowScope";
import {
  applyInitialWindowScope,
  legacyProjectCwdPreferenceKey,
  markThreadUnread,
  markThreadVisited,
  parsePersistedState,
  PERSISTED_STATE_KEY,
  type PersistedUiState,
  persistState,
  reorderProjects,
  resolveProjectExpanded,
  setDefaultAdvertisedEndpointKey,
  setProjectCollectionScope,
  setProjectCollectionsPreferredReferenceEnvironmentId,
  setSidebarProjectScopeKey,
  useUiStateStore,
  foreignUiStateSync,
  mergeForeignUiState,
  type UiState,
} from "./uiStateStore";
import { createForeignStateHandler } from "./lib/crossWindowStorage";

function makeUiState(overrides: Partial<UiState> = {}): UiState {
  return {
    projectExpandedById: {},
    projectOrder: [],
    sidebarProjectScopeKey: null,
    projectCollectionScope: { kind: "all" },
    projectCollectionsPreferredReferenceEnvironmentId: null,
    sidebarProjectScopeKeys: [],
    sidebarExcludedEnvironmentIds: [],
    threadLastVisitedAtById: {},
    defaultAdvertisedEndpointKey: null,
    pullRequestMergeMethod: "merge",
    ...overrides,
  };
}

describe("uiStateStore pure functions", () => {
  it("stores server timestamps without moving visit state backwards", () => {
    const threadId = ThreadId.make("thread-1");
    const initialState = makeUiState();
    const visited = markThreadVisited(initialState, threadId, "2026-02-25T12:30:00.700Z");

    expect(visited.threadLastVisitedAtById[threadId]).toBe("2026-02-25T12:30:00.700Z");
    expect(markThreadVisited(visited, threadId, "2026-02-25T12:30:00.000Z")).toBe(visited);
    expect(markThreadVisited(visited, threadId, "not-a-date")).toBe(visited);
  });

  it("marks a completed thread unread using the server completion timestamp", () => {
    const threadId = ThreadId.make("thread-1");
    const initialState = makeUiState({
      threadLastVisitedAtById: {
        [threadId]: "2026-02-25T12:35:00.000Z",
      },
    });

    const next = markThreadUnread(initialState, threadId, "2026-02-25T12:30:00.000Z");

    expect(next.threadLastVisitedAtById[threadId]).toBe("2026-02-25T12:29:59.999Z");
    expect(markThreadUnread(next, threadId, null)).toBe(next);
  });

  it("moves grouped project members together", () => {
    const group = (workspaceRoot: string, ...environments: string[]) => ({
      memberProjects: environments.map((env) => ({
        physicalProjectKey: `${env}:${workspaceRoot}`,
        workspaceRoot,
      })),
    });
    const groups = [group("a", "local", "remote"), group("b", "local"), group("c", "local")];

    const next = reorderProjects(makeUiState(), groups, 0, 2);

    expect(next.projectOrder).toEqual(["local:b", "local:c", "local:a", "remote:a"]);
  });

  it("does not reorder missing or identical groups", () => {
    const state = makeUiState();
    const groups = [
      {
        memberProjects: [{ physicalProjectKey: "env-local:proj-a", workspaceRoot: "/repo/a" }],
      },
      {
        memberProjects: [{ physicalProjectKey: "env-local:proj-b", workspaceRoot: "/repo/b" }],
      },
    ];

    expect(reorderProjects(state, groups, -1, 1)).toBe(state);
    expect(reorderProjects(state, groups, 0, 0)).toBe(state);
  });

  it("stores the endpoint preference by stable key", () => {
    const next = setDefaultAdvertisedEndpointKey(makeUiState(), "desktop-core:lan:http");

    expect(next.defaultAdvertisedEndpointKey).toBe("desktop-core:lan:http");
    expect(setDefaultAdvertisedEndpointKey(next, "desktop-core:lan:http")).toBe(next);
    expect(setDefaultAdvertisedEndpointKey(next, "")).toMatchObject({
      defaultAdvertisedEndpointKey: null,
    });
  });

  it("stores the sidebar project scope and resets it to all projects", () => {
    const scoped = setSidebarProjectScopeKey(makeUiState(), "github.com/pingdotgg/t3code");

    expect(scoped.sidebarProjectScopeKey).toBe("github.com/pingdotgg/t3code");
    expect(setSidebarProjectScopeKey(scoped, "github.com/pingdotgg/t3code")).toBe(scoped);
    expect(setSidebarProjectScopeKey(scoped, null).sidebarProjectScopeKey).toBeNull();
    expect(setSidebarProjectScopeKey(scoped, "").sidebarProjectScopeKey).toBeNull();
  });

  it("stores each collection scope discriminant and the preferred reference immutably", () => {
    const collectionId = ProjectCollectionId.make("c65373e8-36f4-4eca-8b3a-5d8edf14c9cb");
    const referenceId = EnvironmentId.make("environment-a");
    const collectionScope = { kind: "collection", collectionId } as const;
    const projectScope = { kind: "project", projectKey: "repository:acme/work" } as const;

    const withCollection = setProjectCollectionScope(makeUiState(), collectionScope);
    expect(withCollection.projectCollectionScope).toEqual(collectionScope);
    expect(setProjectCollectionScope(withCollection, collectionScope)).toBe(withCollection);
    expect(
      setProjectCollectionScope(withCollection, { kind: "unfiled" }).projectCollectionScope,
    ).toEqual({ kind: "unfiled" });
    expect(setProjectCollectionScope(withCollection, projectScope)).toMatchObject({
      projectCollectionScope: projectScope,
      sidebarProjectScopeKey: projectScope.projectKey,
    });
    expect(
      setProjectCollectionScope(withCollection, { kind: "all" }).projectCollectionScope,
    ).toEqual({ kind: "all" });

    const withReference = setProjectCollectionsPreferredReferenceEnvironmentId(
      withCollection,
      referenceId,
    );
    expect(withReference.projectCollectionsPreferredReferenceEnvironmentId).toBe(referenceId);
    expect(setProjectCollectionsPreferredReferenceEnvironmentId(withReference, referenceId)).toBe(
      withReference,
    );
    expect(
      setProjectCollectionsPreferredReferenceEnvironmentId(withReference, null)
        .projectCollectionsPreferredReferenceEnvironmentId,
    ).toBeNull();
  });
});

describe("parsePersistedState", () => {
  it("hydrates raw UI-owned state without server entities", () => {
    const parsed = parsePersistedState({
      sidebarExcludedEnvironmentIds: ["studio", "", " ", "offline-host", "studio"],
      projectExpandedById: {
        logical: false,
        invalid: "no" as unknown as boolean,
      },
      projectOrder: ["physical-b", "", "physical-a", "physical-b"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
        invalid: "not-a-date",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });

    expect(parsed).toEqual({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKey: null,
      projectCollectionScope: { kind: "all" },
      projectCollectionsPreferredReferenceEnvironmentId: null,
      sidebarProjectScopeKeys: [],
      sidebarExcludedEnvironmentIds: ["studio", "offline-host"],
      pullRequestMergeMethod: "merge",
    });
  });

  it("sanitizes malformed local collection state and composes with stale-scope fallback", () => {
    const malformed = parsePersistedState({
      projectCollectionScope: { kind: "collection", collectionId: "" },
      projectCollectionsPreferredReferenceEnvironmentId: "  ",
    } as PersistedUiState);
    expect(malformed.projectCollectionScope).toEqual({ kind: "all" });
    expect(malformed.projectCollectionsPreferredReferenceEnvironmentId).toBeNull();
    expect(
      parsePersistedState({
        projectCollectionScope: { kind: "project", projectKey: " repository:acme/work " },
      }).projectCollectionScope,
    ).toEqual({ kind: "all" });

    const stale = parsePersistedState({
      projectCollectionScope: {
        kind: "collection",
        collectionId: "c65373e8-36f4-4eca-8b3a-5d8edf14c9cb",
      },
    } as PersistedUiState);
    expect(
      sanitizeProjectCollectionScope(
        DEFAULT_PROJECT_COLLECTIONS_DOCUMENT,
        stale.projectCollectionScope,
      ),
    ).toEqual({ kind: "all" });
  });

  it("migrates the previous project-only scope into the discriminated scope", () => {
    expect(
      parsePersistedState({ sidebarProjectScopeKey: "repository:acme/work" })
        .projectCollectionScope,
    ).toEqual({ kind: "project", projectKey: "repository:acme/work" });

    expect(
      parsePersistedState({
        sidebarProjectScopeKey: "repository:acme/work",
        projectCollectionScope: { kind: "unfiled" },
      }),
    ).toMatchObject({
      sidebarProjectScopeKey: null,
      projectCollectionScope: { kind: "unfiled" },
    });
  });

  it("keeps a persisted fast-forward merge method", () => {
    expect(
      parsePersistedState({ pullRequestMergeMethod: "fast-forward" }).pullRequestMergeMethod,
    ).toBe("fast-forward");
  });

  it("migrates legacy CWD project preferences into local alias keys", () => {
    const parsed = parsePersistedState({
      collapsedProjectCwds: ["/repo/b"],
      expandedProjectCwds: ["/repo/a"],
      projectOrderCwds: ["/repo/b", "/repo/a"],
    });
    const projectAKey = legacyProjectCwdPreferenceKey("/repo/a");
    const projectBKey = legacyProjectCwdPreferenceKey("/repo/b");

    expect(parsed.projectOrder).toEqual([projectBKey, projectAKey]);
    expect(resolveProjectExpanded(parsed.projectExpandedById, [projectAKey])).toBe(true);
    expect(resolveProjectExpanded(parsed.projectExpandedById, [projectBKey])).toBe(false);
    expect(resolveProjectExpanded(parsed.projectExpandedById, ["unknown"])).toBe(true);
  });
});

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => {
      store.clear();
    },
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe("uiStateStore persistence", () => {
  let localStorageStub: Storage;

  beforeEach(() => {
    localStorageStub = createLocalStorageStub();
    vi.stubGlobal("window", { localStorage: localStorageStub });
    vi.stubGlobal("localStorage", localStorageStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps another tab's preferences and visits when flushing local changes", async () => {
    const tab = Object.assign(new EventTarget(), { localStorage: localStorageStub });
    vi.stubGlobal("window", tab);
    vi.resetModules();
    const { useUiStateStore } = await import("./uiStateStore");
    const local = useUiStateStore.getState();
    const earlier = "2026-02-25T12:30:00.000Z";
    const later = "2026-02-25T12:35:00.000Z";
    local.setProjectExpanded("local", false);
    local.markThreadVisited("local", earlier);
    local.markThreadVisited("shared", earlier);
    local.markThreadUnread("unread", earlier);

    persistState(
      makeUiState({
        pullRequestMergeMethod: "squash",
        projectExpandedById: { other: false },
        threadLastVisitedAtById: { other: later, shared: later, unread: later },
      }),
    );
    tab.dispatchEvent(new Event("beforeunload"));

    expect(JSON.parse(localStorageStub.getItem(PERSISTED_STATE_KEY)!)).toMatchObject({
      pullRequestMergeMethod: "squash",
      projectExpandedById: { local: false, other: false },
      threadLastVisitedAtById: {
        local: earlier,
        other: later,
        shared: later,
        unread: "2026-02-25T12:29:59.999Z",
      },
    });
  });

  it("restores each tab's own project filter after a reload", async () => {
    const openTab = () =>
      Object.assign(new EventTarget(), {
        localStorage: localStorageStub,
        sessionStorage: createLocalStorageStub(),
      });
    const load = async (tab: ReturnType<typeof openTab>) => {
      vi.stubGlobal("window", tab);
      vi.stubGlobal("sessionStorage", tab.sessionStorage);
      vi.resetModules();
      return (await import("./uiStateStore")).useUiStateStore;
    };
    const tabA = openTab();
    const tabB = openTab();

    (await load(tabA)).getState().setSidebarProjectScopeKeys(["project-a"]);
    tabA.dispatchEvent(new Event("beforeunload"));
    (await load(tabB)).getState().setSidebarProjectScopeKeys(["project-b"]);
    tabB.dispatchEvent(new Event("beforeunload"));

    expect((await load(tabB)).getState().sidebarProjectScopeKeys).toEqual(["project-b"]);
    expect((await load(tabA)).getState().sidebarProjectScopeKeys).toEqual(["project-a"]);
  });

  it("persists raw UI preferences including thread visit markers", () => {
    const state = makeUiState({
      sidebarExcludedEnvironmentIds: [EnvironmentId.make("studio")],
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });

    persistState(state);

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;
    expect(persisted).toEqual({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKeys: [],
      sidebarProjectScopeKey: null,
      sidebarExcludedEnvironmentIds: ["studio"],
      projectCollectionScope: { kind: "all" },
      projectCollectionsPreferredReferenceEnvironmentId: null,
      pullRequestMergeMethod: "merge",
    });
    expect(parsePersistedState(persisted)).toEqual({
      ...state,
    });
  });

  it("restores the sidebar project scope across reloads", () => {
    const keys = ["github.com/pingdotgg/t3code", "github.com/pingdotgg/uploadthing"];
    persistState(makeUiState({ sidebarProjectScopeKeys: keys }));

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;

    expect(parsePersistedState(persisted).sidebarProjectScopeKeys).toEqual(keys);
  });

  it("keeps a single-project scope readable by older clients", () => {
    persistState(makeUiState({ sidebarProjectScopeKeys: ["github.com/pingdotgg/t3code"] }));

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;

    expect(persisted.sidebarProjectScopeKey).toBe("github.com/pingdotgg/t3code");
  });

  it("keeps legacy projects omitted from the expanded list collapsed across a save and reload", () => {
    const projectAKey = legacyProjectCwdPreferenceKey("/repo/a");
    const projectBKey = legacyProjectCwdPreferenceKey("/repo/b");
    const migrated = parsePersistedState({ expandedProjectCwds: ["/repo/a"] });
    expect(resolveProjectExpanded(migrated.projectExpandedById, [projectBKey])).toBe(false);

    persistState({ ...migrated, pullRequestMergeMethod: "squash" });
    const reloaded = parsePersistedState(
      JSON.parse(localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}") as PersistedUiState,
    );

    expect(resolveProjectExpanded(reloaded.projectExpandedById, [projectAKey])).toBe(true);
    expect(resolveProjectExpanded(reloaded.projectExpandedById, [projectBKey])).toBe(false);
  });

  it("restores a single-project scope saved before multi-project filtering", () => {
    expect(
      parsePersistedState({ sidebarProjectScopeKey: "github.com/pingdotgg/t3code" })
        .sidebarProjectScopeKeys,
    ).toEqual(["github.com/pingdotgg/t3code"]);
  });

  it("round-trips collection scope and preferred reference across reloads", () => {
    const collectionId = ProjectCollectionId.make("c65373e8-36f4-4eca-8b3a-5d8edf14c9cb");
    const referenceId = EnvironmentId.make("environment-a");
    const scopes = [
      { kind: "all" },
      { kind: "collection", collectionId },
      { kind: "unfiled" },
      { kind: "project", projectKey: "repository:acme/work" },
    ] as const;

    for (const projectCollectionScope of scopes) {
      persistState(
        makeUiState({
          projectCollectionScope,
          projectCollectionsPreferredReferenceEnvironmentId: referenceId,
        }),
      );

      const persisted = JSON.parse(
        localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
      ) as PersistedUiState;
      expect(parsePersistedState(persisted)).toMatchObject({
        projectCollectionScope,
        projectCollectionsPreferredReferenceEnvironmentId: referenceId,
      });
    }
  });

  it("drops removed fields while preserving the expanded-only migration fallback", () => {
    const migrated = parsePersistedState({
      expandedProjectCwds: ["/repo/a"],
    });

    persistState(migrated);

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;
    expect(resolveProjectExpanded(persisted.projectExpandedById ?? {}, ["unknown"])).toBe(false);
    expect(persisted).not.toHaveProperty("threadPanelOpen");
  });
});

describe("uiStateStore per-window scope", () => {
  const collectionId = ProjectCollectionId.make("c65373e8-36f4-4eca-8b3a-5d8edf14c9cb");

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hydrates from this window's scope first, then the launch param", () => {
    const persisted = makeUiState({
      projectCollectionScope: { kind: "project", projectKey: "repository:acme/work" },
      sidebarProjectScopeKey: "repository:acme/work",
      sidebarProjectScopeKeys: ["repository:acme/work"],
    });
    const launch = { kind: "collection", collectionId } as const;

    expect(
      applyInitialWindowScope(persisted, { launch, session: { kind: "unfiled" } }),
    ).toMatchObject({ projectCollectionScope: { kind: "unfiled" }, sidebarProjectScopeKey: null });
    expect(applyInitialWindowScope(persisted, { launch, session: null })).toMatchObject({
      projectCollectionScope: launch,
      sidebarProjectScopeKey: null,
    });
    expect(
      applyInitialWindowScope(persisted, { launch: null, session: { kind: "unfiled" } })
        .projectCollectionScope,
    ).toEqual({ kind: "unfiled" });
    expect(applyInitialWindowScope(persisted, { launch: null, session: null })).toBe(persisted);
  });

  it("tells the desktop shell the scope a window restores, which it did not choose", async () => {
    const localStorageStub = createLocalStorageStub();
    localStorageStub.setItem(
      PERSISTED_STATE_KEY,
      JSON.stringify({ projectCollectionScope: { kind: "collection", collectionId } }),
    );
    const setWindowScope = vi.fn(async () => {});
    vi.stubGlobal("window", {
      localStorage: localStorageStub,
      sessionStorage: createLocalStorageStub(),
      location: { search: "" },
      addEventListener: () => {},
      desktopBridge: { setWindowScope },
    });
    vi.resetModules();

    const reloaded = await import("./uiStateStore");

    expect(reloaded.useUiStateStore.getState().projectCollectionScope).toEqual({
      kind: "collection",
      collectionId,
    });
    expect(setWindowScope).toHaveBeenCalledWith(`collection:${collectionId}`);
  });

  it("records a scope change in sessionStorage and tells the desktop shell", () => {
    const sessionStorageStub = createLocalStorageStub();
    const setWindowScope = vi.fn(async () => {});
    vi.stubGlobal("window", {
      localStorage: createLocalStorageStub(),
      sessionStorage: sessionStorageStub,
      desktopBridge: { setWindowScope },
    });

    useUiStateStore.getState().setProjectCollectionScope({ kind: "collection", collectionId });

    expect(sessionStorageStub.getItem(WINDOW_SCOPE_STORAGE_KEY)).toBe(`collection:${collectionId}`);
    expect(setWindowScope).toHaveBeenCalledWith(`collection:${collectionId}`);
    expect(useUiStateStore.getState().projectCollectionScope).toEqual({
      kind: "collection",
      collectionId,
    });
  });

  it("does not throw on a desktop build or browser without the window bridge", () => {
    const sessionStorageStub = createLocalStorageStub();
    vi.stubGlobal("window", {
      localStorage: createLocalStorageStub(),
      sessionStorage: sessionStorageStub,
      desktopBridge: {},
    });

    expect(() =>
      useUiStateStore.getState().setProjectCollectionScope({ kind: "unfiled" }),
    ).not.toThrow();
    expect(sessionStorageStub.getItem(WINDOW_SCOPE_STORAGE_KEY)).toBe("unfiled");
    expect(useUiStateStore.getState().projectCollectionScope).toEqual({ kind: "unfiled" });
  });
});

describe("uiStateStore cross-window merging", () => {
  function foreignWrite(persisted: PersistedUiState): string {
    return JSON.stringify(persisted);
  }

  it("takes shared preferences from another window and keeps this window's scope", () => {
    const applied: UiState[] = [];
    const local = makeUiState({
      projectCollectionScope: { kind: "unfiled" },
      sidebarProjectScopeKey: null,
      sidebarProjectScopeKeys: ["local-window"],
      projectExpandedById: { local: true },
    });
    const handler = createForeignStateHandler<UiState>({
      ...foreignUiStateSync,
      snapshot: () => local,
      apply: (merged) => applied.push(merged),
    });

    handler(
      foreignWrite({
        projectExpandedById: { foreign: false },
        projectOrder: ["foreign"],
        sidebarExcludedEnvironmentIds: ["remote"],
        sidebarProjectScopeKeys: ["other-window"],
        pullRequestMergeMethod: "squash",
        projectCollectionScope: { kind: "project", projectKey: "other-window" },
        sidebarProjectScopeKey: "other-window",
      }),
    );

    expect(applied).toHaveLength(1);
    expect(applied[0]?.projectExpandedById).toEqual({ foreign: false });
    expect(applied[0]?.projectOrder).toEqual(["foreign"]);
    expect(applied[0]?.sidebarExcludedEnvironmentIds).toEqual([EnvironmentId.make("remote")]);
    expect(applied[0]?.sidebarProjectScopeKeys).toEqual(["local-window"]);
    expect(applied[0]?.pullRequestMergeMethod).toBe("squash");
    expect(applied[0]?.projectCollectionScope).toEqual({ kind: "unfiled" });
    expect(applied[0]?.sidebarProjectScopeKey).toBeNull();
  });

  it("keeps the later visit timestamp for each thread", () => {
    const local = makeUiState({
      threadLastVisitedAtById: {
        "thread-a": "2026-02-25T12:00:00.000Z",
        "thread-b": "2026-02-25T13:00:00.000Z",
      },
    });

    const merged = mergeForeignUiState(
      local,
      parsePersistedState({
        threadLastVisitedAtById: {
          "thread-a": "2026-02-25T14:00:00.000Z",
          "thread-b": "2026-02-25T11:00:00.000Z",
          "thread-c": "2026-02-25T10:00:00.000Z",
        },
      }),
    );

    expect(merged.threadLastVisitedAtById).toEqual({
      "thread-a": "2026-02-25T14:00:00.000Z",
      "thread-b": "2026-02-25T13:00:00.000Z",
      "thread-c": "2026-02-25T10:00:00.000Z",
    });
  });

  it("does not touch the store when the foreign write carries nothing new", () => {
    const applied: UiState[] = [];
    const local = makeUiState({
      projectExpandedById: { shared: true },
      projectOrder: ["shared"],
      threadLastVisitedAtById: { "thread-a": "2026-02-25T12:00:00.000Z" },
      projectCollectionScope: { kind: "unfiled" },
    });
    const handler = createForeignStateHandler<UiState>({
      ...foreignUiStateSync,
      snapshot: () => local,
      apply: (merged) => applied.push(merged),
    });

    expect(mergeForeignUiState(local, parsePersistedState(persistedSnapshot(local)))).toBe(local);
    handler(foreignWrite(persistedSnapshot(local)));

    expect(applied).toEqual([]);
  });
});

function persistedSnapshot(state: UiState): PersistedUiState {
  return {
    projectExpandedById: state.projectExpandedById,
    projectOrder: state.projectOrder,
    threadLastVisitedAtById: state.threadLastVisitedAtById,
    defaultAdvertisedEndpointKey: state.defaultAdvertisedEndpointKey,
    sidebarProjectScopeKey: state.sidebarProjectScopeKey,
    sidebarProjectScopeKeys: state.sidebarProjectScopeKeys,
    sidebarExcludedEnvironmentIds: state.sidebarExcludedEnvironmentIds,
    projectCollectionScope: state.projectCollectionScope,
    projectCollectionsPreferredReferenceEnvironmentId:
      state.projectCollectionsPreferredReferenceEnvironmentId,
    pullRequestMergeMethod: state.pullRequestMergeMethod,
  };
}
