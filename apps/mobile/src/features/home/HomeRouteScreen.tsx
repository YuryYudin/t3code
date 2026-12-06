import { resolveScratchProjectScopeKey } from "@t3tools/client-runtime/state/project-grouping";
import { uuidv4 } from "../../lib/uuid";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { DEFAULT_PROJECT_COLLECTIONS_DOCUMENT } from "@t3tools/contracts";
import type { ProjectCollectionScope } from "@t3tools/client-runtime/state/project-collections";
import { AsyncResult } from "effect/reactivity";
import { use, useCallback, useEffect, useMemo, useState } from "react";
import { Modal, Platform } from "react-native";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useThreadSearchHistory } from "./useThreadSearchHistory";

import { useProjects } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import {
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useLaunchingThreads, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { useWorkspaceState } from "../../state/workspace";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { AndroidHomeFabLayout } from "./AndroidHomeFab";
import { HomeScreen } from "./HomeScreen";
import { useHomeListOptions } from "./home-list-options";
import {
  runWhenHomeCovered,
  useAtomValueWhileVisible,
  useHomeRouteVisible,
} from "./home-route-visibility";
import {
  buildMobileProjectCollectionsModel,
  mobileProjectCollectionScopeKey,
} from "./mobileProjectCollections";
import { ProjectCollectionsSheet } from "../projects/ProjectCollectionsSheet";
import { useProjectCollections } from "../projects/useProjectCollections";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";

export function HomeRouteScreen() {
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout } = useAdaptiveWorkspaceLayout();
  return layout.usesSplitView && nativePrimaryColumn === null ? (
    <SplitHomeRouteScreen />
  ) : (
    <CompactHomeRouteScreen />
  );
}

