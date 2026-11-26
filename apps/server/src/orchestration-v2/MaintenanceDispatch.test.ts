import { expect, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MaintenanceCommand } from "@t3tools/contracts/maintenanceCommand";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import {
  dispatchMaintenanceCommand,
  maintenanceCommandRequiredScopes,
} from "./MaintenanceDispatch.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("This test does not launch a provider"),
} as ProviderAdapter.ProviderAdapter["Service"];
const orchestratorLayer = ProviderReplayHarness.layerWithRegistry(
  { name: "maintenance-dispatch" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
);
const commandReceiptStoreLayer = CommandReceiptStore.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
);
const testLayer = Layer.mergeAll(
  orchestratorLayer,
  ThreadManagementService.layer.pipe(
    Layer.provide(orchestratorLayer),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provide(commandReceiptStoreLayer),
  ),
  OrchestrationEventStore.layer.pipe(Layer.provide(SqlitePersistence.layerMemory)),
);
const decode = Schema.decodeSync(MaintenanceCommand);

it.effect(
  "legacy maintenance commands preserve one worker, its workspace, and durable repair requests on v2",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("t3-fork-maintenance-integration");
      const modelSelection = { instanceId, model: "gpt-6-sol" };
      const createdAt = "2026-10-03T00:00:00.000Z";
      const create = decode({
        type: "thread.create",
        commandId: CommandId.make("maintenance:create"),
        threadId,
        projectId: ProjectId.make("maintenance"),
        title: "Automatic fork maintenance",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: "/first",
        createdAt,
      });
      const first = yield* dispatchMaintenanceCommand(create);
      const repeat = yield* dispatchMaintenanceCommand(create);
      expect(repeat.sequence).toBe(first.sequence);
      yield* dispatchMaintenanceCommand(
        decode({
          type: "thread.session.stop",
          commandId: CommandId.make("maintenance:idle-stop"),
          threadId,
          createdAt,
        }),
      );
      yield* dispatchMaintenanceCommand(
        decode({
          type: "thread.meta.update",
          commandId: CommandId.make("maintenance:workspace"),
          threadId,
          branch: null,
          worktreePath: "/repair",
        }),
      );
      const start = decode({
        type: "thread.turn.start",
        commandId: CommandId.make("maintenance:request"),
        threadId,
        message: {
          messageId: MessageId.make("maintenance:message"),
          role: "user",
          text: "Repair the frozen checkout",
          attachments: [],
        },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        createdAt,
      });
      const receipt = yield* dispatchMaintenanceCommand(start);
      const replay = yield* dispatchMaintenanceCommand(start);
      expect(replay.sequence).toBe(receipt.sequence);
      const projection = yield* orchestrator.getThreadProjection(threadId);
      expect(projection.thread.worktreePath).toBe("/repair");
      expect(projection.messages.map((message) => message.text)).toEqual([
        "Repair the frozen checkout",
      ]);
      expect(projection.runs).toHaveLength(1);
      yield* dispatchMaintenanceCommand(
        decode({
          type: "thread.create",
          commandId: CommandId.make("maintenance:create-after-import"),
          threadId,
          projectId: ProjectId.make("maintenance"),
          title: "Replacement title",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: "/replacement",
          createdAt,
        }),
      ).pipe(Effect.flip);
      const preserved = yield* orchestrator.getThreadProjection(threadId);
      expect(preserved.thread.title).toBe(projection.thread.title);
      expect(preserved.thread.worktreePath).toBe("/repair");
      expect(preserved.thread.activeProviderThreadId).toBe(
        projection.thread.activeProviderThreadId,
      );
      expect(preserved.messages.map((message) => message.id)).toEqual(
        projection.messages.map((message) => message.id),
      );

      const interrupted = yield* dispatchMaintenanceCommand(
        decode({
          type: "thread.session.stop",
          commandId: CommandId.make("maintenance:active-stop"),
          threadId,
          createdAt,
        }),
      );
      expect(interrupted.sequence).toBeGreaterThan(receipt.sequence);
      expect(
        (yield* orchestrator.getShellSnapshot()).threads.filter((thread) => thread.id === threadId),
      ).toHaveLength(1);

      const deletedId = ThreadId.make("maintenance-deleted");
      yield* dispatchMaintenanceCommand({
        ...create,
        threadId: deletedId,
        commandId: CommandId.make("maintenance:deleted:create"),
      });
      yield* orchestrator.dispatch({
        type: "thread.delete",
        threadId: deletedId,
        commandId: CommandId.make("maintenance:deleted:delete"),
      });
      yield* dispatchMaintenanceCommand({
        ...create,
        threadId: deletedId,
        commandId: CommandId.make("maintenance:deleted:retry"),
      }).pipe(Effect.flip);
      expect(yield* orchestrator.getThreadShell(deletedId)).toBeNull();
    }).pipe(Effect.provide(testLayer)),
);

it("requires provider management to send a sign-out turn", () => {
  const turn = decode({
    type: "thread.turn.start",
    commandId: "maintenance:scope",
    threadId: "t3-fork-maintenance-integration",
    message: { messageId: "maintenance:scope", role: "user", text: " /LOGOUT ", attachments: [] },
    modelSelection: { instanceId: "codex", model: "gpt-6-sol" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdAt: "2026-10-03T00:00:00.000Z",
  });
  if (turn.type !== "thread.turn.start") throw new Error("expected a turn command");
  expect(maintenanceCommandRequiredScopes(turn)).toEqual([
    "orchestration:operate",
    "providers:manage",
  ]);
  expect(
    maintenanceCommandRequiredScopes({
      ...turn,
      message: { ...turn.message, text: "Repair the merge" },
    }),
  ).toEqual(["orchestration:operate"]);
});
