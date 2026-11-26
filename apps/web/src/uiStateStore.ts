import { Debouncer } from "@tanstack/react-pacer";
import {
  EnvironmentId as EnvironmentIdSchema,
  type EnvironmentId,
} from "@t3tools/contracts/baseSchemas";
import { PullRequestMergeMethod } from "@t3tools/contracts/pullRequest";
import {
  ALL_PROJECTS_COLLECTION_SCOPE,
  type ProjectCollectionScope,
} from "@t3tools/client-runtime/state/project-collections";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import {
  createForeignStateHandler,
  subscribeStorageKey,
  type ForeignStateSync,
} from "./lib/crossWindowStorage";
import {
  publishWindowScope,
  reportWindowScope,
  readLaunchScopeParam,
  readWindowScope,
  resolveInitialProjectCollectionScope,
  sanitizePersistedProjectCollectionScope,
  writeWindowScope,
} from "./windowScope";
import { normalizeProjectPathForComparison } from "@t3tools/client-runtime/state/projects";

export const PERSISTED_STATE_KEY = "t3code:ui-state:v1";
const TAB_PROJECT_SCOPE_KEY = "t3code:sidebar-project-scope:v1";
const isEnvironmentId = Schema.is(EnvironmentIdSchema);
const LEGACY_PERSISTED_STATE_KEYS = [
  "t3code:renderer-state:v8",
  "t3code:renderer-state:v7",
  "t3code:renderer-state:v6",
  "t3code:renderer-state:v5",
  "t3code:renderer-state:v4",
  "t3code:renderer-state:v3",
  "codething:renderer-state:v4",
  "codething:renderer-state:v3",
  "codething:renderer-state:v2",
  "codething:renderer-state:v1",
] as const;

export interface PersistedUiState {
  projectExpandedById?: Record<string, boolean>;
  projectOrder?: string[];
  threadLastVisitedAtById?: Record<string, string>;
  collapsedProjectCwds?: string[];
  expandedProjectCwds?: string[];
  projectOrderCwds?: string[];
  defaultAdvertisedEndpointKey?: string | null;
  sidebarProjectScopeKey?: string | null;
  projectCollectionScope?: unknown;
  projectCollectionsPreferredReferenceEnvironmentId?: string | null;
  sidebarProjectScopeKeys?: string[];
  sidebarExcludedEnvironmentIds?: string[];
  pullRequestMergeMethod?: string;
}

export interface UiProjectState {
  projectExpandedById: Record<string, boolean>;
  projectOrder: string[];
  sidebarProjectScopeKey: string | null;
  projectCollectionScope: ProjectCollectionScope;
  projectCollectionsPreferredReferenceEnvironmentId: EnvironmentId | null;
  sidebarProjectScopeKeys: string[];
  sidebarExcludedEnvironmentIds: EnvironmentId[];
}

export interface UiThreadState {
  threadLastVisitedAtById: Record<string, string>;
}

export interface UiEndpointState {
  defaultAdvertisedEndpointKey: string | null;
}

export interface UiPullRequestState {
  pullRequestMergeMethod: PullRequestMergeMethod;
}

export interface UiState
  extends UiProjectState, UiThreadState, UiEndpointState, UiPullRequestState {}

const initialState: UiState = {
  projectExpandedById: {},
  projectOrder: [],
  sidebarProjectScopeKey: null,
  projectCollectionScope: ALL_PROJECTS_COLLECTION_SCOPE,
  projectCollectionsPreferredReferenceEnvironmentId: null,
  sidebarProjectScopeKeys: [],
  sidebarExcludedEnvironmentIds: [],
  threadLastVisitedAtById: {},
  defaultAdvertisedEndpointKey: null,
  pullRequestMergeMethod: "merge",
};

const LEGACY_PROJECT_CWD_PREFERENCE_PREFIX = "legacy-project-cwd:";
const LEGACY_PROJECT_EXPANSION_DEFAULT_KEY = "legacy-project-expansion-default";
let legacyKeysCleanedUp = false;

export function legacyProjectCwdPreferenceKey(cwd: string): string {
  return `${LEGACY_PROJECT_CWD_PREFERENCE_PREFIX}${normalizeProjectPathForComparison(cwd)}`;
}

function sanitizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return [
    ...new Set(
      value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0),
    ),
  ];
}

function sanitizeBooleanRecord(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object") {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, boolean] => entry[0].length > 0 && typeof entry[1] === "boolean",
    ),
  );
}

function sanitizeOptionalKey(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isPersistedEnvironmentId(value: unknown): value is EnvironmentId {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.trim() === value &&
    isEnvironmentId(value)
  );
}

const isPullRequestMergeMethod = Schema.is(PullRequestMergeMethod);

function sanitizeTimestampRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] =>
        entry[0].length > 0 &&
        typeof entry[1] === "string" &&
        entry[1].length > 0 &&
        Number.isFinite(Date.parse(entry[1])),
    ),
  );
}

export function parsePersistedState(parsed: PersistedUiState): UiState {
  const projectExpandedById =
    parsed.projectExpandedById === undefined
      ? (() => {
          const migrated: Record<string, boolean> = {};
          const collapsedProjectCwds = sanitizeStringArray(parsed.collapsedProjectCwds);
          const expandedProjectCwds = sanitizeStringArray(parsed.expandedProjectCwds);
          for (const cwd of collapsedProjectCwds) {
            migrated[legacyProjectCwdPreferenceKey(cwd)] = false;
          }
          for (const cwd of expandedProjectCwds) {
            migrated[legacyProjectCwdPreferenceKey(cwd)] = true;
          }
          if (!Array.isArray(parsed.collapsedProjectCwds) && expandedProjectCwds.length > 0) {
            migrated[LEGACY_PROJECT_EXPANSION_DEFAULT_KEY] = false;
          }
          return migrated;
        })()
      : sanitizeBooleanRecord(parsed.projectExpandedById);
  const projectOrder =
    parsed.projectOrder === undefined
      ? sanitizeStringArray(parsed.projectOrderCwds).map(legacyProjectCwdPreferenceKey)
      : sanitizeStringArray(parsed.projectOrder);
  const sidebarProjectScopeKey = sanitizeOptionalKey(parsed.sidebarProjectScopeKey);
  const projectCollectionScope =
    parsed.projectCollectionScope === undefined
      ? sidebarProjectScopeKey === null
        ? ALL_PROJECTS_COLLECTION_SCOPE
        : { kind: "project" as const, projectKey: sidebarProjectScopeKey }
      : sanitizePersistedProjectCollectionScope(parsed.projectCollectionScope);

  return {
    projectExpandedById,
    projectOrder,
    threadLastVisitedAtById: sanitizeTimestampRecord(parsed.threadLastVisitedAtById),
    defaultAdvertisedEndpointKey: sanitizeOptionalKey(parsed.defaultAdvertisedEndpointKey),
    sidebarExcludedEnvironmentIds: sanitizeStringArray(parsed.sidebarExcludedEnvironmentIds).filter(
      isEnvironmentId,
    ),
    sidebarProjectScopeKey:
      projectCollectionScope.kind === "project" ? projectCollectionScope.projectKey : null,
    projectCollectionScope,
    projectCollectionsPreferredReferenceEnvironmentId: isPersistedEnvironmentId(
      parsed.projectCollectionsPreferredReferenceEnvironmentId,
    )
      ? parsed.projectCollectionsPreferredReferenceEnvironmentId
      : null,
    sidebarProjectScopeKeys: sanitizeStringArray(
      parsed.sidebarProjectScopeKeys ?? [parsed.sidebarProjectScopeKey],
    ),
    pullRequestMergeMethod: isPullRequestMergeMethod(parsed.pullRequestMergeMethod)
      ? parsed.pullRequestMergeMethod
      : initialState.pullRequestMergeMethod,
  };
}

function decodePersistedState(raw: string): UiState {
  try {
    return parsePersistedState(JSON.parse(raw) as PersistedUiState);
  } catch {
    return initialState;
  }
}

