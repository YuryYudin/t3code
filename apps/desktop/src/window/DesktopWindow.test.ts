import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DesktopSnapShotId } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Electron from "electron";
import * as NodeEvents from "node:events";
import { vi } from "vite-plus/test";

vi.mock("electron", async (importOriginal) => ({
  ...(await importOriginal<typeof import("electron")>()),
  session: {
    fromPartition: vi.fn(() => ({
      getUserAgent: vi.fn(() => "Mozilla/5.0 Electron/41.5.0 t3code/1.2.3"),
      setPermissionRequestHandler: vi.fn(),
      setUserAgent: vi.fn(),
    })),
  },
  screen: {
    getAllDisplays: vi.fn(() => [
      {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      },
    ]),
    getDisplayMatching: vi.fn(() => ({ workAreaSize: { width: 1024, height: 1040 } })),
  },
}));

const trayHost = vi.hoisted(() => ({ available: true }));
vi.mock("./LinuxTrayHost.ts", async () => {
  const { sync } = await import("effect/Effect");
  return { linuxTrayHostAvailable: sync(() => trayHost.available) };
});

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopPrimaryPaste from "../app/DesktopPrimaryPaste.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopRendererHistory from "../telemetry/DesktopRendererHistory.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { QUIT_SHORTCUT_CHANNEL, SNAP_SHOT_EVENT_CHANNEL } from "../ipc/channels.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopAppWindowRegistry from "./DesktopAppWindowRegistry.ts";
import * as DesktopWindow from "./DesktopWindow.ts";
import { QUIT_HOLD_DURATION_MS } from "./QuitHold.ts";
import {
  PASSKEY_BRIDGE_ARGUMENT,
  PRIMARY_PASTE_DISABLED_ARGUMENT,
} from "../preview/GuestProtocol.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as PreviewPasskeys from "../preview/Passkeys.ts";

const environmentInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "1.2.3",
  appPath: "/repo",
  isPackaged: false,
  resourcesPath: "/repo/resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

let fakeWindowId = 0;

function makeFakeBrowserWindow() {
  const id = ++fakeWindowId;
  const windowListeners = new Map<string, (...args: readonly unknown[]) => void>();
  const webContentsListeners = new Map<string, (...args: readonly unknown[]) => void>();
  let zoomLevel = 0;
  const webContents = {
    id: id + 10_000,
    session: {
      setPermissionRequestHandler: vi.fn(),
      availableSpellCheckerLanguages: ["en-GB", "en-US"],
      getSpellCheckerLanguages: vi.fn(() => ["en-US"]),
      setSpellCheckerLanguages: vi.fn(),
      webRequest: {
        onBeforeSendHeaders: vi.fn(),
      },
    },
    copyImageAt: vi.fn(),
    focus: vi.fn(),
    isDestroyed: vi.fn(() => false),
    getURL: vi.fn(() => "t3code-dev://app/"),
    getZoomLevel: vi.fn(() => zoomLevel),
    getZoomFactor: vi.fn(() => 1.2 ** zoomLevel),
    setZoomLevel: vi.fn((level: number) => {
      zoomLevel = level;
    }),
    isLoadingMainFrame: vi.fn(() => false),
    on: vi.fn((eventName: string, listener: (...args: readonly unknown[]) => void) => {
      const previous = webContentsListeners.get(eventName);
      webContentsListeners.set(
        eventName,
        previous === undefined
          ? listener
          : (...args) => {
              previous(...args);
              listener(...args);
            },
      );
    }),
    once: vi.fn<(eventName: string, listener: (...args: readonly unknown[]) => void) => void>(),
    mainFrame: { isDestroyed: () => false, visibilityState: "visible" },
    openDevTools: vi.fn(),
    reload: vi.fn(),
    reloadIgnoringCache: vi.fn(),
    replaceMisspelling: vi.fn(),
    send: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    setIgnoreMenuShortcuts: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    toggleDevTools: vi.fn(),
  };

  const window = {
    id,
    close: vi.fn(),
    destroy: vi.fn(),
    focus: vi.fn(),
    getBackgroundColor: vi.fn(() => "#000000"),
    getBounds: vi.fn(() => ({ x: 0, y: 0, width: 1100, height: 780 })),
    getNormalBounds: vi.fn(() => ({ x: 0, y: 0, width: 1100, height: 780 })),
    hide: vi.fn(),
    isDestroyed: vi.fn(() => false),
    isFocused: vi.fn(() => false),
    isFullScreen: vi.fn(() => false),
    isMaximized: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    isVisible: vi.fn(() => true),
    loadURL: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
    maximize: vi.fn(),
    on: vi.fn((eventName: string, listener: (...args: readonly unknown[]) => void) => {
      const earlier = windowListeners.get(eventName);
      windowListeners.set(eventName, (...args) => {
        earlier?.(...args);
        listener(...args);
      });
    }),
    once: vi.fn((eventName: string, listener: (...args: readonly unknown[]) => void) => {
      windowListeners.set(eventName, listener);
    }),
    restore: vi.fn(),
    setBackgroundColor: vi.fn(),
    setAutoHideCursor: vi.fn(),
    setBounds: vi.fn(),
    setFullScreen: vi.fn(),
    setOpacity: vi.fn(),
    setTitle: vi.fn(),
    setTitleBarOverlay: vi.fn(),
    setWindowButtonPosition: vi.fn(),
    show: vi.fn(),
    unmaximize: vi.fn(),
    webContents,
  };

  return {
    window: window as unknown as Electron.BrowserWindow,
    id,
    getBounds: window.getBounds,
    getNormalBounds: window.getNormalBounds,
    close: window.close,
    hide: window.hide,
    isDestroyed: window.isDestroyed,
    isFullScreen: window.isFullScreen,
    isMaximized: window.isMaximized,
    isMinimized: window.isMinimized,
    loadURL: window.loadURL,
    maximize: window.maximize,
    setBounds: window.setBounds,
    unmaximize: window.unmaximize,
    openDevTools: webContents.openDevTools,
    reload: webContents.reload,
    reloadIgnoringCache: webContents.reloadIgnoringCache,
    toggleDevTools: webContents.toggleDevTools,
    setIgnoreMenuShortcuts: webContents.setIgnoreMenuShortcuts,
    send: webContents.send,
    setZoomLevel: webContents.setZoomLevel,
    setWindowButtonPosition: window.setWindowButtonPosition,
    setBackgroundThrottling: webContents.setBackgroundThrottling,
    setAutoHideCursor: window.setAutoHideCursor,
    setFullScreen: window.setFullScreen,
    setOpacity: window.setOpacity,
    webContentsListeners,
    webContentsOnce: webContents.once,
    windowListeners,
  };
}

const layerDesktopClientSettings = Layer.mock(DesktopClientSettings.DesktopClientSettings)({
  get: Effect.succeedNone,
});

const layerElectronApp = Layer.mock(ElectronApp.ElectronApp)({
  quit: Effect.void,
  preferredSystemLanguages: Effect.succeed(["en-US"]),
});

const layerDesktopAssets = Layer.succeed(DesktopAssets.DesktopAssets, {
  iconPaths: Effect.succeed({
    ico: Option.none<string>(),
    icns: Option.none<string>(),
    png: Option.none<string>(),
  }),
  resolveResourcePath: () => Effect.succeed(Option.none<string>()),
} satisfies DesktopAssets.DesktopAssets["Service"]);

const layerDesktopServerExposure = Layer.succeed(DesktopServerExposure.DesktopServerExposure, {
  getState: Effect.die("unexpected getState"),
  backendConfig: Effect.succeed({
    port: 3773,
    bindHost: "127.0.0.1",
    httpBaseUrl: new URL("http://127.0.0.1:3773"),
    tailscaleServeEnabled: false,
    tailscaleServePort: 443,
  }),
  configureFromSettings: () => Effect.die("unexpected configureFromSettings"),
  setMode: () => Effect.die("unexpected setMode"),
  setTailscaleServeEnabled: () => Effect.die("unexpected setTailscaleServeEnabled"),
  disableRetiredTailscaleServe: Effect.void,
  getAdvertisedEndpoints: Effect.die("unexpected getAdvertisedEndpoints"),
} satisfies DesktopServerExposure.DesktopServerExposure["Service"]);

const layerElectronTheme = Layer.succeed(ElectronTheme.ElectronTheme, {
  shouldUseDarkColors: Effect.succeed(false),
  setSource: () => Effect.void,
  onUpdated: () => Effect.void,
} satisfies ElectronTheme.ElectronTheme["Service"]);

const layerDesktopEnvironmentFor = (platform: NodeJS.Platform) =>
  DesktopEnvironment.layer({ ...environmentInput, platform }).pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        DesktopConfig.layerTest({
          T3CODE_PORT: "3773",
          VITE_DEV_SERVER_URL: "http://127.0.0.1:5733",
        }),
      ),
    ),
  );

const layerDesktopEnvironment = layerDesktopEnvironmentFor(environmentInput.platform);

const desktopWindowBoundsEquivalence = Schema.toEquivalence(
  DesktopAppSettings.DesktopWindowBoundsSchema,
);

const makeWindowCreateError = () =>
  new ElectronWindow.ElectronWindowCreateError({
    options: {
      title: null,
      width: null,
      height: null,
      minWidth: null,
      minHeight: null,
      show: null,
      modal: null,
      frame: null,
      transparent: null,
      backgroundColor: null,
      webPreferences: {
        preload: null,
        partition: null,
        backgroundThrottling: null,
        sandbox: null,
        contextIsolation: null,
        nodeIntegration: null,
        webviewTag: null,
      },
    },
    cause: new Error("simulated window-open failure"),
  });

