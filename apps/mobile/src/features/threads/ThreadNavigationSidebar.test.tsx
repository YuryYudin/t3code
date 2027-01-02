import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { makeThreadShellFixture } from "../../test-fixtures";
import type { ProjectCollectionsView } from "../projects/useProjectCollections";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  ProjectCollectionId,
  ProjectCollectionProjectKey,
  type ProjectCollectionsDocument,
} from "@t3tools/contracts/settings";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.hoisted(() => {
  vi.stubGlobal("__DEV__", false);
});

const runtime = vi.hoisted(() => ({
  os: "android",
  projectCollections: null as ProjectCollectionsView | null,
  projects: [] as ReadonlyArray<Record<string, unknown>>,
  threads: [] as ReadonlyArray<EnvironmentThreadShell>,
  pendingTasks: [] as ReadonlyArray<Record<string, unknown>>,
  confirmDeletePendingTask: vi.fn(),
  openPendingTask: vi.fn(),
  selectedEnvironmentId: null as EnvironmentId | null,
  selectedProjectKey: null as string | null,
  setSelectedProjectKey: vi.fn(),
  savePreferences: vi.fn(),
  projectCollectionScope: { kind: "all" as const } as
    | { readonly kind: "all" }
    | { readonly kind: "unfiled" }
    | { readonly kind: "collection"; readonly collectionId: ProjectCollectionId },
}));
const atoms = vi.hoisted(() => ({
  preferences: Symbol("preferences"),
  listEnvironments: Symbol("listEnvironments"),
  snoozePresets: Symbol("snoozePresets"),
  rowPermissions: Symbol("rowPermissions"),
  steadyThreads: Symbol("steadyThreads"),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "native-activity-indicator",
  Modal: ({ children, visible }: { readonly children?: unknown; readonly visible: boolean }) =>
    visible ? children : null,
  Platform: {
    get OS() {
      return runtime.os;
    },
  },
  Pressable: "native-pressable",
  ScrollView: "native-scroll-view",
  StyleSheet: { hairlineWidth: 1, create: (styles: unknown) => styles },
  Text: "native-text",
  TextInput: "native-text-input",
  View: "native-view",
  useWindowDimensions: () => ({ width: 820, height: 1180, fontScale: 1, scale: 2 }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarInset: () => 48 }));
vi.mock("@react-navigation/elements", async () => {
  const React = await import("react");
  return { HeaderHeightContext: React.createContext(undefined) };
});
vi.mock("react-native-gesture-handler", () => ({
  Gesture: { Native: () => ({}) },
  GestureDetector: ({ children }: { readonly children?: ReactNode }) => children,
  useNativeGesture: () => ({}),
}));
vi.mock("@legendapp/list/reanimated", async () => {
  const React = await import("react");
  return {
    AnimatedLegendList: (props: Record<string, unknown>) =>
      React.createElement("legend-list", props),
  };
});
vi.mock("./threadListAnimations", () => ({ THREAD_LIST_ROW_LAYOUT: undefined }));
vi.mock("./ThreadListSelectionBar", () => ({
  useThreadListSelection: () => ({
    selectionMode: false,
    selectedThreadKeys: new Set(),
    startSelection: vi.fn(),
    toggleSelection: vi.fn(),
    selectionBar: null,
  }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: symbol) =>
    atom === atoms.preferences
      ? { _tag: "Success", value: { projectCollectionScope: runtime.projectCollectionScope } }
      : atom === atoms.listEnvironments
        ? {
            providersByEnvironmentId: new Map(),
            machineByEnvironmentId: new Map(),
            settlementEnvironmentIds: new Set(),
            snoozeEnvironmentIds: new Set(),
            pinningEnvironmentIds: new Set(),
            autoSettleOptOutEnvironmentIds: new Set(),
            pinReorderEnvironmentIds: new Set(),
            activeReorderEnvironmentIds: new Set(),
            titleRegenerationEnvironmentIds: new Set(),
          }
        : atom === atoms.rowPermissions
          ? new Map()
          : atom === atoms.steadyThreads
            ? runtime.threads
            : new Map(),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => runtime.savePreferences,
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: atoms.preferences,
  saveMobilePreferences: Symbol("saveMobilePreferences"),
}));
vi.mock("../../state/presentation", () => ({
  threadListEnvironmentsAtom: atoms.listEnvironments,
  threadListSnoozePresetsAtom: atoms.snoozePresets,
}));
vi.mock("../../state/thread-row-permissions-atom", () => ({
  threadRowPermissionsAtom: atoms.rowPermissions,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => runtime.projects,
  useNavigationThreadShells: () => runtime.threads,
  useThreadShells: () => runtime.threads,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { quietThreadShellsAtom: atoms.steadyThreads },
  searchThreadShellsAtom: atoms.steadyThreads,
  steadyNavigationThreadShellsAtom: atoms.steadyThreads,
  useThreadListOnScreen: vi.fn(),
}));
vi.mock("../../state/queries", () => ({
  useThreadSearch: (_environmentIds: unknown, query: string) => ({
    query,
    matches: [],
    isPending: false,
  }),
}));
vi.mock("../../state/thread-order", () => ({ usePendingThreadOrder: () => null }));
vi.mock("../../state/use-pending-new-tasks", () => ({
  useLaunchingThreads: (threads: ReadonlyArray<EnvironmentThreadShell>) => threads,
  usePendingNewTasks: () => runtime.pendingTasks,
}));
vi.mock("../../state/use-thread-outbox", () => ({ useQueuedThreadKeys: () => new Set() }));
vi.mock("../../state/active-new-task", () => ({ useActiveNewTask: () => null }));
vi.mock("../../state/thread-pr-demand", () => ({
  ThreadPrDemandProvider: ({ children }: { readonly children?: ReactNode }) => children,
}));
vi.mock("../../state/olderSettledShelf", () => ({
  showMoreOlderSettled: vi.fn(),
  useOlderSettledShelf: () => ({
    environments: new Map(),
    visibleCount: 0,
    pages: new Map(),
    grow: vi.fn(),
    isListed: () => true,
    unloadedCount: () => 0,
    loading: false,
    failed: false,
    retry: vi.fn(),
  }),
  useOlderSettledShelfGrowth: vi.fn(),
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceState: () => ({
    environments: [
      {
        environmentId: ENVIRONMENT_ID,
        environmentLabel: "Mac",
        isEnabled: true,
        connectionState: "connected",
      },
    ],
    state: {
      hasConnectingEnvironment: false,
      hasConnections: true,
      hasReadyEnvironment: true,
      isLoadingConnections: false,
    },
  }),
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedEnvironmentLabels: () => new Map([[ENVIRONMENT_ID, "Mac"]]),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => false,
  useAppearancePreferences: () => ({
    appearance: { baseFontSize: 16 },
    materialYouStyleLayoutActive: false,
    themeVariables: { "--color-screen": "black", "--color-foreground-muted": "gray" },
  }),
}));
vi.mock("../home/home-list-options", () => ({
  hasCustomHomeListOptions: () => false,
  PROJECT_SORT_OPTIONS: [],
  THREAD_SORT_OPTIONS: [],
  useHomeListOptions: () => ({
    options: {
      selectedEnvironmentId: runtime.selectedEnvironmentId,
      selectedProjectKey: runtime.selectedProjectKey,
      projectGroupingMode: "repository",
      projectSortOrder: "updated_at",
      threadSortOrder: "updated_at",
    },
    setSelectedEnvironmentId: vi.fn(),
    setSelectedProjectKey: runtime.setSelectedProjectKey,
    setProjectSortOrder: vi.fn(),
    setThreadSortOrder: vi.fn(),
  }),
}));
vi.mock("../home/home-route-visibility", () => ({
  useAtomValueWhileVisible: () => runtime.threads,
}));
vi.mock("./use-thread-list-shelf-preferences", () => ({
  useThreadListShelfPreferences: () => ({
    loaded: true,
    workingShelfEnabled: false,
    workingShelfExpanded: false,
    boringSidebarEnabled: false,
    collapsedProjectFolderKeys: new Set(),
    toggledGroupKeys: new Set(),
    settledShelfExpanded: false,
    snoozedShelfExpanded: false,
    toggleThreadGroup: vi.fn(),
    toggleWorkingShelf: vi.fn(),
    toggleSettledShelf: vi.fn(),
    toggleSnoozedShelf: vi.fn(),
    toggleProjectFolder: vi.fn(),
  }),
}));
vi.mock("../home/home-route-visibility", () => ({
  useAtomValueWhileVisible: () => runtime.threads,
}));
vi.mock("./useSidebarRowThreadKey", () => ({
  useSidebarRowThreadKey: (threadKey: string | null) => threadKey,
}));
vi.mock("./ThreadListSelectionBar", () => ({
  useThreadListSelection: () => ({
    selectionMode: false,
    selectedThreadKeys: new Set(),
    startSelection: vi.fn(),
    toggleSelection: vi.fn(),
    cancelSelection: vi.fn(),
    selectionBar: null,
  }),
}));
vi.mock("../home/usePendingTaskListActions", () => ({
  usePendingTaskListActions: () => ({
    openPendingTask: runtime.openPendingTask,
    confirmDeletePendingTask: runtime.confirmDeletePendingTask,
  }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabControls: () => null,
}));
vi.mock("../home/useThreadListActions", () => ({
  useThreadListActions: () => ({
    archiveThread: vi.fn(),
    confirmDeleteThread: vi.fn(),
    settleThread: vi.fn(),
    snoozeThread: vi.fn(),
    unsnoozeThread: vi.fn(),
    unsettleThread: vi.fn(),
    pinThread: vi.fn(),
    unpinThread: vi.fn(),
    moveThread: vi.fn(),
    regenerateThreadTitle: vi.fn(),
  }),
}));
vi.mock("../keyboard/hardwareKeyboardCommands", () => ({
  useHardwareKeyboardCommand: vi.fn(),
}));
vi.mock("../home/useThreadSearchHistory", () => ({
  useRememberThreadSearch: () => vi.fn(),
  useThreadSearchHistory: () => ({ queries: [], clear: vi.fn() }),
}));
vi.mock("../home/thread-swipe-actions", () => ({
  SwipeableScrollGateProvider: ({ children }: { readonly children?: unknown }) => children,
  useSwipeableScrollGate: () => ({ swipeEnabled: true, scrollGateHandlers: {} }),
}));
vi.mock("../../components/ui/Menu", async () => {
  const React = await import("react");
  return {
    Menu: (props: Record<string, unknown>) =>
      React.createElement("control-pill-menu", props, props.children as ReactNode),
  };
});
vi.mock("../../components/ui/AppText", () => ({ AppText: "native-text" }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: "native-symbol" }));
vi.mock("../../components/ProjectCollectionIcon", () => ({
  ProjectCollectionIcon: "project-collection-icon",
}));
vi.mock("../../components/CompactBrandTitle", () => ({ CompactBrandTitle: "compact-brand" }));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: "stack-options" }));
vi.mock("../../native/NativeScrollViewMarker", async () => {
  const React = await import("react");
  return {
    NativeScrollView: (props: Record<string, unknown>) =>
      React.createElement("native-scroll-view", props, props.children as ReactNode),
  };
});
vi.mock("../../native/native-glass", () => ({ NATIVE_LIQUID_GLASS_SUPPORTED: false }));
vi.mock("../../native/native-layout-metrics", () => ({
  useNativeLayoutMetrics: () => null,
  useNativeColumnLayoutMetrics: () => null,
}));
vi.mock("../../components/ui/useToolbarLayout", () => ({
  useToolbarLayout: () => ({ height: 48, paddingTop: 0, paddingBottom: 0 }),
}));
vi.mock("../home/ThreadUndoNotice", () => ({ ThreadUndoNotice: "thread-undo-notice" }));
vi.mock("../home/ProjectCollectionScopeStrip", () => ({
  ProjectCollectionScopeStrip: () => null,
}));
vi.mock("../layout/workspace/WorkspaceSidebarColumn", () => ({
  WorkspaceSidebarColumn: ({ children }: { readonly children?: ReactNode }) => children,
}));
vi.mock("../layout/workspace/WorkspaceListHeader", async () => {
  const React = await import("react");
  type Item = {
    readonly id: string;
    readonly title?: string;
    readonly selected?: boolean;
    readonly onPress?: () => void;
    readonly items?: ReadonlyArray<Item>;
  };
  const actions = (items: ReadonlyArray<Item>): ReadonlyArray<Record<string, unknown>> =>
    items.map((item) =>
      item.items
        ? { id: item.id, title: item.title ?? "", subactions: actions(item.items) }
        : {
            id: item.id,
            title: item.title ?? "",
            state: item.selected ? "on" : undefined,
          },
    );
  const nativeItems = (items: ReadonlyArray<Item>): ReadonlyArray<Record<string, unknown>> =>
    items.map((item) =>
      item.items
        ? { label: item.title ?? "", items: nativeItems(item.items) }
        : { label: item.title ?? "", onPress: item.onPress },
    );
  const findItem = (items: ReadonlyArray<Item>, id: string): Item | undefined => {
    for (const item of items) {
      if (item.id === id) return item;
      const nested = item.items ? findItem(item.items, id) : undefined;
      if (nested) return nested;
    }
    return undefined;
  };
  return {
    WorkspaceListHeader: (props: {
      readonly filter: { readonly items: ReadonlyArray<Item> };
      readonly collectionStrip?: Record<string, unknown>;
    }) =>
      React.createElement(
        React.Fragment,
        null,
        runtime.os === "ios"
          ? React.createElement("stack-options", {
              options: {
                unstable_headerRightItems: () => [
                  {
                    accessibilityLabel: "Filter threads",
                    menu: { items: nativeItems(props.filter.items) },
                  },
                ],
              },
            })
          : React.createElement("material-thread-list-toolbar", {
              filterActions: actions(props.filter.items),
              onFilterAction: ({ nativeEvent }: { nativeEvent: { event: string } }) =>
                findItem(props.filter.items, nativeEvent.event)?.onPress?.(),
            }),
        props.collectionStrip
          ? React.createElement("project-collection-scope-strip", props.collectionStrip)
          : null,
      ),
  };
});
vi.mock("../home/WorkspaceConnectionTitle", () => ({
  WorkspaceConnectionTitle: "workspace-connection-title",
  getConnectionAwareBrandHeaderOptions: () => ({}),
}));
vi.mock("./sidebar-header-actions", () => ({ SidebarHeaderActions: "sidebar-header-actions" }));
vi.mock("./sidebar-filter-button", () => ({ SidebarFilterButton: "sidebar-filter-button" }));
vi.mock("../layout/workspace/WorkspaceSidebarColumn", () => ({
  WorkspaceSidebarColumn: ({ children }: { readonly children?: unknown }) => children,
}));
vi.mock("./thread-list-items", () => ({
  renderThreadListProjectFolderRow: vi.fn(),
  ThreadListGroupHeader: "group-header",
  ThreadListPendingRow: "pending-row",
  ThreadListRow: "thread-row",
  ThreadListShowMoreRow: "show-more-row",
  ThreadListSettledShelfHeader: "settled-shelf",
  ThreadListSnoozedShelfHeader: "snoozed-shelf",
  ThreadListWorkingShelfHeader: "working-shelf",
}));
vi.mock("../projects/ProjectCollectionsSheet", async () => {
  const React = await import("react");
  return {
    ProjectCollectionsSheet: (props: Record<string, unknown>) =>
      React.createElement("project-collections-sheet", props),
  };
});
vi.mock("../projects/useProjectCollections", () => ({
  useProjectCollections: () => runtime.projectCollections,
}));