function readPersistedState(): UiState | null {
  if (typeof window === "undefined") {
    return initialState;
  }
  try {
    const raw = window.localStorage.getItem(PERSISTED_STATE_KEY);
    if (!raw) {
      for (const legacyKey of LEGACY_PERSISTED_STATE_KEYS) {
        const legacyRaw = window.localStorage.getItem(legacyKey);
        if (!legacyRaw) {
          continue;
        }
        return decodePersistedState(legacyRaw);
      }
      return initialState;
    }
    return decodePersistedState(raw);
  } catch {
    return null;
  }
}

function writeTabProjectScope(projectKeys: readonly string[]): void {
  try {
    window.sessionStorage.setItem(TAB_PROJECT_SCOPE_KEY, JSON.stringify(projectKeys));
  } catch {}
}

/**
 * Per-window scope beats the shared localStorage default: this window's own
 * sessionStorage memory wins (so a reload keeps what the user picked), then
 * the `?scope=` a desktop window was launched with, then the last scope any
 * window selected.
 */
export function applyInitialWindowScope(
  state: UiState,
  input: {
    readonly launch: ProjectCollectionScope | null;
    readonly session: ProjectCollectionScope | null;
  },
): UiState {
  return setProjectCollectionScope(
    state,
    resolveInitialProjectCollectionScope({
      launch: input.launch,
      session: input.session,
      persisted: state.projectCollectionScope,
    }),
  );
}

function hydrateInitialState(): UiState {
  const persisted = readPersistedState() ?? initialState;
  if (typeof window === "undefined") {
    return persisted;
  }
  const launch = readLaunchScopeParam(window.location?.search);
  const session = readWindowScope();
  if (session === null && launch !== null) {
    // The launch URL is consumed once; from here the window owns its scope.
    writeWindowScope(launch);
  }
  let hydrated = applyInitialWindowScope(persisted, { launch, session });
  // The independent multi-project filter is also per-window. Its shared copy
  // seeds a new tab or app window, while sessionStorage keeps reloads local.
  try {
    const raw = window.sessionStorage.getItem(TAB_PROJECT_SCOPE_KEY);
    if (raw !== null) {
      hydrated = {
        ...hydrated,
        sidebarProjectScopeKeys: sanitizeStringArray(JSON.parse(raw)),
      };
    } else {
      writeTabProjectScope(hydrated.sidebarProjectScopeKeys);
    }
  } catch {}
  // A new window's scope comes from here rather than from a choice, so nothing else reports it.
  reportWindowScope(hydrated.projectCollectionScope);
  return hydrated;
}

export function persistState(state: UiState): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    window.localStorage.setItem(
      PERSISTED_STATE_KEY,
      JSON.stringify({
        projectExpandedById: state.projectExpandedById,
        projectOrder: state.projectOrder,
        threadLastVisitedAtById: state.threadLastVisitedAtById,
        defaultAdvertisedEndpointKey: state.defaultAdvertisedEndpointKey,
        sidebarProjectScopeKeys: state.sidebarProjectScopeKeys,
        sidebarExcludedEnvironmentIds: state.sidebarExcludedEnvironmentIds,
        // Older clients read only this field.
        sidebarProjectScopeKey:
          state.projectCollectionScope.kind === "project"
            ? state.projectCollectionScope.projectKey
            : state.sidebarProjectScopeKeys.length === 1
              ? (state.sidebarProjectScopeKeys[0] ?? null)
              : null,
        projectCollectionScope: state.projectCollectionScope,
        projectCollectionsPreferredReferenceEnvironmentId:
          state.projectCollectionsPreferredReferenceEnvironmentId,
        pullRequestMergeMethod: state.pullRequestMergeMethod,
      } satisfies PersistedUiState),
    );
  } catch {
    return false;
  }
  if (!legacyKeysCleanedUp) {
    try {
      legacyKeysCleanedUp = true;
      for (const legacyKey of LEGACY_PERSISTED_STATE_KEYS) {
        window.localStorage.removeItem(legacyKey);
      }
    } catch {}
  }
  return true;
}

function advancesVisit(previous: string | undefined, visitedAt: string): boolean {
  const visitedAtMs = Date.parse(visitedAt);
  const previousMs = previous ? Date.parse(previous) : NaN;
  return Number.isFinite(visitedAtMs) && (!Number.isFinite(previousMs) || visitedAtMs > previousMs);
}

