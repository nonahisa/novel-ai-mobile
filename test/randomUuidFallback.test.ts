import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { installRandomUuid } from "../src/platform/randomUuidFallback";

test("命令が無い端末では補い（形の決まりどおり・毎回違う）、在る端末では替えない", () => {
  const old = { getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => globalThis.crypto.getRandomValues(bytes) } as unknown as Crypto;
  installRandomUuid(old);
  const made = Array.from({ length: 200 }, () => old.randomUUID());
  for (const id of made) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(new Set(made).size).toBe(200);
  const own = () => "00000000-0000-4000-8000-000000000000" as const;
  const modern = { randomUUID: own } as unknown as Crypto;
  installRandomUuid(modern);
  expect(modern.randomUUID).toBe(own);
});

test("入口が、ほかの部品より先に読む", () => {
  const first = readFileSync("src/main.ts", "utf8").split(/\r?\n/).find((line) => line.startsWith("import "));
  expect(first).toBe('import "./platform/randomUuidFallback";');
});