import { ThreadNavigationSidebar } from "./ThreadNavigationSidebar";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const ENVIRONMENT_ID = EnvironmentId.make("mac");
const STUDIO_ENVIRONMENT_ID = EnvironmentId.make("studio");
const WORK_ID = ProjectCollectionId.make("c65373e8-36f4-4eca-8b3a-5d8edf14c9cb");
const WORK_KEY = ProjectCollectionProjectKey.make("repository:github.com/acme/work");
const PERSONAL_KEY = ProjectCollectionProjectKey.make("repository:github.com/acme/personal");
const REMOTE_KEY = ProjectCollectionProjectKey.make("repository:github.com/acme/remote");
const project = (
  id: string,
  canonicalKey: string,
  updatedAt: string,
  environmentId = ENVIRONMENT_ID,
) => ({
  environmentId,
  id: ProjectId.make(id),
  title: id,
  workspaceRoot: `/work/${id}`,
  repositoryIdentity: {
    canonicalKey,
    locator: { source: "git-remote" as const, remoteName: "origin", remoteUrl: canonicalKey },
    rootPath: `/work/${id}`,
    displayName: id,
  },
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt,
});
const PROJECTS = [
  project("work", "github.com/acme/work", "2026-09-03T00:00:00.000Z"),
  project("personal", "github.com/acme/personal", "2026-09-01T00:00:00.000Z"),
];
const THREADS = PROJECTS.map((candidate, index) =>
  makeThreadShellFixture({
    environmentId: ENVIRONMENT_ID,
    id: ThreadId.make(`thread-${index}`),
    projectId: candidate.id,
    title: candidate.title,
    archivedAt: null,
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
  }),
);

