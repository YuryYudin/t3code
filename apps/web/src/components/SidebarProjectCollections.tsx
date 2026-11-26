import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ProjectCollectionScope } from "@t3tools/client-runtime/state/project-collections";
import type {
  ProjectCollection,
  ProjectCollectionsDocument,
  ProjectCollectionVisual,
} from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { DynamicIcon } from "lucide-react/dynamic";
import {
  ChevronDownIcon,
  FolderIcon,
  FolderMinusIcon,
  GripVerticalIcon,
  MoreHorizontalIcon,
  SettingsIcon,
  SquareArrowOutUpRightIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";

import type { ProjectCollectionsView } from "~/hooks/useProjectCollections";
import { cn } from "~/lib/utils";
import { projectIconColorClassName } from "~/projectIconOptions";
import { ProjectCollectionMoveMenu } from "./ProjectCollectionMoveMenu";
import { ProjectCollectionsDialogView } from "./ProjectCollectionsDialog";
import { SidebarAddMenu, type SidebarAddMenuEnvironment } from "./SidebarAddMenu";
import { useVirtualizedCombobox, VirtualizedComboboxList } from "./VirtualizedComboboxList";
import {
  beginSidebarProjectCollectionDrag,
  SIDEBAR_PROJECT_COLLECTION_DRAG_MIME,
  type SidebarProjectCollectionProject,
  type SidebarProjectCollectionsModel,
} from "./Sidebar.logic";
import {
  planSidebarProjectCollectionDrop,
  type ProjectCollectionMovePlan,
} from "./Sidebar.projectCollectionsDrag";
import { ProjectFavicon } from "./ProjectFavicon";
import { Button } from "./ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
  useComboboxFilter,
} from "./ui/combobox";
import { SidebarMenuButton } from "./ui/sidebar";
import {
  canOpenWindowForScope,
  encodeProjectCollectionScope,
  openWindowForScope,
} from "~/windowScope";

export function sidebarProjectCollectionScopeValue(scope: ProjectCollectionScope): string {
  return encodeProjectCollectionScope(scope);
}

export function SidebarProjectCollectionDragHandle(props: {
  readonly projectKey: string;
  readonly projectLabel: string;
  readonly onOpenPicker: () => void;
  readonly onDragEnd: () => void;
}) {
  return (
    <span
      role="img"
      draggable
      aria-label={`Drag ${props.projectLabel} to a collection`}
      className="inline-flex size-5 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/70 active:cursor-grabbing"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragStart={(event) => {
        event.stopPropagation();
        beginSidebarProjectCollectionDrag({
          dataTransfer: event.dataTransfer,
          projectKey: props.projectKey,
          openPicker: props.onOpenPicker,
        });
      }}
      onDragEnd={(event) => {
        event.stopPropagation();
        props.onDragEnd();
      }}
    >
      <GripVerticalIcon aria-hidden className="size-3.5" />
    </span>
  );
}

interface ScopeItem<TProject extends EnvironmentProject> {
  readonly value: string;
  readonly scope: ProjectCollectionScope;
  readonly label: string;
  readonly count: number | null;
  readonly collection: ProjectCollection | null;
  readonly project: SidebarProjectCollectionProject<TProject> | null;
}

interface PendingMove {
  readonly document: ProjectCollectionsDocument;
  readonly feedback: string;
}

