import type { FileStore } from "../platform/fileStore";
import { changedValues, editFieldsOf, saveMaterialEdits, type EditField } from "../platform/materialEdit";
import { narratorFieldShownFor } from "../platform/narratorField";
import { isEnrichKind, readRecordFile, type RecordFile } from "../platform/materialEnrich";
import { readWorkLayout } from "../platform/workScan";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { readFormDraft, writeFormDraft } from "./formDraft";

/**
 * **設定資料の1件を手で直す画面**（`#/materials/<作品>/<種類>/<id>/edit`。2026-11-27 作者の答え「全部の欄」）。
 * 欄と反映の決まりは `platform/materialEdit.ts`（本体の設定資料パネルと同じ）。［保存］で変えた欄だけを書き、1件へ戻る。
 * 保存していない書き換えがあるまま離れようとしたら、ほかの画面と同じく訊く（`isDirty`）。打った字は端末に控え、アプリが
 * 落ちても次に開いたとき欄へ戻す（保存した・訊いて捨てたら消す）
 */

/** 欄ごとの書きかけ。`from` は打ち始めたときの値（ほかで直された欄に、黙って重ねない） */
export type MaterialDraft = Record<string, { from: string; to: string }>;

export function materialDraftOf(fields: readonly EditField[], changed: Record<string, string>, stale: MaterialDraft = {}): MaterialDraft {
  const draft: MaterialDraft = { ...stale };
  for (const field of fields) {
    const to = changed[field.key];
    if (to !== undefined) draft[field.key] = { from: field.value, to };
  }
  return draft;
}

/** 控えから、欄へ戻す値（`values`）と、控えのあとでほかから変わったので戻さない物（`stale`） */
export function takeMaterialDraft(fields: readonly EditField[], kept: unknown): { values: Record<string, string>; stale: MaterialDraft } {
  const values: Record<string, string> = {};
  const stale: MaterialDraft = {};
  if (typeof kept !== "object" || kept === null) return { values, stale };
  for (const [key, one] of Object.entries(kept as Record<string, { from?: unknown; to?: unknown } | null>)) {
    if (typeof one?.from !== "string" || typeof one.to !== "string") continue;
    const field = fields.find((candidate) => candidate.key === key);
    // もう同じ値になっている（保存の直後に止まった）
    if (field && field.value.trim() === one.to.trim()) continue;
    if (field && field.value === one.from) values[key] = one.to;
    else stale[key] = { from: one.from, to: one.to };
  }
  return { values, stale };
}

export interface MaterialEditDeps {
  store: FileStore;
  root: string;
  kind: string;
  id: string;
  toast: (text: string) => void;
  stillHere: () => boolean;
  /** 書く直前に、その道をアプリが書いた控えへ（`touchedPaths.ts`） */
  beforeWrite?: (path: string) => Promise<void>;
  /** 保存したあと・［やめる］で戻る所（1件の画面） */
  /** 画面を閉じる。知らせは、移った先の画面で出す */
  done: (notice?: string) => void;
  now?: () => string;
}

export function renderEditForm(fields: readonly EditField[]): string {
  const rows = fields
    .map((field, index) => {
      const id = `editField${index}`;
      const hint = field.hint ? `<p class="enrich-note">${escapeHtml(field.hint)}</p>` : "";
      if (field.check) {
        return (
          `<div class="edit-field edit-check" data-key="${escapeHtml(field.key)}"><label class="enrich-pick">` +
          `<input type="checkbox" class="enrich-check edit-input"${field.value === "1" ? " checked" : ""}><span>${escapeHtml(field.label)}</span></label>${hint}</div>`
        );
      }
      const label = `<label class="edit-label" for="${id}">${escapeHtml(field.label)}</label>`;
      const input = field.choices
        ? `<select id="${id}" class="edit-input">${field.choices
            .map((choice) => `<option value="${escapeHtml(choice.value)}"${choice.value === field.value ? " selected" : ""}>${escapeHtml(choice.label)}</option>`)
            .join("")}</select>`
        : field.multiline
          ? `<textarea id="${id}" class="edit-input" rows="${Math.min(8, Math.max(3, field.value.split("\n").length + 1))}">${escapeHtml(field.value)}</textarea>`
          : `<input id="${id}" class="edit-input" type="text" value="${escapeHtml(field.value)}">`;
      return `<div class="edit-field" data-key="${escapeHtml(field.key)}">${label}${hint}${input}</div>`;
    })
    .join("");
  return (
    `<p class="enrich-note">直した資料は「作者」の印が付き、AI の読み取りでは上書きされなくなります</p>` +
    `<div class="edit-fields">${rows}</div>` +
    `<p class="sync-result" id="editProgress" role="status"></p>` +
    `<div class="draft-actions"><button class="primary" id="editSave">保存</button><button id="editCancel">やめる</button></div>`
  );
}

/** 画面のいまの値（チェックは "1" か ""） */
export function currentValues(container: HTMLElement): Record<string, string> {
  const values: Record<string, string> = {};
  container.querySelectorAll<HTMLElement>(".edit-field").forEach((row) => {
    const input = row.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(".edit-input");
    if (!input || row.dataset.key === undefined) return;
    values[row.dataset.key] = input instanceof HTMLInputElement && input.type === "checkbox" ? (input.checked ? "1" : "") : input.value;
  });
  return values;
}

/** 保存しているあいだに打った字が在るときの知らせ。画面は閉じない */
export const LATE_TYPING_NOTICE = "ここまでを保存しました。保存中に入力した文字は、未保存です。もう一度［保存］を押してください。";