function document(): ProjectCollectionsDocument {
  return {
    schemaVersion: 1,
    collections: [
      { id: WORK_ID, name: "Work", visual: { kind: "lucide", name: "briefcase", color: "blue" } },
    ],
    assignments: [{ projectKey: WORK_KEY, collectionId: WORK_ID }],
  };
}

function view(overrides: Partial<ProjectCollectionsView> = {}): ProjectCollectionsView {
  const source = document();
  return {
    document: source,
    confirmedDocument: source,
    optimisticDocument: null,
    rejectedCandidate: null,
    phase: "idle",
    status: { phase: "idle", savedCount: 1, eligibleCount: 1, message: null },
    referenceEnvironmentId: ENVIRONMENT_ID,
    referenceLabel: "Mac",
    eligibleEnvironmentIds: [ENVIRONMENT_ID],
    mismatchEnvironmentIds: [],
    canMutate: true,
    save: vi.fn((candidate) => ({ ok: true as const, value: candidate })),
    retry: vi.fn(),
    useThisLayoutEverywhere: vi.fn(),
    ...overrides,
  };
}

const props = {
  width: 360,
  visible: true,
  selectedThreadKey: null,
  onOpenSettings: vi.fn(),
  onOpenEnvironmentSettings: vi.fn(),
  onOpenPendingTask: runtime.openPendingTask,
  onOpenThread: vi.fn(),
  onOpenThreadPullRequests: vi.fn(),
  onNewThreadOnBranch: vi.fn(),
  onNewThreadInGroup: vi.fn(),
  onNewThreadInProject: vi.fn(),
  onSearchQueryChange: vi.fn(),
  onSelectThread: vi.fn(),
  onRequestVisibility: vi.fn(),
  onStartNewProject: vi.fn(),
  searchQuery: "",
};

