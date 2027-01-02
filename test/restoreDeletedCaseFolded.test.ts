/** `restoreDeleted.test.ts` を、名前を区別しない置き場の印を立ててもう一度流す（`support/foldedNames.ts`） */
import { foldNames } from "./support/foldedNames";
foldNames(true);
await import("./restoreDeleted.test");