export function mountMaterialEdit(screen: HTMLElement, deps: MaterialEditDeps): { isDirty: () => boolean; destroy: () => void } {
  screen.innerHTML = `${renderAppBar("資料を直す", { back: true })}<div class="enrich" id="editSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#editSlot")!;
  const now = deps.now ?? (() => new Date().toISOString());
  let fields: EditField[] = [];
  let saved = false;
  let stale: MaterialDraft = {};
  const storage = globalThis.localStorage;
  const draftKey = `${deps.kind}/${deps.id}`;
  const keepDraft = () => {
    if (saved || fields.length === 0) return;
    const draft = materialDraftOf(fields, changedValues(fields, currentValues(slot)), stale);
    writeFormDraft(storage, "material", deps.root, Object.keys(draft).length > 0 ? draft : undefined, draftKey);
  };
  const fail = (message: string) => {
    if (!deps.stillHere()) return;
    slot.removeAttribute("aria-busy");
    slot.innerHTML = `<p class="flag shu long" id="editProblem">${escapeHtml(message)}</p>`;
  };
  void (async () => {
    if (!isEnrichKind(deps.kind)) return fail("この種類の資料は、ここでは直せません");
    const kind = deps.kind;
    let file: RecordFile | undefined;
    let settingsDir = "";
    let narratorField = false;
    try {
      settingsDir = (await readWorkLayout(deps.store, deps.root)).settings;
      file = await readRecordFile(deps.store, settingsDir, kind, deps.id);
      // 人物は「地の文の語り手」の欄を出すかを先に決める（一人称の作品か、印のある作品だけ。`narratorField.ts`）
      narratorField = file?.kind === "character" ? await narratorFieldShownFor(deps.store, deps.root, settingsDir) : false;
      if (file) fields = await editFieldsOf(deps.store, settingsDir, file, { narratorField });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
    if (!file) return fail("この資料は見つかりませんでした");
    if (!deps.stillHere()) return;
    const title = screen.querySelector<HTMLElement>(".appbar-title");
    if (title) title.textContent = `直す：${file.record.name}`;
    slot.removeAttribute("aria-busy");
    slot.innerHTML = renderEditForm(fields);
    const kept = takeMaterialDraft(fields, readFormDraft(storage, "material", deps.root, draftKey));
    stale = kept.stale;
    slot.querySelectorAll<HTMLElement>(".edit-field").forEach((row) => {
      const value = kept.values[row.dataset.key ?? ""];
      const input = row.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(".edit-input");
      if (value === undefined || !input) return;
      if (input instanceof HTMLInputElement && input.type === "checkbox") input.checked = value === "1";
      else input.value = value;
    });
    if (Object.keys(kept.values).length > 0) deps.toast("保存していない書きかけを戻しました");
    if (Object.keys(stale).length > 0) {
      const note = document.createElement("p");
      note.className = "flag shu long";
      note.id = "editStale";
      note.textContent = ["書きかけのあとで資料が変わったため、次の欄は戻していません", ...Object.entries(stale).map(([key, one]) => `${fields.find((field) => field.key === key)?.label ?? key}：${one.to || "（空）"}`)].join("\n");
      slot.prepend(note);
    }
    slot.addEventListener("input", keepDraft);
    slot.addEventListener("change", keepDraft);
    let target = file;
    const save = slot.querySelector<HTMLButtonElement>("#editSave")!;
    const progress = slot.querySelector<HTMLElement>("#editProgress")!;
    slot.querySelector<HTMLButtonElement>("#editCancel")!.addEventListener("click", () => deps.done());
    save.addEventListener("click", () => {
      void (async () => {
        const pressed = currentValues(slot);
        const changed = changedValues(fields, pressed);
        if (Object.keys(changed).length === 0) return deps.toast("変えた欄がありません");
        save.disabled = true;
        let result;
        try {
          result = await saveMaterialEdits(deps.store, settingsDir, target, changed, now(), deps.beforeWrite);
        } catch (error) {
          result = { ok: false as const, notice: error instanceof Error ? error.message : String(error) };
        }
        if (!deps.stillHere()) return;
        if (!result.ok) {
          save.disabled = false;
          progress.textContent = result.notice;
          return;
        }
        // **書いているあいだに打った字が在れば、画面を閉じない**（閉じると、訊かれずに消えた。2027-01-01）。書いた資料を
        // 読み直して新しい元にし、打った字はその場に残して、もう一度［保存］を押してもらう
        const typedLate = () => {
          const shown = currentValues(slot);
          return Object.keys(shown).some((key) => shown[key] !== pressed[key]);
        };
        if (typedLate()) {
          fields = fields.map((field) => ({ ...field, value: pressed[field.key] ?? field.value }));
          try {
            const written = await readRecordFile(deps.store, settingsDir, kind, deps.id);
            if (written) target = written;
          } catch {
            /* 読み直せなければ元のまま。次の［保存］が、ファイルが変わっていると言って止まる（字は画面に残る） */
          }
          if (!deps.stillHere()) return;
          // 覚えてある書きかけも、保存したあとの資料を元にした形へ替える（前の形のままだと、落ちたあとに「資料が変わった」とされて戻らない）
          keepDraft();
          save.disabled = false;
          progress.textContent = LATE_TYPING_NOTICE;
          return;
        }
        saved = true;
        writeFormDraft(storage, "material", deps.root, undefined, draftKey);
        deps.done(result.notice);
      })();
    });
  })();
  return {
    isDirty: () => !saved && fields.length > 0 && (Object.keys(stale).length > 0 || Object.keys(changedValues(fields, currentValues(slot))).length > 0),
    // 離れるのは、保存したか、書き換えを捨ててよいかを訊いたあとだけ。読み終える前に離れたら、控えには触らない
    destroy: () => {
      if (!saved && fields.length > 0) writeFormDraft(storage, "material", deps.root, undefined, draftKey);
    },
  };
}