let renderer: ReactTestRenderer | undefined;

// Android routes the list filter menu through the Material toolbar; every other
// platform keeps it on the control pill. Both carry the same action list.
function filterMenu(): { readonly props: ReactTestInstance["props"] } {
  const toolbar = renderer!.root.findAllByType("material-thread-list-toolbar" as never)[0];
  if (toolbar !== undefined) {
    return {
      props: { actions: toolbar.props.filterActions, onPressAction: toolbar.props.onFilterAction },
    };
  }
  return renderer!.root.findByType("control-pill-menu" as never);
}

interface NativeMenuItem {
  readonly label: string;
  readonly state?: "on" | "off";
  readonly items?: ReadonlyArray<NativeMenuItem>;
  readonly onPress?: () => void;
}

function filterMenuItems(): ReadonlyArray<NativeMenuItem> {
  const headerItems = renderer!.root
    .findByType("stack-options" as never)
    .props.options.unstable_headerRightItems() as ReadonlyArray<{
    readonly accessibilityLabel: string;
    readonly menu?: { readonly items: ReadonlyArray<NativeMenuItem> };
  }>;
  return headerItems.find((item) => item.accessibilityLabel === "Filter threads")!.menu!.items;
}

function findMenuItem(
  items: ReadonlyArray<NativeMenuItem>,
  label: string,
): NativeMenuItem | undefined {
  for (const item of items) {
    if (item.label === label) return item;
    const nested = item.items === undefined ? undefined : findMenuItem(item.items, label);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function visibleThreadTitles(): string[] {
  return renderer!.root
    .findByType("legend-list" as never)
    .props.data.filter((item: { type: string }) => item.type === "list-thread")
    .map((item: { item: { thread: { title: string } } }) => item.item.thread.title);
}

beforeEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  runtime.os = "android";
  runtime.savePreferences.mockReset();
  runtime.projectCollectionScope = { kind: "all" };
  runtime.selectedEnvironmentId = null;
  runtime.selectedProjectKey = null;
  runtime.setSelectedProjectKey.mockReset();
  runtime.projects = PROJECTS;
  runtime.threads = THREADS;
  runtime.pendingTasks = [];
  runtime.confirmDeletePendingTask.mockReset();
  runtime.openPendingTask.mockReset();
  props.onStartNewProject.mockReset();
  runtime.projectCollections = view();
});