export function markThreadVisited(state: UiState, threadId: string, visitedAt: string): UiState {
  if (!advancesVisit(state.threadLastVisitedAtById[threadId], visitedAt)) {
    return state;
  }
  return {
    ...state,
    threadLastVisitedAtById: {
      ...state.threadLastVisitedAtById,
      [threadId]: visitedAt,
    },
  };
}

export function markThreadUnread(
  state: UiState,
  threadId: string,
  latestTurnCompletedAt: string | null | undefined,
): UiState {
  if (!latestTurnCompletedAt) {
    return state;
  }
  const latestTurnCompletedAtMs = Date.parse(latestTurnCompletedAt);
  if (Number.isNaN(latestTurnCompletedAtMs)) {
    return state;
  }
  const unreadVisitedAt = new Date(latestTurnCompletedAtMs - 1).toISOString();
  if (state.threadLastVisitedAtById[threadId] === unreadVisitedAt) {
    return state;
  }
  return {
    ...state,
    threadLastVisitedAtById: {
      ...state.threadLastVisitedAtById,
      [threadId]: unreadVisitedAt,
    },
  };
}

export function setDefaultAdvertisedEndpointKey(state: UiState, key: string | null): UiState {
  const nextKey = key && key.length > 0 ? key : null;
  if (state.defaultAdvertisedEndpointKey === nextKey) {
    return state;
  }
  return {
    ...state,
    defaultAdvertisedEndpointKey: nextKey,
  };
}

export function setSidebarProjectScopeKey(state: UiState, projectKey: string | null): UiState {
  const nextKey = sanitizeOptionalKey(projectKey);
  return setProjectCollectionScope(
    state,
    nextKey === null ? ALL_PROJECTS_COLLECTION_SCOPE : { kind: "project", projectKey: nextKey },
  );
}

function setSidebarProjectScopeKeys(state: UiState, projectKeys: readonly string[]): UiState {
  const nextKeys = sanitizeStringArray(projectKeys);
  const projectCollectionScope: ProjectCollectionScope =
    nextKeys.length === 1
      ? { kind: "project", projectKey: nextKeys[0]! }
      : ALL_PROJECTS_COLLECTION_SCOPE;
  const sidebarProjectScopeKey = nextKeys.length === 1 ? nextKeys[0]! : null;
  if (
    nextKeys.length === state.sidebarProjectScopeKeys.length &&
    nextKeys.every((key, index) => key === state.sidebarProjectScopeKeys[index]) &&
    state.sidebarProjectScopeKey === sidebarProjectScopeKey &&
    projectCollectionScopesEqual(state.projectCollectionScope, projectCollectionScope)
  ) {
    return state;
  }
  return {
    ...state,
    sidebarProjectScopeKey,
    projectCollectionScope,
    sidebarProjectScopeKeys: nextKeys,
  };
}

function projectCollectionScopesEqual(
  left: ProjectCollectionScope,
  right: ProjectCollectionScope,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "collection" && right.kind === "collection") {
    return left.collectionId === right.collectionId;
  }
  if (left.kind === "project" && right.kind === "project") {
    return left.projectKey === right.projectKey;
  }
  return true;
}

export function setProjectCollectionScope(
  state: UiState,
  projectCollectionScope: ProjectCollectionScope,
): UiState {
  const sidebarProjectScopeKey =
    projectCollectionScope.kind === "project" ? projectCollectionScope.projectKey : null;
  const sidebarProjectScopeKeys = sidebarProjectScopeKey === null ? [] : [sidebarProjectScopeKey];
  if (
    projectCollectionScopesEqual(state.projectCollectionScope, projectCollectionScope) &&
    state.sidebarProjectScopeKey === sidebarProjectScopeKey &&
    sidebarProjectScopeKeys.length === state.sidebarProjectScopeKeys.length &&
    sidebarProjectScopeKeys.every((key, index) => key === state.sidebarProjectScopeKeys[index])
  ) {
    return state;
  }
  return {
    ...state,
    sidebarProjectScopeKey,
    sidebarProjectScopeKeys,
    projectCollectionScope,
  };
}