function layerTest(input: {
  readonly window: Electron.BrowserWindow;
  // Windows handed out by `create`, in order; falls back to `window`.
  readonly windows?: readonly Electron.BrowserWindow[];
  readonly createCount: Ref.Ref<number>;
  readonly mainWindow: Ref.Ref<Option.Option<Electron.BrowserWindow>>;
  readonly createdWindowOptions?: Electron.BrowserWindowConstructorOptions[];
  readonly desktopSettings?: DesktopAppSettings.DesktopSettings;
  // Creation attempts (by index) that fail, so restore can be tested against a
  // window that refuses to open.
  readonly failingCreateIndexes?: readonly number[];
  readonly desktopState?: Layer.Layer<DesktopState.DesktopState>;
  readonly mainWindowBoundsUpdates?: DesktopAppSettings.DesktopWindowBounds[];
  readonly mainWindowMaximizedUpdates?: boolean[];
  readonly windowRecordUpdates?: {
    index: number;
    record: DesktopAppSettings.DesktopWindowRecord;
  }[];
  readonly removedWindowRecords?: number[];
  readonly beforeMainWindowBoundsUpdate?: (
    bounds: DesktopAppSettings.DesktopWindowBounds,
  ) => Effect.Effect<void>;
  readonly setPreviewMainWindow?: (window: Electron.BrowserWindow) => Effect.Effect<void>;
  readonly destroyAll?: Effect.Effect<void>;
  readonly onWindowCreate?: Effect.Effect<void>;
  readonly openedExternalUrls?: unknown[];
  readonly onCopyText?: (text: string) => Effect.Effect<void>;
  readonly onPopupTemplate?: (input: ElectronMenu.ElectronMenuTemplateInput) => Effect.Effect<void>;
  readonly previewZoomReapplies?: number[];
  readonly previewMainWindows?: Electron.BrowserWindow[];
  readonly onReveal?: (window: Electron.BrowserWindow) => void;
  readonly focusedWindow?: Electron.BrowserWindow;
  readonly fallbackWindow?: Electron.BrowserWindow;
  readonly platform?: NodeJS.Platform;
  readonly appearanceWindows?: ReadonlyArray<{
    readonly window: Electron.BrowserWindow;
    readonly titleBarOverlay: boolean;
  }>;
  readonly primaryPasteEnabled?: boolean;
  readonly previewPasskeyBridgeEnabled?: boolean;
}) {
  let desktopSettings = input.desktopSettings ?? DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS;
  const withWindowRecords = (
    settings: DesktopAppSettings.DesktopSettings,
    windows: readonly DesktopAppSettings.DesktopWindowRecord[],
  ): DesktopAppSettings.DesktopSettings => ({
    ...settings,
    windows,
    mainWindowBounds: windows[0]?.bounds ?? settings.mainWindowBounds,
    mainWindowMaximized:
      windows[0]?.bounds == null ? settings.mainWindowMaximized : windows[0].maximized,
  });
  const setWindowRecord = (index: number, record: DesktopAppSettings.DesktopWindowRecord) =>
    Effect.gen(function* () {
      if (index === 0 && input.beforeMainWindowBoundsUpdate && record.bounds !== null) {
        yield* input.beforeMainWindowBoundsUpdate(record.bounds);
      }
      const existing = desktopSettings.windows[index];
      const changed =
        existing === undefined ||
        existing.maximized !== record.maximized ||
        existing.scope !== record.scope ||
        (existing.bounds === null) !== (record.bounds === null) ||
        (existing.bounds !== null &&
          record.bounds !== null &&
          !desktopWindowBoundsEquivalence(existing.bounds, record.bounds));
      if (changed) {
        const windows = [...desktopSettings.windows];
        while (windows.length < index) {
          windows.push({ bounds: null, maximized: false, scope: null });
        }
        windows[index] = record;
        desktopSettings = withWindowRecords(desktopSettings, windows);
        input.windowRecordUpdates?.push({ index, record });
        if (index === 0 && record.bounds !== null) {
          input.mainWindowBoundsUpdates?.push(record.bounds);
          input.mainWindowMaximizedUpdates?.push(record.maximized);
        }
      }
      return { settings: desktopSettings, changed };
    });
  const layerDesktopAppSettings = Layer.succeed(DesktopAppSettings.DesktopAppSettings, {
    get: Effect.sync(() => desktopSettings),
    getPreferences: Effect.sync(() => desktopSettings),
    load: Effect.sync(() => desktopSettings),
    setMainWindowBounds: (bounds, isMaximized) =>
      setWindowRecord(0, {
        bounds,
        maximized: isMaximized,
        scope: desktopSettings.windows[0]?.scope ?? null,
      }),
    setWindowRecord: (index, record) => setWindowRecord(index, record),
    removeWindowRecord: (index) =>
      Effect.sync(() => {
        const changed = index >= 0 && index < desktopSettings.windows.length;
        if (changed) {
          input.removedWindowRecords?.push(index);
          desktopSettings = withWindowRecords(
            desktopSettings,
            desktopSettings.windows.toSpliced(index, 1),
          );
        }
        return { settings: desktopSettings, changed };
      }),
    setServerExposureMode: () => Effect.die("unexpected server exposure update"),
    setTailscaleServe: () => Effect.die("unexpected Tailscale Serve update"),
    setUpdateChannel: () => Effect.die("unexpected update channel change"),
    setWslBackendEnabled: () => Effect.die("unexpected WSL backend toggle"),
    setWslDistro: () => Effect.die("unexpected WSL distro change"),
    setWslOnly: () => Effect.die("unexpected WSL-only toggle"),
    setCustomFrontend: () => Effect.die("unexpected custom frontend change"),
    setLocalEnvironmentEnabled: () => Effect.die("unexpected local environment toggle"),
    applyWslWindowsFallback: Effect.die("unexpected WSL Windows fallback"),
    applyWslWindowsFallbackInMemory: Effect.die("unexpected WSL Windows fallback"),
    useWindowsForLaunch: Effect.die("unexpected WSL Windows fallback"),
  } satisfies DesktopAppSettings.DesktopAppSettings["Service"]);

  const layerElectronWindow = Layer.succeed(ElectronWindow.ElectronWindow, {
    create: (options) =>
      Effect.gen(function* () {
        const index = yield* Ref.getAndUpdate(input.createCount, (count) => count + 1);
        input.createdWindowOptions?.push(options);
        if (input.failingCreateIndexes?.includes(index)) {
          return yield* makeWindowCreateError();
        }
        yield* input.onWindowCreate ?? Effect.void;
        return input.windows?.[index] ?? input.window;
      }),
    main: Ref.get(input.mainWindow),
    currentMainOrFirst: Ref.get(input.mainWindow).pipe(
      Effect.map(Option.orElse(() => Option.fromNullishOr(input.fallbackWindow ?? null))),
    ),
    focusedMainOrFirst:
      input.focusedWindow === undefined
        ? Ref.get(input.mainWindow)
        : Effect.succeedSome(input.focusedWindow),
    setMain: (window) => Ref.set(input.mainWindow, Option.some(window)),
    clearMain: (window) =>
      Ref.update(input.mainWindow, (current) =>
        Option.isSome(current) && Option.isSome(window) && current.value !== window.value
          ? current
          : Option.none(),
      ),
    prepareReveal: () => Effect.succeed(false),
    reveal: (window) => Effect.sync(() => input.onReveal?.(window)),
    sendAll: () => Effect.void,
    destroyAll: input.destroyAll ?? Effect.void,
    syncAllAppearance: (sync) =>
      input.appearanceWindows === undefined
        ? sync(input.window, { titleBarOverlay: true })
        : Effect.forEach(
            input.appearanceWindows,
            ({ window, titleBarOverlay }) => sync(window, { titleBarOverlay }),
            { discard: true },
          ),
  } satisfies ElectronWindow.ElectronWindow["Service"]);

  // A window that is already "the main window" before this layer is built was
  // opened by an earlier run of the app, so seed the registry with it.
  const appWindowRegistryLayer = Layer.effect(
    DesktopAppWindowRegistry.DesktopAppWindowRegistry,
    Effect.gen(function* () {
      const registry = yield* DesktopAppWindowRegistry.make;
      const existing = yield* Ref.get(input.mainWindow);
      if (Option.isSome(existing)) yield* registry.register(existing.value, null);
      return registry;
    }),
  );

  return DesktopWindow.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerDesktopAssets,
        Layer.succeed(DesktopRendererHistory.DesktopRendererHistory, {
          register: () => Effect.void,
          recordMetrics: () => Effect.void,
          shutdown: Effect.void,
          mainRendererGone: Stream.empty,
        }),
        input.platform === undefined
          ? layerDesktopEnvironment
          : layerDesktopEnvironmentFor(input.platform),
        layerDesktopAppSettings,
        layerDesktopClientSettings,
        layerDesktopServerExposure,
        input.desktopState ?? DesktopState.layer,
        layerElectronApp,
        Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor)({ onSimpleEvent: () => Effect.void }),
        Layer.succeed(ElectronMenu.ElectronMenu, {
          pasteAndMatchStyle: Effect.void,
          setApplicationMenu: () => Effect.void,
          popupTemplate: input.onPopupTemplate ?? (() => Effect.void),
        }),
        Layer.succeed(ElectronShell.ElectronShell, {
          openExternal: (url) =>
            Effect.sync(() => {
              input.openedExternalUrls?.push(url);
              return true;
            }),
          openSystemSettings: () => Effect.succeed(true),
          copyText: input.onCopyText ?? (() => Effect.void),
          showItemInFolder: () => Effect.void,
        } satisfies ElectronShell.ElectronShell["Service"]),
        layerElectronTheme,
        layerElectronWindow,
        appWindowRegistryLayer,
        Layer.succeed(DesktopPrimaryPaste.DesktopPrimaryPaste, {
          enabled: input.primaryPasteEnabled ?? true,
        }),
        Layer.mock(PreviewPasskeys.PreviewPasskeys)({
          bridgeEnabled: input.previewPasskeyBridgeEnabled ?? false,
          installSessionHandlers: () => {},
          attachGuest: () => () => {},
        }),
        Layer.mock(PreviewManager.PreviewManager)({
          getBrowserSession: () => Effect.succeed({} as Electron.Session),
          setMainWindow: (window) =>
            Effect.sync(() => input.previewMainWindows?.push(window)).pipe(
              Effect.andThen(input.setPreviewMainWindow?.(window) ?? Effect.void),
            ),
          prepareWebview: () => Effect.void,
          isBrowserPartition: (partition) => partition.startsWith("persist:t3code-preview-"),
          getBrowserPartition: () => Effect.succeed("persist:t3code-preview-test"),
          reapplyZoom: () =>
            Effect.sync(() => {
              input.previewZoomReapplies?.push(input.window.webContents.getZoomLevel());
            }),
        }),
      ),
    ),
    Layer.merge(DesktopState.layer),
  );
}