describe("ThreadNavigationSidebar project collections", () => {
  it("exposes collection scopes from the native iOS workspace header", () => {
    runtime.os = "ios";
    act(() => {
      renderer = create(<ThreadNavigationSidebar {...props} />);
    });

    const work = findMenuItem(filterMenuItems(), "Work (1)");

    expect(work).toBeDefined();
    act(() => work!.onPress?.());
    expect(runtime.savePreferences).toHaveBeenCalledWith({
      projectCollectionScope: { kind: "collection", collectionId: WORK_ID },
    });
  });

  it("persists collection scope, filters the flat tablet list, and composes the organizer", () => {
    act(() => {
      renderer = create(<ThreadNavigationSidebar {...props} />);
    });
    const menu = filterMenu();
    const collectionMenu = menu.props.actions.find(
      (action: { id: string }) => action.id === "collections",
    );
    expect(collectionMenu.subactions.map((action: { title: string }) => action.title)).toEqual([
      "All projects (2)",
      "Work (1)",
      "Unfiled (1)",
    ]);

    act(() =>
      menu.props.onPressAction({
        nativeEvent: { event: `collection:collection:${WORK_ID}` },
      }),
    );
    expect(runtime.savePreferences).toHaveBeenCalledWith({
      projectCollectionScope: { kind: "collection", collectionId: WORK_ID },
    });
    expect(visibleThreadTitles()).toEqual(["work"]);

    act(() =>
      renderer!.root
        .findByType("project-collection-scope-strip" as never)
        .props.onStartNewProject(),
    );
    expect(props.onStartNewProject).toHaveBeenCalledOnce();
    act(() => menu.props.onPressAction({ nativeEvent: { event: "manage-collections" } }));
    expect(renderer!.root.findByType("project-collections-sheet" as never).props.projects).toEqual([
      { projectKey: WORK_KEY, label: "work", workspaceCount: 1 },
      { projectKey: PERSONAL_KEY, label: "personal", workspaceCount: 1 },
    ]);
  });

  it("keeps New project but removes collection mutation actions for old-only state", () => {
    runtime.projectCollections = view({
      document: null,
      confirmedDocument: null,
      referenceEnvironmentId: null,
      referenceLabel: null,
      eligibleEnvironmentIds: [],
      canMutate: false,
    });
    act(() => {
      renderer = create(<ThreadNavigationSidebar {...props} />);
    });
    const actions = filterMenu().props.actions;
    expect(actions.some((action: { id: string }) => action.id === "collections")).toBe(false);
    expect(actions.some((action: { id: string }) => action.id === "manage-collections")).toBe(
      false,
    );
    act(() =>
      renderer!.root
        .findByType("project-collection-scope-strip" as never)
        .props.onStartNewProject(),
    );
    expect(props.onStartNewProject).toHaveBeenCalledOnce();
    expect(renderer!.root.findAllByType("project-collections-sheet" as never)).toEqual([]);
  });

  it("preserves a stored collection scope while the authoritative document loads", () => {
    runtime.projectCollectionScope = { kind: "collection", collectionId: WORK_ID };
    runtime.projectCollections = view({
      document: null,
      confirmedDocument: null,
      referenceEnvironmentId: null,
      referenceLabel: null,
      eligibleEnvironmentIds: [],
      canMutate: false,
    });
    act(() => {
      renderer = create(<ThreadNavigationSidebar {...props} />);
    });

    expect(runtime.savePreferences).not.toHaveBeenCalled();

    runtime.projectCollections = view();
    act(() => renderer!.update(<ThreadNavigationSidebar {...props} />));

    expect(runtime.savePreferences).not.toHaveBeenCalled();
    const actions = filterMenu().props.actions;
    const collectionMenu = actions.find((action: { id: string }) => action.id === "collections");
    expect(
      collectionMenu.subactions.find(
        (action: { id: string }) => action.id === `collection:collection:${WORK_ID}`,
      ).state,
    ).toBe("on");
    expect(visibleThreadTitles()).toEqual(["work"]);
  });

  it("combines an environment with collection and project filters while keeping organizer rows global", () => {
    const remoteProject = project(
      "remote",
      "github.com/acme/remote",
      "2026-09-04T00:00:00.000Z",
      STUDIO_ENVIRONMENT_ID,
    );
    runtime.projects = [...PROJECTS, remoteProject];
    runtime.threads = [
      ...THREADS,
      makeThreadShellFixture({
        environmentId: remoteProject.environmentId,
        id: ThreadId.make("thread-remote"),
        projectId: remoteProject.id,
        title: remoteProject.title,
        archivedAt: null,
        createdAt: remoteProject.createdAt,
        updatedAt: remoteProject.updatedAt,
      }),
    ];
    runtime.selectedEnvironmentId = ENVIRONMENT_ID;
    runtime.projectCollectionScope = { kind: "collection", collectionId: WORK_ID };

    act(() => {
      renderer = create(<ThreadNavigationSidebar {...props} />);
    });

    const menu = filterMenu();
    const projectMenu = menu.props.actions.find(
      (action: { id: string }) => action.id === "project",
    );
    expect(projectMenu.subactions.map((action: { title: string }) => action.title)).toEqual([
      "All projects",
      "work",
      "personal",
    ]);
    expect(visibleThreadTitles()).toEqual(["work"]);

    act(() => menu.props.onPressAction({ nativeEvent: { event: `project:${PERSONAL_KEY}` } }));
    expect(runtime.savePreferences).toHaveBeenLastCalledWith({
      projectCollectionScope: { kind: "project", projectKey: PERSONAL_KEY },
    });
    expect(visibleThreadTitles()).toEqual(["personal"]);

    act(() => menu.props.onPressAction({ nativeEvent: { event: "manage-collections" } }));
    expect(renderer!.root.findByType("project-collections-sheet" as never).props.projects).toEqual([
      { projectKey: REMOTE_KEY, label: "remote", workspaceCount: 1 },
      { projectKey: WORK_KEY, label: "work", workspaceCount: 1 },
      { projectKey: PERSONAL_KEY, label: "personal", workspaceCount: 1 },
    ]);
  });

  it("keeps an unknown offline queued task visible and deletable in v2 Unfiled", () => {
    const projectId = ProjectId.make("offline-unknown");
    const creation = {
      projectId,
      workspaceMode: "worktree" as const,
      branch: null,
      worktreePath: null,
    };
    const unknownPendingTask = {
      kind: "pending",
      key: "pending-task:offline-unknown",
      environmentId: ENVIRONMENT_ID,
      projectId,
      projectTitle: undefined,
      projectCwd: undefined,
      branch: null,
      title: "Offline unknown task",
      createdAt: "2026-09-04T00:00:00.000Z",
      message: {
        environmentId: ENVIRONMENT_ID,
        threadId: ThreadId.make("thread-offline-unknown"),
        messageId: MessageId.make("offline-unknown"),
        commandId: CommandId.make("command-offline-unknown"),
        text: "Offline unknown task",
        attachments: [],
        createdAt: "2026-09-04T00:00:00.000Z",
        creation,
      },
      creation,
    };
    runtime.pendingTasks = [unknownPendingTask];
    runtime.projectCollectionScope = { kind: "unfiled" };

    act(() => {
      renderer = create(<ThreadNavigationSidebar {...props} />);
    });

    const list = renderer!.root.findByType("legend-list" as never);
    const pendingItem = list.props.data.find(
      (item: { type: string }) => item.type === "list-pending",
    );
    expect(pendingItem?.pendingTask).toBe(unknownPendingTask);

    const pendingRow = list.props.renderItem({ item: pendingItem }).props.children[0];
    act(() => pendingRow.props.onDeletePendingTask(unknownPendingTask));
    expect(runtime.confirmDeletePendingTask).toHaveBeenCalledWith(unknownPendingTask);
  });
});