function sameDocument(left: ProjectCollectionsDocument | null, right: ProjectCollectionsDocument) {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

function CollectionVisual({ visual }: { readonly visual: ProjectCollectionVisual }) {
  if (visual.kind === "emoji") {
    return (
      <span aria-hidden className="text-base leading-none">
        {visual.emoji}
      </span>
    );
  }
  return (
    <DynamicIcon
      aria-hidden
      name={visual.name}
      className={cn("size-4", projectIconColorClassName(visual.color))}
    />
  );
}

function ScopeIcon<TProject extends EnvironmentProject>({
  item,
  defer = false,
}: {
  readonly item: ScopeItem<TProject>;
  readonly defer?: boolean;
}) {
  if (item.collection !== null) return <CollectionVisual visual={item.collection.visual} />;
  if (item.project !== null) {
    return (
      <ProjectFavicon
        project={item.project.identity.group.members[0]!.project}
        className="size-4 shrink-0"
        defer={defer}
      />
    );
  }
  return item.scope.kind === "unfiled" ? (
    <FolderMinusIcon className="size-4 shrink-0" />
  ) : (
    <FolderIcon className="size-4 shrink-0" />
  );
}

export interface SidebarProjectCollectionsProps<
  TProject extends EnvironmentProject = EnvironmentProject,
  TItem extends { readonly environmentId: string; readonly projectId: string } = {
    readonly environmentId: string;
    readonly projectId: string;
  },
> {
  readonly model: SidebarProjectCollectionsModel<TProject, TItem>;
  readonly view: ProjectCollectionsView;
  readonly environment: SidebarAddMenuEnvironment | null;
  readonly scopePickerOpen: boolean;
  readonly onScopePickerOpenChange: (open: boolean) => void;
  readonly onScopeChange: (scope: ProjectCollectionScope) => void;
  readonly onNewProject: () => void;
  readonly environmentFilter?: ReactNode;
  readonly onProjectSettings: (project: SidebarProjectCollectionProject<TProject>) => void;
}

export function SidebarProjectCollections<
  TProject extends EnvironmentProject,
  TItem extends { readonly environmentId: string; readonly projectId: string },
>({
  model,
  view,
  environment,
  scopePickerOpen,
  onScopePickerOpenChange,
  onScopeChange,
  onNewProject,
  environmentFilter,
  onProjectSettings,
}: SidebarProjectCollectionsProps<TProject, TItem>) {
  const gt = useGT();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [startCreating, setStartCreating] = useState(false);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  const [feedback, setFeedback] = useState("");
  const filter = useComboboxFilter();
  const combobox = useVirtualizedCombobox();
  // Desktop-only: older shells (and the browser) have no window management.
  const canOpenNewWindow = canOpenWindowForScope();
  const items = ((): ReadonlyArray<ScopeItem<TProject>> => [
    ...model.scopeOptions.map((option) => ({
      value: sidebarProjectCollectionScopeValue(option.scope),
      scope: option.scope,
      label: option.label,
      count: option.count,
      collection: option.collection,
      project: null,
    })),
    ...model.projects.map((project) => ({
      value: sidebarProjectCollectionScopeValue({
        kind: "project",
        projectKey: project.projectKey,
      }),
      scope: { kind: "project" as const, projectKey: project.projectKey },
      label: project.label,
      count: null,
      collection: null,
      project,
    })),
  ])();
  const selected =
    items.find((item) => item.value === sidebarProjectCollectionScopeValue(model.scope)) ??
    items[0]!;
  const itemByValue = new Map(items.map((item) => [item.value, item] as const));
  const itemValues = items.map((item) => item.value);
  const filteredItems = (() =>
    query.trim().length === 0
      ? items
      : items.filter((item) => filter.contains(item, query, (candidate) => candidate.label)))();
  const filteredValues = filteredItems.map((item) => item.value);
  const firstProjectIndex = filteredItems.findIndex((item) => item.project !== null);
  const canMove = view.document !== null && view.canMutate && pendingMove === null;

  useEffect(() => {
    if (pendingMove === null || view.phase !== "saved") return;
    // A saved phase is terminal for this attempt. Only the exact candidate is
    // success; another saved layout superseded it and must also release the UI.
    // oxlint-disable-next-line react/set-state-in-effect
    setFeedback(
      sameDocument(view.confirmedDocument, pendingMove.document)
        ? pendingMove.feedback
        : "Collection move was superseded by a different saved layout.",
    );
    setPendingMove(null);
  }, [pendingMove, view.confirmedDocument, view.phase]);

  const pendingStatus =
    pendingMove === null
      ? null
      : view.phase === "saving-reference"
        ? `Saving to ${view.referenceLabel ?? "reference environment"}…`
        : view.phase === "saving-secondaries"
          ? (view.status.message ?? "Saving to connected environments…")
          : view.phase === "not-saved"
            ? (view.status.message ?? "Not saved")
            : view.phase === "partial"
              ? (view.status.message ?? "Saved on some environments")
              : "Saving collections…";

  const openOrganizer = (creating: boolean) => {
    if (pendingMove !== null) return;
    onScopePickerOpenChange(false);
    setQuery("");
    setStartCreating(creating);
    setOrganizerOpen(true);
  };

  const applyMovePlan = (plan: ProjectCollectionMovePlan) => {
    if (plan.kind !== "mutation") {
      setFeedback(plan.feedback);
      return;
    }
    const saved = view.save(plan.document);
    if (!saved.ok) {
      setFeedback(saved.error.message);
      return;
    }
    setFeedback("");
    setPendingMove({ document: saved.value, feedback: plan.feedback });
  };

  const dropProject = (
    event: DragEvent<HTMLElement>,
    destination: Parameters<typeof planSidebarProjectCollectionDrop<TProject>>[0]["destination"],
  ) => {
    event.preventDefault();
    if (!canMove || view.document === null) return;
    const projectKey = event.dataTransfer.getData(SIDEBAR_PROJECT_COLLECTION_DRAG_MIME);
    const project = model.projects.find((candidate) => candidate.projectKey === projectKey);
    if (project === undefined) {
      setFeedback("That project is no longer available. Refresh and try again.");
      return;
    }
    applyMovePlan(
      planSidebarProjectCollectionDrop({
        document: view.document,
        identity: project.identity,
        activeScope: model.scope,
        destination,
        impact: project.impact,
      }),
    );
    onScopePickerOpenChange(false);
    setQuery("");
  };

  return (
    <>
      <div className="flex items-center gap-1">
        <Combobox
          autoHighlight
          items={itemValues}
          filteredItems={filteredValues}
          itemToStringLabel={(value) => itemByValue.get(value)?.label ?? value}
          virtualized
          open={scopePickerOpen}
          onOpenChange={(open) => {
            if (!open) combobox.clearHighlight();
            onScopePickerOpenChange(open);
            setQuery("");
          }}
          onItemHighlighted={(value, eventDetails) => {
            combobox.onItemHighlighted(scopePickerOpen, value, eventDetails);
          }}
          value={selected.value}
          onValueChange={(value) => {
            const item = value === null ? null : itemByValue.get(value);
            if (item !== null && item !== undefined) onScopeChange(item.scope);
          }}
        >
          <ComboboxTrigger
            ref={triggerRef}
            render={
              <SidebarMenuButton
                aria-label="Filter threads by collection or project"
                className="min-w-0 flex-1"
              />
            }
          >
            <ScopeIcon item={selected} />
            <span className="min-w-0 flex-1 truncate">{selected.label}</span>
            <ChevronDownIcon className="-mr-px size-4 shrink-0" />
          </ComboboxTrigger>
          <ComboboxPopup align="start" className="w-(--anchor-width) min-w-64 overflow-hidden">
            <ComboboxSearchInput
              aria-label="Search collections and projects"
              placeholder="Search collections and projects..."
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <ComboboxEmpty>No matching collections or projects.</ComboboxEmpty>
            <VirtualizedComboboxList
              items={filteredValues}
              controller={combobox}
              extraData={{ canMove, pendingMove, selected: selected.value, view }}
              initialSelectedIndex={filteredValues.indexOf(selected.value)}
              searchQuery={query}
              aria-label="Collections and projects"
              renderItem={(value, index) => {
                const item = itemByValue.get(value)!;
                const project = item.project;
                if (project === null) {
                  const destination =
                    item.scope.kind === "collection"
                      ? ({ kind: "collection", collectionId: item.scope.collectionId } as const)
                      : item.scope.kind === "unfiled"
                        ? ({ kind: "unfiled" } as const)
                        : null;
                  return (
                    <div key={item.value}>
                      {index === 0 ? (
                        <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
                          Collections
                        </div>
                      ) : null}
                      <ComboboxItem
                        index={index}
                        aria-posinset={index + 1}
                        aria-setsize={filteredValues.length}
                        hideIndicator
                        value={item.value}
                        aria-current={item.value === selected.value ? "true" : undefined}
                        onDragOver={
                          destination === null || !canMove
                            ? undefined
                            : (event) => event.preventDefault()
                        }
                        onDrop={
                          destination === null
                            ? undefined
                            : (event) => dropProject(event, destination)
                        }
                        className="h-8 min-h-8"
                      >
                        <ScopeIcon item={item} />
                        <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>
                        {canOpenNewWindow ? (
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={gt`Open ${{ collection: item.label }} in a new window`}
                            onClick={(event) => {
                              event.stopPropagation();
                              openWindowForScope(item.scope);
                              onScopePickerOpenChange(false);
                            }}
                          >
                            <SquareArrowOutUpRightIcon aria-hidden className="size-3.5" />
                          </Button>
                        ) : null}
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {item.count}
                        </span>
                      </ComboboxItem>
                    </div>
                  );
                }
                return (
                  <div key={item.value}>
                    {index === firstProjectIndex ? (
                      <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
                        Projects
                      </div>
                    ) : null}
                    <ComboboxItem
                      index={index}
                      aria-posinset={index + 1}
                      aria-setsize={filteredValues.length}
                      hideIndicator
                      value={item.value}
                      aria-current={item.value === selected.value ? "true" : undefined}
                      className="h-8 min-h-8"
                    >
                      <span
                        draggable={canMove}
                        aria-label={`Drag ${project.label}`}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-2",
                          canMove && "cursor-grab",
                        )}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData(
                            SIDEBAR_PROJECT_COLLECTION_DRAG_MIME,
                            project.projectKey,
                          );
                        }}
                      >
                        {canMove ? <GripVerticalIcon aria-hidden className="size-3.5" /> : null}
                        <ScopeIcon item={item} defer />
                        <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>
                      </span>
                      {view.document === null ? null : pendingMove === null ? (
                        <ProjectCollectionMoveMenu
                          document={view.document}
                          identity={project.identity}
                          activeScope={model.scope}
                          projectLabel={project.label}
                          impact={project.impact}
                          onPlan={applyMovePlan}
                          disabled={!canMove}
                          trigger={<MoreHorizontalIcon aria-hidden className="size-3.5" />}
                          triggerSize="icon-xs"
                        />
                      ) : (
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={`Move ${project.label} to a collection`}
                          disabled
                        >
                          <MoreHorizontalIcon aria-hidden className="size-3.5" />
                        </Button>
                      )}
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={`Project settings for ${project.label}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onProjectSettings(project);
                        }}
                      >
                        <SettingsIcon aria-hidden className="size-3.5" />
                      </Button>
                    </ComboboxItem>
                  </div>
                );
              }}
            />
            {environmentFilter}
            {view.document === null ? null : (
              <div className="border-t p-1">
                <Button
                  variant="ghost-muted"
                  className="w-full justify-start"
                  disabled={pendingMove !== null}
                  onClick={() => openOrganizer(false)}
                >
                  <SettingsIcon aria-hidden /> Manage collections…
                </Button>
              </div>
            )}
          </ComboboxPopup>
        </Combobox>
        {model.scope.kind === "all" ? null : (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Show all projects`}
            onClick={(event) => {
              onScopeChange({ kind: "all" });
              // Clearing unmounts this button; keyboard clicks (detail 0) keep focus in the row.
              if (event.detail === 0) triggerRef.current?.focus();
            }}
          >
            <XIcon aria-hidden className="size-3.5" />
          </Button>
        )}
        <SidebarAddMenu
          environment={environment}
          onNewProject={onNewProject}
          newCollectionDisabled={pendingMove !== null}
          onNewCollection={() => openOrganizer(true)}
        />
      </div>

      <div
        className={cn(
          pendingMove === null
            ? "sr-only"
            : "flex min-w-0 items-center gap-2 px-2 py-1 text-xs text-muted-foreground",
          pendingMove !== null && view.phase === "not-saved" && "text-destructive",
        )}
        role="status"
        aria-live="polite"
      >
        <span className="min-w-0 flex-1 truncate">{pendingStatus ?? feedback}</span>
        {pendingMove !== null && (view.phase === "not-saved" || view.phase === "partial") ? (
          <Button size="compact" variant="outline" onClick={view.retry}>
            Retry
          </Button>
        ) : null}
      </div>
      {view.document === null ? null : (
        <ProjectCollectionsDialogView
          open={organizerOpen}
          onOpenChange={setOrganizerOpen}
          projects={model.projects.map((project) => ({
            label: project.label,
            identity: project.identity,
            impact: project.impact,
          }))}
          startCreating={startCreating}
          onCollectionCreated={(collectionId) =>
            onScopeChange({ kind: "collection", collectionId })
          }
          view={view}
        />
      )}
    </>
  );
}