export function setProjectCollectionsPreferredReferenceEnvironmentId(
  state: UiState,
  projectCollectionsPreferredReferenceEnvironmentId: EnvironmentId | null,
): UiState {
  if (
    state.projectCollectionsPreferredReferenceEnvironmentId ===
    projectCollectionsPreferredReferenceEnvironmentId
  ) {
    return state;
  }
  return { ...state, projectCollectionsPreferredReferenceEnvironmentId };
}

function setPullRequestMergeMethod(state: UiState, method: PullRequestMergeMethod): UiState {
  return state.pullRequestMergeMethod === method
    ? state
    : { ...state, pullRequestMergeMethod: method };
}

export function resolveProjectExpanded(
  projectExpandedById: Readonly<Record<string, boolean>>,
  preferenceKeys: readonly string[],
): boolean {
  for (const key of preferenceKeys) {
    const expanded = projectExpandedById[key];
    if (expanded !== undefined) {
      return expanded;
    }
  }
  return projectExpandedById[LEGACY_PROJECT_EXPANSION_DEFAULT_KEY] ?? true;
}

function setProjectExpanded(
  state: UiState,
  projectIds: string | readonly string[],
  expanded: boolean,
): UiState {
  const ids = typeof projectIds === "string" ? [projectIds] : projectIds;
  const nextEntries = ids.filter((projectId) => state.projectExpandedById[projectId] !== expanded);
  if (nextEntries.length === 0) {
    return state;
  }
  const projectExpandedById = { ...state.projectExpandedById };
  for (const projectId of nextEntries) {
    projectExpandedById[projectId] = expanded;
  }
  return {
    ...state,
    projectExpandedById,
  };
}

type ProjectOrderGroup = {
  readonly memberProjects: ReadonlyArray<{
    readonly physicalProjectKey: string;
    readonly workspaceRoot: string;
  }>;
};

export function reorderProjects(
  state: UiState,
  groups: readonly ProjectOrderGroup[],
  from: number,
  to: number,
): UiState {
  const dragged = groups[from];
  if (from === to || !dragged || !groups[to]) return state;
  const members = groups
    .toSpliced(from, 1)
    .toSpliced(to, 0, dragged)
    .flatMap((group) => group.memberProjects);
  const ordered = members.map((member) => member.physicalProjectKey);
  // Upgrade only paths we can resolve. Offline projects keep their saved slots.
  const byPath = new Map(
    members.map((member) => [
      legacyProjectCwdPreferenceKey(member.workspaceRoot),
      member.physicalProjectKey,
    ]),
  );
  const saved = new Set(state.projectOrder.map((key) => byPath.get(key) ?? key));
  const loaded = new Set(ordered);
  let index = 0;
  const projectOrder = Array.from(saved, (key) => (loaded.has(key) ? ordered[index++]! : key));
  return { ...state, projectOrder: projectOrder.concat(ordered.slice(index)) };
}

interface UiStateStore extends UiState {
  markThreadVisited: (threadId: string, visitedAt: string) => void;
  markThreadUnread: (threadId: string, latestTurnCompletedAt: string | null | undefined) => void;
  setDefaultAdvertisedEndpointKey: (key: string | null) => void;
  setSidebarProjectScopeKey: (projectKey: string | null) => void;
  setProjectCollectionScope: (scope: ProjectCollectionScope) => void;
  setProjectCollectionsPreferredReferenceEnvironmentId: (
    environmentId: EnvironmentId | null,
  ) => void;
  setSidebarProjectScopeKeys: (projectKeys: readonly string[]) => void;
  setPullRequestMergeMethod: (method: PullRequestMergeMethod) => void;
  setProjectExpanded: (projectIds: string | readonly string[], expanded: boolean) => void;
  reorderProjects: (groups: readonly ProjectOrderGroup[], from: number, to: number) => void;
}

// Keep only the latest local edit per key until a successful write. Other tabs
// can change the stored snapshot at any point during the debounce.
const pendingVisits = new Map<string, "visit" | "unread">();
let pendingPreferences: Partial<UiState> = {};