function SplitHomeRouteScreen() {
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const { state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();
  return (
    <WorkspaceListEmptyDetail
      hasConnections={catalogState.hasConnections}
      onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
      onStartNewTask={startNewTask}
    />
  );
}

function CompactHomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const searchQuery =
    Platform.OS === "android" ? primarySidebarSearchQuery : (threadsTab?.query ?? localSearchQuery);
  // From the query, not its setters, which the native search bar and recents bypass. Results
  // read live rows, so the held list is off screen and catches up meanwhile.
  const searching = searchQuery.trim().length > 0;
  useThreadListOnScreen(visible && !searching);
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(
      searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
      visible,
    ),
  );
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabControls();
  const [noticeClearance, setNoticeClearance] = useState(0);
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  const { remember: rememberQuery } = useThreadSearchHistory(setSearchQuery);
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    rememberQuery(searchQuery);
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    selectDetail({ name: "Thread", params });
  };
  const handleSelectThread = (thread: EnvironmentThreadShell) =>
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
  const [projectCollectionsOpen, setProjectCollectionsOpen] = useState(false);
  const [scopeOverride, setScopeOverride] = useState<ProjectCollectionScope | null>(null);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const projectCollections = useProjectCollections();
  const handleNewThreadOnBranch = useCallback(
    (thread: EnvironmentThreadShell) => {
      selectThreadRoute({
        draft: {
          requestId: uuidv4(),
          environmentId: String(thread.environmentId),
          projectId: String(thread.projectId),
          branch: thread.branch,
          worktreePath: thread.worktreePath,
        },
      });
    },
    [selectThreadRoute],
  );

  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
    unsettleThread,
  } = useThreadListActions();
  const pendingTasks = usePendingNewTasks();
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const environments = useMemo(
    () => homeListFilterEnvironments(workspaceEnvironments),
    [workspaceEnvironments],
  );
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey: setHomeSelectedProjectKey,
  } = useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const storedProjectCollectionScope = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.projectCollectionScope ?? ({ kind: "all" } as const))
    : ({ kind: "all" } as const);
  const requestedProjectCollectionScope = scopeOverride ?? storedProjectCollectionScope;
  const resolvedProjectCollectionScope = useMemo<ProjectCollectionScope>(() => {
    if (requestedProjectCollectionScope.kind !== "project") {
      return requestedProjectCollectionScope;
    }
    return {
      kind: "project",
      projectKey:
        resolveScratchProjectScopeKey(requestedProjectCollectionScope.projectKey, projects, {
          sidebarProjectGroupingMode: listOptions.projectGroupingMode,
          sidebarProjectGroupingOverrides: {},
        }) ?? requestedProjectCollectionScope.projectKey,
    };
  }, [listOptions.projectGroupingMode, projects, requestedProjectCollectionScope]);
  const projectCollectionModel = useMemo(
    () =>
      buildMobileProjectCollectionsModel({
        projects,
        threads,
        pendingTasks,
        environmentId: selectedEnvironmentId,
        projectGroupingMode: listOptions.projectGroupingMode,
        projectSortOrder: listOptions.projectSortOrder,
        document: projectCollections.document ?? DEFAULT_PROJECT_COLLECTIONS_DOCUMENT,
        scope: resolvedProjectCollectionScope,
        resolve: m,
      }),
    [
      listOptions.projectGroupingMode,
      listOptions.projectSortOrder,
      pendingTasks,
      projectCollections.document,
      projects,
      resolvedProjectCollectionScope,
      selectedEnvironmentId,
      threads,
      m,
    ],
  );
  const selectedProjectKey =
    projectCollectionModel.activeScope.kind === "project"
      ? projectCollectionModel.activeScope.projectKey
      : null;
  const projectFilterOptions = useMemo(
    () =>
      projectCollectionModel.projectChoices.map((project) => ({
        key: project.projectKey,
        label: project.label,
      })),
    [projectCollectionModel.projectChoices],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles the persisted collection scope with the new-task project filter
  useEffect(() => {
    const activeProjectKey =
      projectCollectionModel.activeScope.kind === "project"
        ? projectCollectionModel.activeScope.projectKey
        : null;
    if (
      AsyncResult.isSuccess(preferencesResult) &&
      listOptions.selectedProjectKey !== activeProjectKey
    ) {
      setHomeSelectedProjectKey(activeProjectKey);
    }
    if (projectCollections.document === null) return;
    if (
      mobileProjectCollectionScopeKey(requestedProjectCollectionScope) !==
      mobileProjectCollectionScopeKey(projectCollectionModel.activeScope)
    ) {
      // oxlint-disable-next-line react/set-state-in-effect -- the authoritative document invalidated the optimistic scope
      setScopeOverride(projectCollectionModel.activeScope);
      if (AsyncResult.isSuccess(preferencesResult)) {
        void savePreferences({ projectCollectionScope: projectCollectionModel.activeScope });
      }
    }
  }, [
    preferencesResult,
    listOptions.selectedProjectKey,
    projectCollectionModel.activeScope,
    projectCollections.document,
    savePreferences,
    setHomeSelectedProjectKey,
    requestedProjectCollectionScope,
  ]);
  const setProjectCollectionScope = useCallback(
    (scope: ProjectCollectionScope) => {
      setScopeOverride(scope);
      setHomeSelectedProjectKey(scope.kind === "project" ? scope.projectKey : null);
      void savePreferences({ projectCollectionScope: scope });
    },
    [savePreferences, setHomeSelectedProjectKey],
  );
  const setSelectedProjectKey = useCallback(
    (projectKey: string | null) => {
      setProjectCollectionScope(
        projectKey === null ? { kind: "all" } : { kind: "project", projectKey },
      );
    },
    [setProjectCollectionScope],
  );
  return (
    <AndroidHomeFabLayout onStartNewTask={startNewTask}>
      <>
        <WorkspaceListHeader
          accessibilityLabel={gt`T3 Code, Threads`}
          onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
          search={{
            value: searchQuery,
            onChangeText: setSearchQuery,
            placeholder: gt({ context: "search field placeholder" })`Search`,
            accessibilityLabel: gt`Search threads`,
          }}
          filter={{
            customized:
              selectedEnvironmentId !== null || projectCollectionModel.activeScope.kind !== "all",
            items: buildHomeListFilterMenuItems(
              {
                environments,
                projects: projectFilterOptions,
                selectedEnvironmentId,
                selectedProjectKey,
                projectCollectionScope: projectCollectionModel.activeScope,
                projectCollectionScopeOptions: projectCollectionModel.scopeOptions,
                projectCollectionsAvailable: projectCollections.document !== null,
                canManageProjectCollections: projectCollections.document !== null,
                onEnvironmentChange: setSelectedEnvironmentId,
                onProjectChange: setSelectedProjectKey,
                onProjectCollectionScopeChange: setProjectCollectionScope,
                onManageProjectCollections: () => setProjectCollectionsOpen(true),
              },
              m,
            ),
          }}
          collectionStrip={{
            projectCollectionScope: projectCollectionModel.activeScope,
            projectCollectionScopeOptions: projectCollectionModel.scopeOptions,
            projectCollectionsAvailable: projectCollections.document !== null,
            canManageProjectCollections: projectCollections.document !== null,
            onProjectCollectionScopeChange: setProjectCollectionScope,
            onManageProjectCollections: () => setProjectCollectionsOpen(true),
            onStartNewProject: () => navigation.navigate("AddProject"),
          }}
        />

        <HomeScreen
          catalogState={catalogState}
          environments={environments}
          onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
          onArchiveThread={archiveThread}
          onDeleteThread={confirmDeleteThread}
          onSettleThread={settleThread}
          onSnoozeThread={snoozeThread}
          onUnsnoozeThread={unsnoozeThread}
          onUnsettleThread={unsettleThread}
          onPinThread={pinThread}
          onUnpinThread={unpinThread}
          onSetThreadAutoSettle={setThreadAutoSettle}
          onMoveThread={moveThread}
          onRenameThread={renameThread}
          onRegenerateThreadTitle={regenerateThreadTitle}
          onEnvironmentChange={setSelectedEnvironmentId}
          onProjectChange={setSelectedProjectKey}
          onOpenSettings={() => selectTab("settings")}
          onSearchQueryChange={setSearchQuery}
          onSelectThread={handleSelectThread}
          onSelectPendingTask={openPendingTask}
          onDeletePendingTask={confirmDeletePendingTask}
          onNewThreadOnBranch={handleNewThreadOnBranch}
          onNewThreadInProject={(project) => {
            selectThreadRoute({
              draft: {
                requestId: uuidv4(),
                environmentId: String(project.environmentId),
                projectId: String(project.id),
                title: project.title,
              },
            });
          }}
          onStartNewTask={startNewTask}
          pendingTasks={projectCollectionModel.visiblePendingTasks}
          projectGroupingMode={listOptions.projectGroupingMode}
          projects={projectCollectionModel.visibleProjects}
          projectSortOrder={listOptions.projectSortOrder}
          scrollAnchorScopeKey={mobileProjectCollectionScopeKey(projectCollectionModel.activeScope)}
          searchQuery={searchQuery}
          selectedEnvironmentId={selectedEnvironmentId}
          selectedProjectKey={selectedProjectKey}
          threads={projectCollectionModel.visibleThreads}
          visible={visible}
          noticeClearance={noticeClearance}
        />
        <ThreadUndoNotice
          visible={visible}
          onOpenThread={selectThreadRoute}
          onClearanceChange={setNoticeClearance}
        />
        <Modal
          animationType="slide"
          onRequestClose={() => setProjectCollectionsOpen(false)}
          presentationStyle="pageSheet"
          visible={projectCollectionsOpen && projectCollections.document !== null}
        >
          <ProjectCollectionsSheet
            onClose={() => setProjectCollectionsOpen(false)}
            projects={projectCollectionModel.projects}
            sync={projectCollections}
          />
        </Modal>
      </>
    </AndroidHomeFabLayout>
  );
}
