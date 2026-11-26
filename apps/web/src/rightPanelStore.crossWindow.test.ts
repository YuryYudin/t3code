import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type StorageListener = (event: { key: string | null; newValue: string | null }) => void;
type RightPanelStore = (typeof import("./rightPanelStore"))["useRightPanelStore"];

const ref = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-T"));
const threadKey = scopedThreadKey(ref);
const originalWindow = (globalThis as { window?: unknown }).window;
let importedWindows = 0;

/**
 * Same-origin windows sharing one localStorage. Each window queues the
 * `storage` events other windows cause and handles them when `deliver` picks
 * it, so tests control the interleaving a browser leaves unspecified.
 */
function createWindows() {
  const storage = new Map<string, string>();
  const windows: {
    listeners: Set<StorageListener>;
    queue: (() => void)[];
    window?: unknown;
  }[] = [];
  const windowByStore = new Map<RightPanelStore, unknown>();
  let writes = 0;

  /** The store reads the global `window` on every write, so its own window must be current. */
  function inWindow(store: RightPanelStore) {
    (globalThis as { window?: unknown }).window = windowByStore.get(store);
    return store.getState();
  }

  async function open(): Promise<RightPanelStore> {
    const self: (typeof windows)[number] = { listeners: new Set(), queue: [] };
    windows.push(self);
    self.window = {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          // Browsers fire no event when the stored value is unchanged.
          if (storage.get(key) === value) return;
          storage.set(key, value);
          writes += 1;
          for (const other of windows) {
            if (other === self) continue;
            for (const listener of other.listeners) {
              other.queue.push(() => {
                (globalThis as { window?: unknown }).window = other.window;
                listener({ key, newValue: value });
              });
            }
          }
        },
        removeItem: (key: string) => storage.delete(key),
      },
      addEventListener: (_type: string, listener: StorageListener) => self.listeners.add(listener),
      removeEventListener: (_type: string, listener: StorageListener) =>
        self.listeners.delete(listener),
    };
    (globalThis as { window?: unknown }).window = self.window;
    // A query gives each window its own store module and shares what it imports, none of which
    // keeps per-window state this test reads. Resetting every module per window times out on a
    // busy machine.
    importedWindows += 1;
    const specifier = `./rightPanelStore.ts?window=${importedWindows}`;
    const module: typeof import("./rightPanelStore") = await import(/* @vite-ignore */ specifier);
    windowByStore.set(module.useRightPanelStore, self.window);
    return module.useRightPanelStore;
  }

  /** Hands queued events to windows in a seeded order; returns events delivered. */
  function deliver(seed: number, limit: number): number {
    let state = seed;
    let delivered = 0;
    while (delivered < limit) {
      const pending = windows.filter((entry) => entry.queue.length > 0);
      if (pending.length === 0) break;
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      const chosen = pending[Math.floor((state / 2_147_483_648) * pending.length)];
      chosen?.queue.shift()?.();
      delivered += 1;
    }
    return delivered;
  }

  return { open, inWindow, deliver, writes: () => writes };
}

function isOpen(store: RightPanelStore) {
  return store.getState().byThreadKey[threadKey]?.isOpen ?? false;
}

afterEach(() => {
  (globalThis as { window?: unknown }).window = originalWindow;
  vi.resetModules();
});

describe("right panel across windows", () => {
  it.each([3, 4])(
    "closing a maximized file panel settles closed in %i windows",
    async (windowCount) => {
      for (let seed = 1; seed <= 40; seed += 1) {
        const harness = createWindows();
        const stores: RightPanelStore[] = [];
        for (let index = 0; index < windowCount; index += 1) stores.push(await harness.open());
        const [clicking] = stores;
        if (!clicking) throw new Error("no window");
        harness.inWindow(clicking).openFile(ref, "README.md");
        harness.inWindow(clicking).setMaximized(ref, true);
        harness.deliver(seed, 1_000);
        expect(stores.map(isOpen), `seed ${seed}`).toEqual(stores.map(() => true));

        const writesBeforeClose = harness.writes();
        harness.inWindow(clicking).close(ref);
        const delivered = harness.deliver(seed, 1_000);

        expect(delivered, `seed ${seed}`).toBeLessThan(50);
        expect(harness.writes() - writesBeforeClose, `seed ${seed}`).toBeLessThan(windowCount * 2);
        expect(stores.map(isOpen), `seed ${seed}`).toEqual(stores.map(() => false));
      }
    },
  );

  it("a window touching the same thread mid-close still ends closed", async () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const harness = createWindows();
      const clicking = await harness.open();
      const other = await harness.open();
      harness.inWindow(clicking).openFile(ref, "README.md");
      harness.deliver(seed, 1_000);
      expect([isOpen(clicking), isOpen(other)], `seed ${seed}`).toEqual([true, true]);

      harness.inWindow(clicking).close(ref);
      // The other window's preview reconciliation rewrites the thread before
      // the close reaches it.
      harness.inWindow(other).reconcileBrowserSurfaces(ref, [], new Set());
      harness.deliver(seed, 1_000);

      expect([isOpen(clicking), isOpen(other)], `seed ${seed}`).toEqual([false, false]);
    }
  });
});
