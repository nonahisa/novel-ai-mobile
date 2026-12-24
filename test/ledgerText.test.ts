import { expect, test } from "vitest";
import { decodeLedger } from "../src/platform/ledgerText";

const utf8 = (text: string) => [...new TextEncoder().encode(text)];
/** Shift_JIS の「はよ」 */
const HAYO = [0x82, 0xcd, 0x82, 0xe6];

test("丸ごと Shift_JIS の台帳は Shift_JIS で読む。最後の行が切れていても、ほかの行は読む", () => {
  const line = [...utf8('{"a":"'), ...HAYO, ...utf8('"}\n')];
  expect(decodeLedger(new Uint8Array([...line, ...line]))).toBe('{"a":"はよ"}\n{"a":"はよ"}\n');
  expect(decodeLedger(new Uint8Array([...line, ...utf8('{"a":"'), 0x82])).split("\n")[0]).toBe('{"a":"はよ"}');
});
test("UTF-8 の台帳で1行だけ読めなくても、その行を Shift_JIS とみなさない。BOM は外す", () => {
  const good = utf8('{"a":"霧笛"}\n');
  const broken = [...utf8('{"a":"'), ...HAYO, ...utf8('"}\n')];
  const text = decodeLedger(new Uint8Array([0xef, 0xbb, 0xbf, ...good, ...broken, ...good]));
  expect(text.split("\n").filter((line) => line === '{"a":"霧笛"}')).toHaveLength(2);
  expect(text).not.toContain("はよ");
  expect(text).toContain("\ufffd");
});