const debouncedPersistState = new Debouncer(
  (state: UiState) => {
    const latest = readPersistedState();
    if (!latest) return;
    const threadLastVisitedAtById = { ...latest.threadLastVisitedAtById };
    for (const [threadId, action] of pendingVisits) {
      const visitedAt = state.threadLastVisitedAtById[threadId]!;
      if (action === "unread" || advancesVisit(threadLastVisitedAtById[threadId], visitedAt)) {
        threadLastVisitedAtById[threadId] = visitedAt;
      }
    }
    const merged = {
      ...latest,
      ...pendingPreferences,
      threadLastVisitedAtById,
      projectExpandedById: {
        ...latest.projectExpandedById,
        ...pendingPreferences.projectExpandedById,
      },
    };
    if (persistState(merged)) {
      pendingPreferences = {};
      pendingVisits.clear();
    }
  },
  { wait: 500 },
);

export const useUiStateStore = create<UiStateStore>((set) => ({
  ...hydrateInitialState(),
  markThreadVisited: (threadId, visitedAt) =>
    set((state) => {
      const next = markThreadVisited(state, threadId, visitedAt);
      if (next !== state) pendingVisits.set(threadId, "visit");
      return next;
    }),
  markThreadUnread: (threadId, latestTurnCompletedAt) =>
    set((state) => {
      const next = markThreadUnread(state, threadId, latestTurnCompletedAt);
      if (next !== state) pendingVisits.set(threadId, "unread");
      return next;
    }),
  setDefaultAdvertisedEndpointKey: (key) =>
    set((state) => setDefaultAdvertisedEndpointKey(state, key)),
  setSidebarProjectScopeKey: (projectKey) =>
    set((state) => setSidebarProjectScopeKey(state, projectKey)),
  setProjectCollectionScope: (scope) => {
    publishWindowScope(scope);
    set((state) => setProjectCollectionScope(state, scope));
  },
  setProjectCollectionsPreferredReferenceEnvironmentId: (environmentId) =>
    set((state) => setProjectCollectionsPreferredReferenceEnvironmentId(state, environmentId)),
  setSidebarProjectScopeKeys: (projectKeys) =>
    set((state) => setSidebarProjectScopeKeys(state, projectKeys)),
  setPullRequestMergeMethod: (method) => set((state) => setPullRequestMergeMethod(state, method)),
  setProjectExpanded: (projectIds, expanded) =>
    set((state) => setProjectExpanded(state, projectIds, expanded)),
  reorderProjects: (groups, from, to) => set((state) => reorderProjects(state, groups, from, to)),
}));

useUiStateStore.subscribe((state, previous) => {
  if (state.projectExpandedById !== previous.projectExpandedById) {
    const changes: Record<string, boolean> = (pendingPreferences.projectExpandedById ??= {});
    for (const [id, expanded] of Object.entries(state.projectExpandedById)) {
      if (expanded !== previous.projectExpandedById[id]) changes[id] = expanded;
    }
  }
  if (state.projectOrder !== previous.projectOrder) {
    pendingPreferences.projectOrder = state.projectOrder;
  }
  if (state.sidebarExcludedEnvironmentIds !== previous.sidebarExcludedEnvironmentIds) {
    pendingPreferences.sidebarExcludedEnvironmentIds = state.sidebarExcludedEnvironmentIds;
  }
  if (state.projectCollectionScope !== previous.projectCollectionScope) {
    pendingPreferences.projectCollectionScope = state.projectCollectionScope;
  }
  if (
    state.projectCollectionsPreferredReferenceEnvironmentId !==
    previous.projectCollectionsPreferredReferenceEnvironmentId
  ) {
    pendingPreferences.projectCollectionsPreferredReferenceEnvironmentId =
      state.projectCollectionsPreferredReferenceEnvironmentId;
  }
  if (state.sidebarProjectScopeKeys !== previous.sidebarProjectScopeKeys) {
    pendingPreferences.sidebarProjectScopeKeys = state.sidebarProjectScopeKeys;
    writeTabProjectScope(state.sidebarProjectScopeKeys);
  }
  if (state.defaultAdvertisedEndpointKey !== previous.defaultAdvertisedEndpointKey) {
    pendingPreferences.defaultAdvertisedEndpointKey = state.defaultAdvertisedEndpointKey;
  }
  if (state.pullRequestMergeMethod !== previous.pullRequestMergeMethod) {
    pendingPreferences.pullRequestMergeMethod = state.pullRequestMergeMethod;
  }
  debouncedPersistState.maybeExecute(state);
});