const captureOne = DesktopSnapShotId.make("11111111-1111-4111-8111-111111111111");
const captureTwo = DesktopSnapShotId.make("22222222-2222-4222-8222-222222222222");

describe("DesktopWindow", () => {
  it("carries an opaque window scope in the launch query, never in the hash route", () => {
    assert.equal(DesktopWindow.buildDesktopWindowUrl("t3code://app/", {}), "t3code://app/");
    assert.equal(
      DesktopWindow.buildDesktopWindowUrl("t3code://app/", { scope: "collection:abc" }),
      "t3code://app/?scope=collection%3Aabc",
    );
    assert.equal(
      DesktopWindow.buildDesktopWindowUrl("http://127.0.0.1:5733/", { scope: "project:a b" }),
      "http://127.0.0.1:5733/?scope=project%3Aa%20b",
    );
  });

  it("cascades additional windows and keeps them on a display", () => {
    const displays = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    const bounds = { x: 100, y: 80, width: 1100, height: 780 };

    assert.deepEqual(DesktopWindow.cascadeWindowBounds(bounds, 0, displays), bounds);
    assert.deepEqual(DesktopWindow.cascadeWindowBounds(bounds, 1, displays), {
      ...bounds,
      x: 128,
      y: 108,
    });
    // An offset that would push the window off every display keeps the original.
    const nearEdge = { x: 800, y: 290, width: 1100, height: 780 };
    assert.deepEqual(DesktopWindow.cascadeWindowBounds(nearEdge, 1, displays), nearEdge);
    // Sizes without a position (first run) are never cascaded.
    assert.deepEqual(
      DesktopWindow.cascadeWindowBounds(DesktopAppSettings.DEFAULT_MAIN_WINDOW_SIZE, 3, displays),
      DesktopAppSettings.DEFAULT_MAIN_WINDOW_SIZE,
    );
  });

  it.effect("opens a scoped second window beside the main window", () =>
    Effect.gen(function* () {
      const first = makeFakeBrowserWindow();
      const second = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const previewMainWindows: Electron.BrowserWindow[] = [];
      const layer = layerTest({
        window: first.window,
        windows: [first.window, second.window],
        createCount,
        mainWindow,
        createdWindowOptions,
        previewMainWindows,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: { x: 100, y: 80, width: 1100, height: 780 },
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        yield* desktopWindow.create({ scope: "collection:abc" });

        assert.equal(yield* Ref.get(createCount), 2);
        // The second window is a peer, not a replacement.
        assert.strictEqual(Option.getOrThrow(yield* Ref.get(mainWindow)), first.window);
        assert.deepEqual(first.loadURL.mock.calls, [["t3code-dev://app/"]]);
        assert.deepEqual(second.loadURL.mock.calls, [["t3code-dev://app/?scope=collection%3Aabc"]]);
        assert.deepEqual(
          createdWindowOptions.map(({ x, y }) => ({ x, y })),
          [
            { x: 100, y: 80 },
            { x: 128, y: 108 },
          ],
        );
        // The preview stays with the window that hosts its guests.
        assert.deepEqual(previewMainWindows, [first.window]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("hands the preview manager a successor only when its host window closes", () =>
    Effect.gen(function* () {
      const first = makeFakeBrowserWindow();
      const second = makeFakeBrowserWindow();
      const third = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const previewMainWindows: Electron.BrowserWindow[] = [];
      const layer = layerTest({
        window: first.window,
        windows: [first.window, second.window, third.window],
        createCount,
        mainWindow,
        previewMainWindows,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        yield* desktopWindow.create({});

        // Closing a peer window leaves the main window and the preview alone.
        second.isDestroyed.mockReturnValue(true);
        second.windowListeners.get("closed")?.();
        yield* Effect.yieldNow;
        assert.strictEqual(Option.getOrThrow(yield* Ref.get(mainWindow)), first.window);
        assert.deepEqual(previewMainWindows, [first.window]);

        // Closing the main window hands both the preview and the "main" role
        // (SSH prompts, activation, snapshot IPC) to the survivor.
        yield* desktopWindow.create({});
        first.isDestroyed.mockReturnValue(true);
        first.windowListeners.get("closed")?.();
        yield* Effect.yieldNow;
        assert.strictEqual(Option.getOrThrow(yield* Ref.get(mainWindow)), third.window);
        assert.deepEqual(previewMainWindows, [first.window, third.window]);

        // Closing the last window leaves no main behind.
        third.isDestroyed.mockReturnValue(true);
        third.windowListeners.get("closed")?.();
        yield* Effect.yieldNow;
        assert.isTrue(Option.isNone(yield* Ref.get(mainWindow)));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("shows native context menus for browser guests and sign-in popups", () =>
    Effect.gen(function* () {
      const host = makeFakeBrowserWindow();
      const popup = makeFakeBrowserWindow();
      let focusedContents: unknown = host.window.webContents;
      const makeContents = () => {
        const contents = Object.assign(new NodeEvents.EventEmitter(), {
          mainFrame: {
            routingId: 7,
            isDestroyed: vi.fn(() => false),
          } as unknown as Electron.WebFrameMain,
          isDestroyed: vi.fn(() => false),
          focus: vi.fn(() => {
            focusedContents = contents;
          }),
          copyImageAt: vi.fn(),
          replaceMisspelling: vi.fn(),
        });
        return contents;
      };
      const guest = makeContents();
      const popupContents = makeContents();
      const popupWindow = { ...popup.window, webContents: popupContents };
      const menus = yield* Queue.unbounded<{
        input: ElectronMenu.ElectronMenuTemplateInput;
        focusedContents: unknown;
      }>();
      const copiedTexts = yield* Queue.unbounded<string>();
      const layer = layerTest({
        window: host.window,
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
        onCopyText: (text) => Queue.offer(copiedTexts, text).pipe(Effect.asVoid),
        onPopupTemplate: (input) =>
          Queue.offer(menus, { input, focusedContents }).pipe(Effect.asVoid),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        const attach = host.webContentsListeners.get("did-attach-webview");
        assert.isDefined(attach);
        attach({}, guest);
        attach({}, guest);
        guest.emit("did-create-window", popupWindow);
        guest.emit("did-create-window", popupWindow);

        for (const [contents, owner] of [
          [guest, host.window],
          [popupContents, popupWindow],
        ] as const) {
          const frame = { routingId: 7 } as Electron.WebFrameMain;
          const preventDefault = vi.fn();
          const params = {
            frame,
            x: 12,
            y: 34,
            misspelledWord: "helo",
            dictionarySuggestions: ["hello"],
            linkURL: "",
            mediaType: "none",
            editFlags: { canCut: false, canCopy: true, canPaste: true, canSelectAll: true },
          };
          focusedContents = host.window.webContents;
          contents.emit("context-menu", { preventDefault }, params);
          const menu = yield* Queue.take(menus);
          assert.strictEqual(menu.input.window, owner);
          assert.strictEqual(menu.input.frame, frame);
          assert.strictEqual(menu.focusedContents, contents);
          assert.equal(preventDefault.mock.calls.length, 1);
          assert.deepEqual(
            menu.input.template.filter((item) => item.role),
            [
              { role: "cut", label: "Cut", enabled: false },
              { role: "copy", label: "Copy", enabled: true },
              { role: "paste", label: "Paste", enabled: true },
              { role: "selectAll", label: "Select All", enabled: true },
            ],
          );
          const correction = menu.input.template.find((item) => item.label === "hello");
          assert.isDefined(correction?.click);
          correction.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          assert.deepEqual(contents.replaceMisspelling.mock.calls, [["hello"]]);

          contents.emit(
            "context-menu",
            { preventDefault },
            {
              ...params,
              frame: contents.mainFrame,
              misspelledWord: "",
              dictionarySuggestions: [],
              mediaType: "image",
              linkURL: "https://example.com/image.png",
            },
          );
          const imageMenu = (yield* Queue.take(menus)).input;
          assert.strictEqual(imageMenu.frame, contents.mainFrame);
          const copyImage = imageMenu.template.find((item) => item.label === "Copy Image");
          const copyLink = imageMenu.template.find((item) => item.label === "Copy Link");
          assert.isDefined(copyImage?.click);
          assert.isDefined(copyLink?.click);
          copyImage.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          copyLink.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          assert.deepEqual(contents.copyImageAt.mock.calls, [[12, 34]]);
          assert.equal(yield* Queue.take(copiedTexts), "https://example.com/image.png");

          contents.isDestroyed.mockReturnValue(true);
          correction.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          copyImage.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          assert.equal(contents.replaceMisspelling.mock.calls.length, 1);
          assert.equal(contents.copyImageAt.mock.calls.length, 1);
          assert.equal(yield* Queue.size(menus), 0);
        }
      }).pipe(Effect.provide(layer));
    }),
  );

  it("leaves fullscreen before concealing a pending quit", () => {
    const fakeWindow = makeFakeBrowserWindow();

    DesktopWindow.concealPendingQuitWindow(fakeWindow.window);
    assert.deepEqual(fakeWindow.setOpacity.mock.calls, [[0]]);

    fakeWindow.setOpacity.mockClear();
    fakeWindow.isFullScreen.mockReturnValue(true);
    DesktopWindow.concealPendingQuitWindow(fakeWindow.window);
    assert.deepEqual(fakeWindow.setFullScreen.mock.calls, [[false]]);
    assert.deepEqual(fakeWindow.setOpacity.mock.calls, [[0]]);

    fakeWindow.setOpacity.mockClear();
    fakeWindow.isFullScreen.mockReturnValue(false);
    fakeWindow.isDestroyed.mockReturnValue(true);
    DesktopWindow.concealPendingQuitWindow(fakeWindow.window);
    assert.equal(fakeWindow.setOpacity.mock.calls.length, 0);
  });

  it("restores bounds only when the window fits within a connected display", () => {
    const persistedBounds = { x: 2040, y: 80, width: 1320, height: 880 };
    const displays = [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 2560, height: 1440 },
    ];

    assert.deepEqual(
      DesktopWindow.resolveInitialMainWindowBounds(persistedBounds, displays),
      persistedBounds,
    );
    assert.deepEqual(
      DesktopWindow.resolveInitialMainWindowBounds(persistedBounds, [displays[0]!]),
      DesktopAppSettings.DEFAULT_MAIN_WINDOW_SIZE,
    );
  });

  it("rejects renderer navigations whose origin only serializes as null", () => {
    for (const applicationUrl of ["t3code://app/", "t3code-dev://app/"]) {
      assert.isTrue(
        DesktopWindow.isSameOriginRendererNavigation({
          applicationUrl,
          navigationUrl: `${applicationUrl}threads?id=1#latest`,
        }),
        applicationUrl,
      );
    }
    for (const navigationUrl of [
      "t3code://other/",
      "t3code://app.example/",
      "t3code://app:8080/",
      "t3code://user@other/",
      "t3code:app",
      "t3code-dev://app/",
      "file:///etc/passwd",
      "data:text/html,<p>hi</p>",
      "javascript:alert(1)",
      "about:blank",
      "blob:t3code://app/0b5e2c4a",
    ]) {
      assert.isFalse(
        DesktopWindow.isSameOriginRendererNavigation({
          applicationUrl: "t3code://app/",
          navigationUrl,
        }),
        navigationUrl,
      );
    }
    assert.isFalse(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: "data:text/html,app",
        navigationUrl: "data:text/html,other",
      }),
    );
  });

  it.effect(
    "opens and reopens the window without backend readiness when local execution is disabled",
    () =>
      Effect.gen(function* () {
        const fakeWindow = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const layer = layerTest({
          window: fakeWindow.window,
          createCount,
          mainWindow,
          createdWindowOptions: [],
          desktopSettings: {
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
            localEnvironmentEnabled: false,
          },
        });
        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.createMainIfBackendReady;
          assert.equal(yield* Ref.get(createCount), 1);
          // The user closed the window: it is gone, not merely unregistered.
          fakeWindow.isDestroyed.mockReturnValue(true);
          yield* Ref.set(mainWindow, Option.none());
          yield* desktopWindow.activate;
          assert.equal(yield* Ref.get(createCount), 2);
          yield* Ref.set(mainWindow, Option.none());
          yield* desktopWindow.dispatchMenuAction("new-thread");
          assert.equal(yield* Ref.get(createCount), 3);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each(["renderer", "backend"] as const)(
    "reveals the painted boot shell when %s becomes ready first",
    (first) =>
      Effect.gen(function* () {
        const fake = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const reveal = vi.fn();
        const painted = Promise.withResolvers<void>();
        yield* Effect.gen(function* () {
          const windows = yield* DesktopWindow.DesktopWindow;
          yield* windows.ensureMain;
          assert.equal(fake.loadURL.mock.calls.length, 1);
          yield* windows.activate;
          yield* windows.revealOrCreateMain;
          yield* windows.dispatchMenuAction("open-settings");
          assert.equal(reveal.mock.calls.length, 0);
          if (first === "backend") {
            yield* windows.handleBackendReady(new URL("http://127.0.0.1:3773"));
            assert.equal(reveal.mock.calls.length, 0);
          }
          fake.windowListeners.get("ready-to-show")?.();
          yield* Effect.promise(() => painted.promise);
          assert.equal(reveal.mock.calls.length, 1);
          yield* windows.handleBackendReady(new URL("http://127.0.0.1:3773"));
          assert.equal(yield* Ref.get(createCount), 1);
          assert.equal(reveal.mock.calls.length, 1);
          yield* windows.handleBackendNotReady;
          yield* windows.activate;
          assert.equal(reveal.mock.calls.length, 2);
        }).pipe(
          Effect.provide(
            layerTest({
              window: fake.window,
              createCount,
              mainWindow,
              onReveal: () => {
                reveal();
                painted.resolve();
              },
            }),
          ),
        );
      }),
  );

  it.effect("leaves Cmd+W to the renderer and blocks repeated presses", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        const beforeInput = fakeWindow.webContentsListeners.get("before-input-event");
        if (!beforeInput) {
          return yield* Effect.die("before-input-event listener was not registered");
        }

        let prevented = false;
        const event = { preventDefault: () => (prevented = true) };
        const input = {
          type: "keyDown",
          isAutoRepeat: true,
          key: "W",
          meta: true,
          control: false,
          alt: false,
          shift: false,
        };
        beforeInput(event, input);
        assert.isTrue(prevented);

        prevented = false;
        beforeInput(event, { ...input, isAutoRepeat: false });
        assert.isFalse(prevented);

        prevented = false;
        beforeInput(event, { ...input, meta: false });
        assert.isFalse(prevented);

        assert.deepEqual(
          fakeWindow.setIgnoreMenuShortcuts.mock.calls.map(([ignore]) => ignore),
          [true, true, false],
        );
        beforeInput(event, { ...input, key: "r", isAutoRepeat: false });
        assert.isFalse(fakeWindow.setIgnoreMenuShortcuts.mock.lastCall?.[0]);
      }).pipe(Effect.provide(layer));
    }),
  );

  // Chromium hands the main window's zoom level down to embedded preview
  // guests, so every app zoom has to put the preview browser back at its own
  // zoom or zooming the UI drags the previewed page with it.
  it.effect("zooms main with a focused popup and reapplies preview zoom", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const popup = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const previewZoomReapplies: number[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        previewZoomReapplies,
        focusedWindow: popup.window,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        yield* desktopWindow.zoomMain("out");
        yield* desktopWindow.zoomMain("out");
        yield* desktopWindow.zoomMain("in");
        yield* desktopWindow.zoomMain("reset");

        assert.deepEqual(
          fakeWindow.setZoomLevel.mock.calls.map(([level]) => level),
          [-0.5, -1, -0.5, 0],
        );
        assert.deepEqual(previewZoomReapplies, [-0.5, -1, -0.5, 0]);
        assert.equal(popup.setZoomLevel.mock.calls.length, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("routes menu commands to the main window even when a popup has focus", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const popup = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        focusedWindow: popup.window,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        yield* desktopWindow.runFocusedContentsCommand("reload");
        yield* desktopWindow.runFocusedContentsCommand("forceReload");
        yield* desktopWindow.runFocusedContentsCommand("toggleDevTools");
        yield* desktopWindow.dispatchMenuAction("open-settings");

        assert.deepEqual(fakeWindow.send.mock.calls, [["desktop:menu-action", "open-settings"]]);
        assert.equal(popup.send.mock.calls.length, 0);
        assert.equal(fakeWindow.reload.mock.calls.length, 1);
        assert.equal(fakeWindow.reloadIgnoringCache.mock.calls.length, 1);
        assert.equal(fakeWindow.toggleDevTools.mock.calls.length, 1);
        assert.equal(popup.reload.mock.calls.length, 0);
        assert.equal(popup.reloadIgnoringCache.mock.calls.length, 0);
        assert.equal(popup.toggleDevTools.mock.calls.length, 0);

        const openSettingsWhileLoading = Effect.gen(function* () {
          fakeWindow.window.webContents.isLoadingMainFrame = () => true;
          yield* desktopWindow.dispatchMenuAction("open-settings");
          fakeWindow.webContentsOnce.mock.calls.findLast(
            ([name]) => name === "did-finish-load",
          )?.[1]();
        });
        // A reload keeps its page and gets the message; a new window opens at Settings.
        yield* openSettingsWhileLoading;
        assert.equal(fakeWindow.send.mock.calls.length, 2);
        assert.equal(fakeWindow.loadURL.mock.lastCall?.[0], "t3code-dev://app/");
        fakeWindow.isDestroyed.mockReturnValue(true);
        fakeWindow.windowListeners.get("closed")?.();
        yield* Effect.yieldNow;
        fakeWindow.isDestroyed.mockReturnValue(false);
        yield* openSettingsWhileLoading;
        assert.equal(fakeWindow.send.mock.calls.length, 2);
        assert.equal(fakeWindow.loadURL.mock.lastCall?.[0], "t3code-dev://app/#/settings");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("runs menu commands in the app window in use and app reloads in every window", () =>
    Effect.gen(function* () {
      const first = makeFakeBrowserWindow();
      const second = makeFakeBrowserWindow();
      const popout = makeFakeBrowserWindow();
      const layer = layerTest({
        window: first.window,
        windows: [first.window, second.window],
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        yield* desktopWindow.create({});

        vi.mocked(second.window.isFocused).mockReturnValue(true);
        yield* desktopWindow.runFocusedContentsCommand("reload");
        yield* desktopWindow.zoomMain("in");
        assert.equal(second.reload.mock.calls.length, 1);
        assert.deepEqual(second.setZoomLevel.mock.calls, [[0.5]]);
        assert.equal(first.reload.mock.calls.length, 0);
        assert.equal(first.setZoomLevel.mock.calls.length, 0);

        // A focused pop-out belongs to the window that drew it, not the window used before it.
        vi.mocked(second.window.isFocused).mockReturnValue(false);
        const didCreateWindow = first.webContentsListeners.get("did-create-window");
        if (!didCreateWindow) return yield* Effect.die("did-create-window was not registered");
        didCreateWindow(popout.window, { frameName: "t3-thread-popout:1" });
        const popoutFocus = popout.windowListeners.get("focus");
        if (!popoutFocus) return yield* Effect.die("pop-out focus listener was not registered");
        popoutFocus();
        yield* desktopWindow.runFocusedContentsCommand("toggleDevTools");
        assert.equal(first.toggleDevTools.mock.calls.length, 1);
        assert.equal(second.toggleDevTools.mock.calls.length, 0);

        yield* desktopWindow.runMainContentsCommand("forceReload");
        assert.equal(first.reloadIgnoringCache.mock.calls.length, 1);
        assert.equal(second.reloadIgnoringCache.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("does not open main or splash windows once quitting has started", () =>
    Effect.gen(function* () {
      const fake = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      yield* Effect.gen(function* () {
        const windows = yield* DesktopWindow.DesktopWindow;
        const state = yield* DesktopState.DesktopState;
        yield* Ref.set(state.quitting, true);

        yield* windows.showConnectingSplash;
        yield* windows.handleBackendReady(new URL("http://127.0.0.1:3773"));
        yield* windows.activate;
        yield* windows.dispatchMenuAction("open-settings");
        for (const creation of [
          windows.createMain,
          windows.ensureMain,
          windows.revealOrCreateMain,
        ]) {
          assert.isTrue(Exit.isFailure(yield* Effect.exit(creation)));
        }

        assert.equal(yield* Ref.get(createCount), 0);
        assert.isTrue(Option.isNone(yield* Ref.get(mainWindow)));
        assert.equal(fake.send.mock.calls.length, 0);
      }).pipe(Effect.provide(layerTest({ window: fake.window, createCount, mainWindow })));
    }),
  );

  it.effect("persists normal bounds and state for a maximized window", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.isMaximized.mockReturnValue(true);
      fakeWindow.getBounds.mockReturnValue({ x: 0, y: 0, width: 1920, height: 1080 });
      fakeWindow.getNormalBounds.mockReturnValue({ x: 220, y: 140, width: 1380, height: 920 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const mainWindowMaximizedUpdates: boolean[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
        mainWindowMaximizedUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        const close = fakeWindow.windowListeners.get("close");
        if (!close) {
          return yield* Effect.die("window close listener was not registered");
        }
        close();
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(mainWindowBoundsUpdates, [{ x: 220, y: 140, width: 1380, height: 920 }]);
        assert.deepEqual(mainWindowMaximizedUpdates, [true]);
        assert.equal(fakeWindow.getNormalBounds.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([{ normal: "on display 1", width: 1920, height: 1080, x: 220 }])(
    "persists bounds on the display a maximized window was moved to ($width x $height, normal $normal)",
    ({ width, height, x }) =>
      Effect.gen(function* () {
        const displayOne = { x: 0, y: 0, width: 1920, height: 1080 };
        const displayTwo = { x: 1920, y: 0, width, height };
        const getAllDisplays = vi.mocked(Electron.screen.getAllDisplays);
        getAllDisplays.mockReturnValue([
          { bounds: displayOne, workArea: displayOne },
          { bounds: displayTwo, workArea: displayTwo },
        ] as unknown as Electron.Display[]);
        const fakeWindow = makeFakeBrowserWindow();
        fakeWindow.isMaximized.mockReturnValue(true);
        fakeWindow.getBounds.mockReturnValue(displayTwo);
        fakeWindow.getNormalBounds.mockReturnValue({ x, y: 140, width: 1380, height: 920 });
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
        const mainWindowMaximizedUpdates: boolean[] = [];
        const layer = layerTest({
          window: fakeWindow.window,
          createCount,
          mainWindow,
          mainWindowBoundsUpdates,
          mainWindowMaximizedUpdates,
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

          const move = fakeWindow.windowListeners.get("move");
          if (!move) {
            return yield* Effect.die("window move listener was not registered");
          }
          move();
          yield* TestClock.adjust(500);
          yield* Effect.promise(() => Promise.resolve());

          const persisted = mainWindowBoundsUpdates.at(-1);
          assert.isDefined(persisted, "maximized window bounds were not persisted");
          const persistedDisplay = [displayOne, displayTwo].findIndex(
            (display) =>
              persisted.x >= display.x &&
              persisted.y >= display.y &&
              persisted.x + persisted.width <= display.x + display.width &&
              persisted.y + persisted.height <= display.y + display.height,
          );
          assert.equal(
            persistedDisplay,
            1,
            `window maximized on display 2 persisted bounds ${JSON.stringify(persisted)}, which restore on display ${persistedDisplay + 1}`,
          );
          assert.deepEqual(mainWindowMaximizedUpdates, [true]);
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(Effect.sync(() => getAllDisplays.mockReset())),
        );
      }),
  );

  it.effect(
    "keeps a window unmaximized after its display was removed inside the remaining one",
    () =>
      Effect.gen(function* () {
        const workArea = { x: 0, y: 33, width: 1512, height: 949 };
        const display = { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea };
        const removedBounds = { x: 0, y: -1080, width: 1920, height: 1080 };
        const removedDisplay = { id: 2, bounds: removedBounds, workArea: removedBounds };
        const getAllDisplays = vi.mocked(Electron.screen.getAllDisplays);
        const getDisplayMatching = vi.mocked(Electron.screen.getDisplayMatching);
        const initialDisplayMatching = getDisplayMatching.getMockImplementation()!;
        getAllDisplays.mockReturnValue([display, removedDisplay] as unknown as Electron.Display[]);
        getDisplayMatching.mockReturnValue(display as unknown as Electron.Display);
        const fakeWindow = makeFakeBrowserWindow();
        let bounds: Electron.Rectangle = removedBounds;
        fakeWindow.getBounds.mockImplementation(() => bounds);
        fakeWindow.setBounds.mockImplementation((next: Partial<Electron.Rectangle>) => {
          bounds = { ...bounds, ...next };
        });
        fakeWindow.isMaximized.mockReturnValue(true);
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
        const layer = layerTest({
          window: fakeWindow.window,
          createCount,
          mainWindow,
          mainWindowBoundsUpdates,
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

          fakeWindow.windowListeners.get("maximize")?.();
          getAllDisplays.mockReturnValue([display] as unknown as Electron.Display[]);
          bounds = workArea;
          fakeWindow.windowListeners.get("maximize")?.();

          // macOS restores the removed display's frame, limiting its height but not its width.
          fakeWindow.isMaximized.mockReturnValue(false);
          bounds = { x: 0, y: 33, width: 1920, height: 949 };
          fakeWindow.windowListeners.get("resize")?.();
          fakeWindow.windowListeners.get("unmaximize")?.();
          yield* TestClock.adjust(500);
          yield* Effect.promise(() => Promise.resolve());

          const persisted = mainWindowBoundsUpdates.at(-1);
          assert.isDefined(persisted);
          for (const actual of [bounds, persisted]) {
            assert.isAtLeast(actual.x, workArea.x);
            assert.isAtMost(actual.x + actual.width, workArea.x + workArea.width);
          }
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(
            Effect.sync(() => {
              getAllDisplays.mockReset();
              getDisplayMatching.mockImplementation(initialDisplayMatching);
            }),
          ),
        );
      }),
  );

  it.effect.each([
    { closeToTray: true, quitting: false, sessionEnding: false, expectHidden: true },
    { closeToTray: false, quitting: false, sessionEnding: false, expectHidden: false },
    { closeToTray: true, quitting: true, sessionEnding: false, expectHidden: false },
    { closeToTray: true, quitting: false, sessionEnding: true, expectHidden: false },
  ] as const)(
    "hides instead of closing only while the tray owns the app (closeToTray=$closeToTray quitting=$quitting sessionEnding=$sessionEnding)",
    ({ closeToTray, quitting, sessionEnding, expectHidden }) =>
      Effect.gen(function* () {
        const fakeWindow = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          const state = yield* DesktopState.DesktopState;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
          // Quitting before creation blocks the window; flip the refs after it exists.
          yield* Ref.set(state.closeToTray, closeToTray);
          yield* Ref.set(state.quitting, quitting);

          const close = fakeWindow.windowListeners.get("close");
          const sessionEnd = fakeWindow.windowListeners.get("session-end");
          if (!close) {
            return yield* Effect.die("window lifecycle listeners were not registered");
          }
          fakeWindow.windowListeners.get("query-session-end")?.();
          if (sessionEnding) sessionEnd?.();
          const preventDefault = vi.fn();
          close({ preventDefault });
          yield* Effect.promise(() => Promise.resolve());

          assert.equal(preventDefault.mock.calls.length, expectHidden ? 1 : 0);
          assert.equal(fakeWindow.hide.mock.calls.length, expectHidden ? 1 : 0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("keeps only the last window in the tray and closes the others for good", () =>
    Effect.gen(function* () {
      const first = makeFakeBrowserWindow();
      const second = makeFakeBrowserWindow();
      const layer = layerTest({
        window: first.window,
        windows: [first.window, second.window],
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        const state = yield* DesktopState.DesktopState;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        yield* desktopWindow.create({});
        yield* Ref.set(state.closeToTray, true);

        const closeFirst = vi.fn();
        first.windowListeners.get("close")?.({ preventDefault: closeFirst });
        assert.equal(closeFirst.mock.calls.length, 0);
        assert.equal(first.hide.mock.calls.length, 0);
        vi.mocked(first.window.isDestroyed).mockReturnValue(true);
        first.windowListeners.get("closed")?.();

        const closeSecond = vi.fn();
        second.windowListeners.get("close")?.({ preventDefault: closeSecond });
        assert.equal(closeSecond.mock.calls.length, 1);
        assert.equal(second.hide.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([{ available: true }, { available: false }] as const)(
    "on Linux, closing to the tray never hides the window without a tray host (available=$available)",
    ({ available }) =>
      Effect.gen(function* () {
        trayHost.available = available;
        const fakeWindow = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const layer = layerTest({
          window: fakeWindow.window,
          createCount,
          mainWindow,
          platform: "linux",
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          const state = yield* DesktopState.DesktopState;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
          yield* Ref.set(state.closeToTray, true);

          const close = fakeWindow.windowListeners.get("close");
          if (!close) return yield* Effect.die("the close listener was not registered");
          close({ preventDefault: vi.fn() });
          assert.equal(fakeWindow.hide.mock.calls.length, available ? 1 : 0);
          assert.equal(fakeWindow.close.mock.calls.length, available ? 0 : 1);

          // Electron emits close again for the window.close() above; that one must go through.
          const preventDefault = vi.fn();
          close({ preventDefault });
          assert.equal(preventDefault.mock.calls.length, available ? 1 : 0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "brings the window back after the renderer dies more often than the reload budget",
    () =>
      Effect.gen(function* () {
        const fakeWindow = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

          const renderProcessGone = fakeWindow.webContentsListeners.get("render-process-gone");
          if (!renderProcessGone) {
            return yield* Effect.die("render-process-gone listener was not registered");
          }
          for (let crash = 1; crash <= 4; crash++) {
            const loadsBefore = fakeWindow.loadURL.mock.calls.length;
            renderProcessGone({}, { reason: "oom", exitCode: -536870904 });
            yield* TestClock.adjust(crash < 4 ? 1_000 : 60_000);
            yield* Effect.promise(() => Promise.resolve());
            assert.isAbove(
              fakeWindow.loadURL.mock.calls.length,
              loadsBefore,
              `window shows nothing after renderer crash ${crash}`,
            );
          }
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([
    {
      primaryPasteEnabled: false,
      expected: [PASSKEY_BRIDGE_ARGUMENT, PRIMARY_PASTE_DISABLED_ARGUMENT],
    },
  ])(
    "isolates preview guests and passes them the primary-paste setting (enabled: $primaryPasteEnabled)",
    ({ primaryPasteEnabled, expected }) =>
      Effect.gen(function* () {
        const fakeWindow = makeFakeBrowserWindow();
        const layer = layerTest({
          window: fakeWindow.window,
          createCount: yield* Ref.make(0),
          mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
          primaryPasteEnabled,
          previewPasskeyBridgeEnabled: true,
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

          const willAttachWebview = fakeWindow.webContentsListeners.get("will-attach-webview");
          if (!willAttachWebview) {
            return yield* Effect.die("will-attach-webview listener was not registered");
          }
          const webPreferences: Electron.WebPreferences = { preload: "/repo/elsewhere/other.cjs" };
          willAttachWebview({ preventDefault: () => {} }, webPreferences, {
            partition: "persist:t3code-preview-test",
          });

          assert.deepEqual(webPreferences.additionalArguments, expected);
          assert.isTrue(webPreferences.contextIsolation);
          assert.equal(webPreferences.zoomMode, "isolated");
          assert.equal(
            webPreferences.preload,
            "/repo/apps/desktop/dist-electron/preview-pick-preload.cjs",
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("opens safe off-origin renderer navigations in the system browser", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const openedExternalUrls: unknown[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        openedExternalUrls,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        const willNavigate = fakeWindow.webContentsListeners.get("will-navigate");
        if (!willNavigate) {
          return yield* Effect.die("will-navigate listener was not registered");
        }
        for (const [url, expectedPrevented] of [
          ["t3code-dev://app/threads?id=1#latest", false],
          ["t3code-dev://other/", true],
          ["t3code://app/", true],
        ] as const) {
          const preventDefault = vi.fn();
          willNavigate({ preventDefault }, url);
          assert.equal(preventDefault.mock.calls.length, expectedPrevented ? 1 : 0, url);
        }
        assert.deepEqual(openedExternalUrls, []);

        let prevented = false;
        willNavigate(
          {
            preventDefault: () => {
              prevented = true;
            },
          },
          "https://accounts.microsoft.com/oauth",
        );
        yield* Effect.promise(() => Promise.resolve());

        assert.isTrue(prevented);
        assert.deepEqual(openedExternalUrls, ["https://accounts.microsoft.com/oauth"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("opens only web links from popups and declines external-protocol navigations", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const secondWindow = makeFakeBrowserWindow();
      const openedExternalUrls: unknown[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        windows: [fakeWindow.window, secondWindow.window],
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
        openedExternalUrls,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        yield* desktopWindow.create({});

        const openHandler = vi.mocked(fakeWindow.window.webContents.setWindowOpenHandler).mock
          .lastCall?.[0];
        const secondOpenHandler = vi.mocked(secondWindow.window.webContents.setWindowOpenHandler)
          .mock.lastCall?.[0];
        if (!openHandler || !secondOpenHandler) {
          return yield* Effect.die("window open handlers were not registered");
        }
        for (const url of [
          "vscode://file/home/user/project/readme.md",
          "vscode://vscode-remote/ssh-remote+remote.example/home/user/project",
          "zed://ssh/remote.example/home/user/project",
          "jetbrains://gateway/ssh/environment?h=remote.example",
          "grokbot://app/v1/prompt?text=hi",
          "https://example.com/docs",
        ]) {
          assert.deepEqual(
            openHandler({ url } as Electron.HandlerDetails),
            { action: "deny" },
            url,
          );
        }
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(openedExternalUrls, ["https://example.com/docs"]);

        // A thread pop-out needs a ticket for its exact name, and a ticket buys one window.
        const popout = {
          url: "about:blank",
          frameName: "t3-thread-popout:1",
        } as Electron.HandlerDetails;
        assert.deepEqual(openHandler(popout), { action: "deny" });
        yield* desktopWindow.allowThreadPopout(fakeWindow.window, "t3-thread-popout:1");
        assert.deepEqual(openHandler({ ...popout, frameName: "other" }), { action: "deny" });
        // Renderers number pop-outs independently, so the same name in another app window
        // must not consume this window's one-shot ticket.
        assert.deepEqual(secondOpenHandler(popout), { action: "deny" });
        const admitted = openHandler(popout);
        assert.strictEqual(admitted.action, "allow");
        // It has the main window's title bar, and fits a display narrower than its default size.
        const options =
          admitted.action === "allow" ? admitted.overrideBrowserWindowOptions : undefined;
        assert.deepEqual(
          [options?.width, options?.height, options?.titleBarStyle],
          [1024, 800, "hiddenInset"],
        );
        assert.deepEqual(openHandler(popout), { action: "deny" });
        yield* desktopWindow.allowThreadPopout(secondWindow.window, "t3-thread-popout:1");
        assert.strictEqual(secondOpenHandler(popout).action, "allow");

        const answerPermission = vi.mocked(
          fakeWindow.window.webContents.session.setPermissionRequestHandler,
        ).mock.lastCall?.[0];
        if (!answerPermission) {
          return yield* Effect.die("permission request handler was not registered");
        }
        const answers = (["openExternal", "media"] as const).map((permission) => {
          const callback = vi.fn();
          answerPermission(fakeWindow.window.webContents, permission, callback, {
            isMainFrame: false,
            requestingUrl: "http://127.0.0.1:3773/api/assets/token/page.html",
          });
          return callback.mock.lastCall?.[0];
        });
        assert.deepEqual(answers, [false, true]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("delivers capture completion and late errors without taking focus back", () =>
    Effect.gen(function* () {
      const operations: Array<string> = [];
      let foreground = "Discord";
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.send.mockImplementation(() => {
        operations.push("send");
      });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        onReveal: () => {
          foreground = "T3 Code";
          operations.push("reveal");
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        operations.length = 0;
        foreground = "Discord";
        yield* desktopWindow.dispatchSnapShotEvent({ type: "started", id: captureOne });
        assert.equal(foreground, "T3 Code");
        foreground = "Explorer";
        yield* desktopWindow.dispatchSnapShotEvent({ type: "ready", id: captureOne });
        yield* desktopWindow.dispatchSnapShotEvent({ type: "failed", id: captureTwo });

        assert.equal(foreground, "Explorer");
        assert.deepEqual(operations, ["send", "reveal", "send", "send"]);
        assert.deepEqual(fakeWindow.send.mock.calls, [
          [SNAP_SHOT_EVENT_CHANNEL, { type: "started", id: captureOne }],
          [SNAP_SHOT_EVENT_CHANNEL, { type: "ready", id: captureOne }],
          [SNAP_SHOT_EVENT_CHANNEL, { type: "failed", id: captureTwo }],
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("brings the window last worked in forward for a capture", () =>
    Effect.gen(function* () {
      const main = makeFakeBrowserWindow();
      const popout = makeFakeBrowserWindow();
      const revealed: Array<string> = [];
      const layer = layerTest({
        window: main.window,
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
        onReveal: (window) => revealed.push(window === popout.window ? "popout" : "main"),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        main.windowListeners.get("ready-to-show")?.();
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        main.webContentsListeners.get("did-create-window")?.(popout.window, {
          frameName: "t3-thread-popout:1",
        });
        const capture = Effect.gen(function* () {
          revealed.length = 0;
          yield* desktopWindow.dispatchSnapShotEvent({ type: "started", id: captureOne });
          yield* desktopWindow.activateForCapture;
          return [...revealed];
        });

        popout.windowListeners.get("focus")?.();
        assert.deepEqual(yield* capture, ["popout", "popout"]);
        main.windowListeners.get("focus")?.();
        assert.deepEqual(yield* capture, ["main", "main"]);
        popout.windowListeners.get("focus")?.();
        popout.windowListeners.get("closed")?.();
        assert.deepEqual(yield* capture, ["main", "main"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { platform: "linux" as const, expectedHeight: 52 },
    { platform: "win32" as const, expectedHeight: 40 },
  ])(
    "sets titleBarOverlay height to $expectedHeight on $platform",
    ({ platform, expectedHeight }) =>
      Effect.gen(function* () {
        const fakeWindow = makeFakeBrowserWindow();
        const createdWindowOptions: Array<Electron.BrowserWindowConstructorOptions> = [];
        const layer = layerTest({
          window: fakeWindow.window,
          createCount: yield* Ref.make(0),
          mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
          platform,
          createdWindowOptions,
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.createMain;
        }).pipe(Effect.provide(layer));

        assert.equal(createdWindowOptions.length, 1);
        const overlay = createdWindowOptions[0]?.titleBarOverlay;
        assert.isObject(overlay);
        if (typeof overlay === "object") {
          assert.equal(overlay.height, expectedHeight);
        }
      }),
  );

  it.effect("conceals pop-out windows with the main window during hold-to-quit", () =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      const fakeWindow = makeFakeBrowserWindow();
      const popout = makeFakeBrowserWindow();
      const layer = layerTest({
        window: fakeWindow.window,
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        const didCreateWindow = fakeWindow.webContentsListeners.get("did-create-window");
        if (!didCreateWindow) {
          return yield* Effect.die("did-create-window listener was not registered");
        }
        didCreateWindow(popout.window, { frameName: "t3-thread-popout:1" });

        const popoutBeforeInput = popout.webContentsListeners.get("before-input-event");
        if (!popoutBeforeInput) {
          return yield* Effect.die("popout before-input-event listener was not registered");
        }

        const keyDown = {
          type: "keyDown",
          key: "q",
          code: "KeyQ",
          meta: true,
          control: false,
          alt: false,
          shift: false,
          isAutoRepeat: false,
        };
        popoutBeforeInput({ preventDefault: vi.fn() }, keyDown);
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(fakeWindow.send.mock.calls, [
          [QUIT_SHORTCUT_CHANNEL, { state: "down", mode: "hold" }],
        ]);

        vi.advanceTimersByTime(QUIT_HOLD_DURATION_MS);
        popoutBeforeInput({ preventDefault: vi.fn() }, { ...keyDown, isAutoRepeat: true });

        assert.deepEqual(fakeWindow.setOpacity.mock.calls, [[0]]);
        assert.deepEqual(popout.setOpacity.mock.calls, [[0]]);
      }).pipe(Effect.provide(layer), Effect.ensuring(Effect.sync(() => vi.useRealTimers())));
    }),
  );

  it.effect("opens a thread pop-out beside the ones already open, inside the work area", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const layer = layerTest({
        window: fakeWindow.window,
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        const didCreateWindow = fakeWindow.webContentsListeners.get("did-create-window");
        if (!didCreateWindow) {
          return yield* Effect.die("did-create-window listener was not registered");
        }
        const getDisplayMatching = vi.mocked(Electron.screen.getDisplayMatching);
        const display = getDisplayMatching.getMockImplementation()!;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => getDisplayMatching.mockImplementation(display)),
        );
        getDisplayMatching.mockReturnValue({
          workArea: { x: 0, y: 25, width: 1920, height: 870 },
        } as Electron.Display);

        const open = (index: number) => {
          const popout = makeFakeBrowserWindow();
          let bounds = { x: 420, y: 60, width: 1080, height: 800 };
          popout.getBounds.mockImplementation(() => bounds);
          popout.setBounds.mockImplementation((next: typeof bounds) => {
            bounds = next;
          });
          didCreateWindow(popout.window, { frameName: `t3-thread-popout:${index}` });
          return popout;
        };
        const position = (popout: ReturnType<typeof open>) => {
          const { x, y } = popout.getBounds();
          return { x, y };
        };

        const first = open(1);
        const second = open(2);
        // The third has no room left below, so it starts again from the top.
        assert.deepEqual([first, second, open(3)].map(position), [
          { x: 420, y: 60 },
          { x: 448, y: 88 },
          { x: 476, y: 25 },
        ]);

        // Every step to the right of the first would fully cover the smaller second one.
        first.setBounds({ x: 400, y: 60, width: 1080, height: 800 });
        second.setBounds({ x: 900, y: 150, width: 620, height: 500 });
        assert.deepEqual(position(open(4)), { x: 0, y: 81 });
      }).pipe(Effect.provide(layer), Effect.scoped);
    }),
  );

  it.effect("handles the quit shortcut only from a focused Browser page", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const layer = layerTest({
        window: fakeWindow.window,
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        const didAttachWebview = fakeWindow.webContentsListeners.get("did-attach-webview");
        if (!didAttachWebview) {
          return yield* Effect.die("did-attach-webview listener was not registered");
        }
        const guestListeners = new Map<string, (...args: readonly unknown[]) => void>();
        let focused = false;
        const guest = {
          focusedFrame: {},
          isFocused: () => focused,
          on: (eventName: string, listener: (...args: readonly unknown[]) => void) => {
            guestListeners.set(eventName, listener);
          },
        };
        didAttachWebview({}, guest);
        const guestBeforeInput = guestListeners.get("before-input-event");
        if (!guestBeforeInput) {
          return yield* Effect.die("guest before-input-event listener was not registered");
        }

        const keyDown = {
          type: "keyDown",
          key: "q",
          code: "KeyQ",
          meta: true,
          control: false,
          alt: false,
          shift: false,
          isAutoRepeat: false,
        };
        const unfocusedEvent = { preventDefault: vi.fn() };
        guestBeforeInput(unfocusedEvent, keyDown);
        assert.equal(unfocusedEvent.preventDefault.mock.calls.length, 0);

        focused = true;
        const focusedEvent = { preventDefault: vi.fn() };
        guestBeforeInput(focusedEvent, keyDown);
        assert.equal(focusedEvent.preventDefault.mock.calls.length, 1);
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        assert.deepEqual(fakeWindow.send.mock.calls, [
          [QUIT_SHORTCUT_CHANNEL, { state: "down", mode: "hold" }],
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "returns restored Windows windows and pop-outs to their previous display only while it is connected",
    () =>
      Effect.gen(function* () {
        const displayOne = { x: 0, y: 0, width: 1920, height: 1080 };
        const displayTwo = { x: 1920, y: 0, width: 1920, height: 1080 };
        const getAllDisplays = vi.mocked(Electron.screen.getAllDisplays);
        const mainWindow = makeFakeBrowserWindow();
        const popout = makeFakeBrowserWindow();
        const displayTwoNormalBounds = { x: 2330, y: 126, width: 1100, height: 780 };

        const layer = layerTest({
          window: mainWindow.window,
          createCount: yield* Ref.make(0),
          mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
          platform: "win32",
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

          const didCreateWindow = mainWindow.webContentsListeners.get("did-create-window");
          if (!didCreateWindow) {
            return yield* Effect.die("did-create-window listener was not registered");
          }
          didCreateWindow(popout.window, { frameName: "t3-thread-popout:1" });

          const afterRestoreEvent = Effect.callback<void>((resume) => {
            setImmediate(() => resume(Effect.void));
          });

          for (const fakeWindow of [mainWindow, popout]) {
            getAllDisplays.mockReturnValue([
              { bounds: displayOne, workArea: displayOne },
              { bounds: displayTwo, workArea: displayTwo },
            ] as unknown as Electron.Display[]);
            fakeWindow.isMaximized.mockReturnValue(true);
            fakeWindow.getBounds.mockReturnValue(displayTwo);
            fakeWindow.getNormalBounds.mockReturnValue(displayTwoNormalBounds);

            const move = fakeWindow.windowListeners.get("move");
            const minimize = fakeWindow.windowListeners.get("minimize");
            const restore = fakeWindow.windowListeners.get("restore");
            if (!move || !minimize || !restore) {
              return yield* Effect.die("expected move, minimize, and restore listeners");
            }

            move();
            fakeWindow.isMinimized.mockReturnValue(true);
            fakeWindow.getBounds.mockReturnValue({ x: -32000, y: -32000, width: 160, height: 28 });
            minimize();

            // Electron can emit move on the primary display before emitting restore.
            fakeWindow.isMinimized.mockReturnValue(false);
            fakeWindow.getBounds.mockReturnValue(displayOne);
            move();
            restore();
            assert.equal(fakeWindow.setBounds.mock.calls.length, 0);
            yield* afterRestoreEvent;

            assert.equal(fakeWindow.unmaximize.mock.calls.length, 1);
            assert.deepEqual(fakeWindow.setBounds.mock.calls, [[displayTwoNormalBounds]]);
            assert.equal(fakeWindow.maximize.mock.calls.length, 1);
            assert.isBelow(
              fakeWindow.unmaximize.mock.invocationCallOrder[0]!,
              fakeWindow.setBounds.mock.invocationCallOrder[0]!,
            );
            assert.isBelow(
              fakeWindow.setBounds.mock.invocationCallOrder[0]!,
              fakeWindow.maximize.mock.invocationCallOrder[0]!,
            );

            fakeWindow.getBounds.mockReturnValue(displayTwo);
            move();
            fakeWindow.isMinimized.mockReturnValue(true);
            minimize();
            getAllDisplays.mockReturnValue([
              { bounds: displayOne, workArea: displayOne },
            ] as unknown as Electron.Display[]);
            fakeWindow.isMinimized.mockReturnValue(false);
            fakeWindow.getBounds.mockReturnValue(displayOne);
            restore();
            yield* afterRestoreEvent;

            assert.equal(fakeWindow.setBounds.mock.calls.length, 1);
          }
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(Effect.sync(() => getAllDisplays.mockReset())),
        );
      }),
  );

  it.effect("waits for a loading renderer without foregrounding it when capture is ready", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(
        Option.some(fakeWindow.window),
      );
      const onReveal = vi.fn();
      const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow, onReveal });
      vi.mocked(fakeWindow.window.webContents.isLoadingMainFrame).mockReturnValue(true);

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.dispatchSnapShotEvent({ type: "ready", id: captureOne });
        assert.equal(fakeWindow.send.mock.calls.length, 0);
        const onLoad = fakeWindow.webContentsOnce.mock.calls.find(
          ([event]) => event === "did-finish-load",
        )?.[1];
        assert.isDefined(onLoad);
        onLoad?.();

        assert.deepEqual(fakeWindow.send.mock.calls, [
          [SNAP_SHOT_EVENT_CHANNEL, { type: "ready", id: captureOne }],
        ]);
        assert.equal(onReveal.mock.calls.length, 0);
        assert.equal(yield* Ref.get(createCount), 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("restores every persisted window with its own scope and bounds", () =>
    Effect.gen(function* () {
      const first = makeFakeBrowserWindow();
      const second = makeFakeBrowserWindow();
      const third = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const layer = layerTest({
        window: first.window,
        windows: [first.window, second.window, third.window],
        createCount,
        mainWindow,
        createdWindowOptions,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: { x: 100, y: 80, width: 1100, height: 780 },
          windows: [
            { bounds: { x: 100, y: 80, width: 1100, height: 780 }, maximized: false, scope: null },
            {
              bounds: { x: 400, y: 200, width: 1280, height: 800 },
              maximized: false,
              scope: "collection:abc",
            },
            // Saved on a display that is no longer connected.
            {
              bounds: { x: 3000, y: 40, width: 1100, height: 780 },
              maximized: false,
              scope: "collection:gone",
            },
          ],
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        assert.equal(yield* Ref.get(createCount), 3);
        assert.strictEqual(Option.getOrThrow(yield* Ref.get(mainWindow)), first.window);
        assert.deepEqual(
          createdWindowOptions.map(({ x, y, width, height }) => ({ x, y, width, height })),
          [
            // Restored windows keep their own bounds and are never cascaded.
            { x: 100, y: 80, width: 1100, height: 780 },
            { x: 400, y: 200, width: 1280, height: 800 },
            // Only the window whose display vanished falls back to defaults.
            { x: undefined, y: undefined, width: 1100, height: 780 },
          ],
        );
        assert.deepEqual(first.loadURL.mock.calls, [["t3code-dev://app/"]]);
        assert.deepEqual(second.loadURL.mock.calls, [["t3code-dev://app/?scope=collection%3Aabc"]]);
        assert.deepEqual(third.loadURL.mock.calls, [["t3code-dev://app/?scope=collection%3Agone"]]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("opens the remaining windows when one persisted window fails to open", () =>
    Effect.gen(function* () {
      const second = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: second.window,
        windows: [second.window, second.window],
        createCount,
        mainWindow,
        failingCreateIndexes: [0],
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          windows: [
            { bounds: null, maximized: false, scope: null },
            { bounds: null, maximized: false, scope: "collection:abc" },
          ],
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));

        assert.equal(yield* Ref.get(createCount), 2);
        // The window that did open takes over the vacant main role.
        assert.strictEqual(Option.getOrThrow(yield* Ref.get(mainWindow)), second.window);
        assert.deepEqual(second.loadURL.mock.calls, [["t3code-dev://app/?scope=collection%3Aabc"]]);
      }).pipe(Effect.provide(Layer.mergeAll(layer, Logger.layer([]))));
    }),
  );

  it.effect("persists a moved secondary window into its own record", () =>
    Effect.gen(function* () {
      const first = makeFakeBrowserWindow();
      const second = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const windowRecordUpdates: {
        index: number;
        record: DesktopAppSettings.DesktopWindowRecord;
      }[] = [];
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const layer = layerTest({
        window: first.window,
        windows: [first.window, second.window],
        createCount,
        mainWindow,
        windowRecordUpdates,
        mainWindowBoundsUpdates,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: { x: 100, y: 80, width: 1100, height: 780 },
          windows: [
            { bounds: { x: 100, y: 80, width: 1100, height: 780 }, maximized: false, scope: null },
            {
              bounds: { x: 400, y: 200, width: 1280, height: 800 },
              maximized: false,
              scope: "collection:abc",
            },
          ],
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        windowRecordUpdates.length = 0;

        second.getBounds.mockReturnValue({ x: 640, y: 260, width: 1280, height: 800 });
        second.windowListeners.get("move")?.();
        yield* TestClock.adjust(500);
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(windowRecordUpdates, [
          {
            index: 1,
            record: {
              bounds: { x: 640, y: 260, width: 1280, height: 800 },
              maximized: false,
              scope: "collection:abc",
            },
          },
        ]);
        // The main window's own record is untouched.
        assert.deepEqual(mainWindowBoundsUpdates, []);

        // A scope change lands in the same record, keeping the saved bounds.
        yield* desktopWindow.setWindowScope(second.window, "collection:next");
        assert.deepEqual(windowRecordUpdates[1], {
          index: 1,
          record: {
            bounds: { x: 640, y: 260, width: 1280, height: 800 },
            maximized: false,
            scope: "collection:next",
          },
        });
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("drops a user-closed window's record and keeps every record on quit", () =>
    Effect.gen(function* () {
      const first = makeFakeBrowserWindow();
      const second = makeFakeBrowserWindow();
      const third = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const quitting = yield* Ref.make(false);
      const backendReady = yield* Ref.make(false);
      const removedWindowRecords: number[] = [];
      const windowRecordUpdates: {
        index: number;
        record: DesktopAppSettings.DesktopWindowRecord;
      }[] = [];
      const bounds = { x: 100, y: 80, width: 1100, height: 780 };
      const layer = layerTest({
        window: first.window,
        windows: [first.window, second.window, third.window],
        createCount,
        mainWindow,
        removedWindowRecords,
        windowRecordUpdates,
        // Start from the real defaults so fields upstream adds keep compiling.
        desktopState: Layer.effect(
          DesktopState.DesktopState,
          Effect.gen(function* () {
            const defaults = yield* DesktopState.DesktopState;
            return { ...defaults, backendReady, quitting };
          }).pipe(Effect.provide(DesktopState.layer)),
        ),
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: bounds,
          windows: [
            { bounds, maximized: false, scope: null },
            { bounds, maximized: false, scope: "collection:second" },
            { bounds, maximized: false, scope: "collection:third" },
          ],
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:3773"));
        windowRecordUpdates.length = 0;

        // The user closes the middle window: it must not come back next launch.
        second.isDestroyed.mockReturnValue(true);
        second.windowListeners.get("closed")?.();
        yield* Effect.promise(() => Promise.resolve());
        assert.deepEqual(removedWindowRecords, [1]);

        // The window behind it moved down an index and persists there.
        third.getBounds.mockReturnValue({ x: 300, y: 180, width: 1280, height: 800 });
        third.windowListeners.get("move")?.();
        yield* TestClock.adjust(500);
        yield* Effect.promise(() => Promise.resolve());
        assert.deepEqual(windowRecordUpdates, [
          {
            index: 1,
            record: {
              bounds: { x: 300, y: 180, width: 1280, height: 800 },
              maximized: false,
              scope: "collection:third",
            },
          },
        ]);

        // Quitting closes the rest, and those windows are the layout to restore.
        yield* Ref.set(quitting, true);
        for (const window of [first, third]) {
          window.isDestroyed.mockReturnValue(true);
          window.windowListeners.get("closed")?.();
          yield* Effect.promise(() => Promise.resolve());
        }
        assert.deepEqual(removedWindowRecords, [1]);
      }).pipe(Effect.provide(layer));
    }),
  );
});
