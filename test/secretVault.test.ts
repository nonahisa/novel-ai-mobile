import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeviceSecretVault } from "../src/platform/secretVault";

/** 端末の鍵の置き場：一時的に読めなかっただけで、しまってある鍵を消さない（2026-12-23） */
const device = vi.hoisted(() => ({ values: new Map<string, string>(), locked: false, removed: [] as string[] }));
vi.mock("@aparajita/capacitor-secure-storage", () => ({
  KeychainAccess: { whenUnlockedThisDeviceOnly: 1 },
  SecureStorage: {
    setKeyPrefix: async () => undefined,
    setSynchronize: async () => undefined,
    setDefaultKeychainAccess: async () => undefined,
    get: async (name: string) => {
      if (device.locked) throw new Error("osError");
      return device.values.get(name) ?? null;
    },
    set: async (name: string, value: string) => void device.values.set(name, value),
    remove: async (name: string) => {
      device.removed.push(name);
      return device.values.delete(name);
    },
  },
}));

beforeEach(() => {
  device.values.clear();
  device.removed.length = 0;
  device.locked = false;
});

describe("端末の鍵の置き場", () => {
  it("読めないあいだは「無い」と答えるが、消さない。読めるようになれば同じ鍵が出る", async () => {
    const vault = new DeviceSecretVault();
    await vault.set("github.token", "作り物の鍵");
    device.locked = true;
    expect(await vault.get("github.token")).toBeUndefined();
    expect(device.removed).toEqual([]);
    device.locked = false;
    expect(await vault.get("github.token")).toBe("作り物の鍵");
  });
  it("読めなかった鍵は、しまい直すと上書きされる。消すのは頼まれたときだけ", async () => {
    const vault = new DeviceSecretVault();
    await vault.set("github.token", "前の鍵");
    await vault.set("github.token", "新しい鍵");
    expect(await vault.get("github.token")).toBe("新しい鍵");
    await vault.remove("github.token");
    expect(await vault.get("github.token")).toBeUndefined();
  });
});