function recordsEqual<T>(
  left: Record<string, T>,
  right: Record<string, T>,
  valuesEqual: (left: T, right: T) => boolean = Object.is,
): boolean {
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => key in right && valuesEqual(left[key] as T, right[key] as T))
  );
}

/** Union of both windows' visits, keeping the later timestamp per thread. */
function mergeThreadLastVisitedAt(
  local: Record<string, string>,
  incoming: Record<string, string>,
): Record<string, string> {
  let merged: Record<string, string> | null = null;
  for (const [threadId, visitedAt] of Object.entries(incoming)) {
    const current = local[threadId];
    if (current !== undefined && Date.parse(current) >= Date.parse(visitedAt)) continue;
    merged ??= { ...local };
    merged[threadId] = visitedAt;
  }
  return merged ?? local;
}

/**
 * Folds another window's persisted ui state into this one. Shared preferences
 * take the incoming value (the other window wrote them last), thread visits
 * union by latest timestamp, and the per-window sidebar scope is never taken
 * from storage. Returns `local` unchanged when the foreign write carries
 * nothing new, so merging cannot bounce a persist write back and forth.
 */
export function mergeForeignUiState(local: UiState, incoming: UiState): UiState {
  const threadLastVisitedAtById = mergeThreadLastVisitedAt(
    local.threadLastVisitedAtById,
    incoming.threadLastVisitedAtById,
  );
  const unchanged =
    threadLastVisitedAtById === local.threadLastVisitedAtById &&
    local.defaultAdvertisedEndpointKey === incoming.defaultAdvertisedEndpointKey &&
    local.pullRequestMergeMethod === incoming.pullRequestMergeMethod &&
    local.projectCollectionsPreferredReferenceEnvironmentId ===
      incoming.projectCollectionsPreferredReferenceEnvironmentId &&
    local.sidebarExcludedEnvironmentIds.length === incoming.sidebarExcludedEnvironmentIds.length &&
    local.sidebarExcludedEnvironmentIds.every(
      (environmentId, index) => environmentId === incoming.sidebarExcludedEnvironmentIds[index],
    ) &&
    recordsEqual(local.projectExpandedById, incoming.projectExpandedById) &&
    local.projectOrder.length === incoming.projectOrder.length &&
    local.projectOrder.every((projectId, index) => projectId === incoming.projectOrder[index]);
  if (unchanged) {
    return local;
  }
  return {
    ...local,
    projectExpandedById: incoming.projectExpandedById,
    projectOrder: incoming.projectOrder,
    threadLastVisitedAtById,
    defaultAdvertisedEndpointKey: incoming.defaultAdvertisedEndpointKey,
    pullRequestMergeMethod: incoming.pullRequestMergeMethod,
    sidebarExcludedEnvironmentIds: incoming.sidebarExcludedEnvironmentIds,
    projectCollectionsPreferredReferenceEnvironmentId:
      incoming.projectCollectionsPreferredReferenceEnvironmentId,
    // Per-window: another window's scope must never move this window's sidebar.
    projectCollectionScope: local.projectCollectionScope,
    sidebarProjectScopeKey: local.sidebarProjectScopeKey,
    sidebarProjectScopeKeys: local.sidebarProjectScopeKeys,
  };
}

/**
 * Exported for tests: build a handler with {@link createForeignStateHandler} to
 * drive foreign writes of {@link PERSISTED_STATE_KEY} without a DOM.
 */
export const foreignUiStateSync: ForeignStateSync<UiState> = {
  snapshot: () => useUiStateStore.getState(),
  parse: (raw) =>
    raw === null ? initialState : parsePersistedState(JSON.parse(raw) as PersistedUiState),
  merge: ({ local, incoming }) => {
    const merged = mergeForeignUiState(local, incoming);
    return merged === local ? null : merged;
  },
  apply: (merged) => useUiStateStore.setState(merged),
};

subscribeStorageKey(PERSISTED_STATE_KEY, createForeignStateHandler(foreignUiStateSync));

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("beforeunload", () => {
    debouncedPersistState.flush();
  });
}
