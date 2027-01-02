import { undecidedSet } from "./undecidedSet";
import { NARRATOR_MOVE_PREFIX, decideFeatureAI, describeNarratorMove, paidUsageNotice, type NarratorMoveItem } from "../shared";
import { noteFailure } from "../platform/failureLog";
import { readAiChoices } from "../platform/aiAssignment";
import { loadUsableAis, localMachinesOf } from "../platform/usableAi";
import { backgroundWork, whileWorking, type BackgroundWork } from "../platform/backgroundWork";
import type { DeviceSettings } from "../platform/deviceSettings";
import type { FileStore } from "../platform/fileStore";
import {
  applyEnrich,
  isEnrichKind,
  placeMisattributed,
  prepareEnrich,
  refreshDestinations,
  runEnrich,
  type EnrichOutcome,
  type MisattributedItem,
  type PrepareEnrichInput,
} from "../platform/materialEnrich";
import type { SecretVault } from "../platform/secretVault";
import { readWorkLayout, scanWorkFolder } from "../platform/workScan";
import { chooseAiForRun } from "./aiChoose";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { confirmPaidUsage } from "./paidConfirm";

/**
 * **設定資料の1件を本文から読み直す画面**（`#/materials/<作品>/<種類>/<id>/enrich`。2026-11-22 作者の答え
 * 「本文から読み直すまで作る」。本体の設定資料パネルの［AIで再読込］と同じ流れ：設計書 6.31）。
 *
 * 留意点（空でもよい）→ 見積もり（本文の抜粋の字数・AI・料金）→ 有料の確認 → AI に頼む → 案（いまの値と並べる。
 * 手で直せる）→ 選んで［選んだ項目を反映］。**選んで押すまで資料は書かない**（本体と同じ承認制）。既定で選ぶのは
 * 空欄を埋める案だけ。AI は機能ごとの割り当ての「抽出」（本体と同じ区分）。仕組みは `platform/materialEnrich.ts`
 *
 * 主人公の読み直しでは、語り手の取り違えで入った疑いのある値を「移す案」として並べる（本体と同じ。既定では選ばない。
 * 移し先は選び直せ、「外すだけ」も選べる）
 */

export interface MaterialEnrichDeps {
  store: FileStore;
  root: string;
  kind: string;
  id: string;
  settings: Promise<DeviceSettings>;
  vault: SecretVault;
  toast: (text: string) => void;
  stillHere: () => boolean;
  /** 同期で競合したまま選んでいない話（その本文は渡さない） */
  undecidedConflicts?: () => Promise<readonly string[]>;
  /** 書く直前に、その道をアプリが書いた控えへ（`touchedPaths.ts`） */
  beforeWrite?: (path: string) => Promise<void>;
  /** 反映したあと・破棄したときに戻る所（1件の画面） */
  /** 画面を閉じる。知らせは、移った先の画面で出す */
  done: (notice?: string) => void;
  background?: BackgroundWork;
  now?: () => string;
}

export const ENRICH_NOTES_EXAMPLE = "例：他の登場人物〇〇の情報が混入しています。";
export const ENRICH_NOTHING = "新しい案はありませんでした";

export function renderEnrichOutcome(outcome: EnrichOutcome): string {
  const rows = outcome.rows
    .map((row) => {
      const field = row.multiline
        ? `<textarea class="enrich-after" rows="3">${escapeHtml(row.after)}</textarea>`
        : `<input class="enrich-after" type="text" value="${escapeHtml(row.after)}">`;
      return (
        `<div class="enrich-row" data-key="${escapeHtml(row.key)}">` +
        `<label class="enrich-pick"><input type="checkbox" class="enrich-check"${row.fillsBlank ? " checked" : ""}><span>${escapeHtml(row.label)}</span>` +
        `${row.fillsBlank ? "" : `<span class="flag warn">現在の内容を置き換えます</span>`}</label>` +
        `${row.before ? `<p class="enrich-before">現在：${escapeHtml(row.before)}</p>` : ""}${field}</div>`
      );
    })
    .join("");
  const held =
    outcome.heldBack.length > 0
      ? `<section class="enrich-held"><h3>作者の資料で入力済みの項目のため、案にしなかった内容</h3><ul>${outcome.heldBack
          .map((item) => `<li><b>${escapeHtml(item.label)}</b>：${escapeHtml(item.after)}</li>`)
          .join("")}</ul></section>`
      : "";
  const dropped =
    outcome.dropped.length > 0 ? `<section class="enrich-dropped"><h3>確認で除外した案</h3><ul>${outcome.dropped.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul></section>` : "";
  const misattributed =
    outcome.misattributed.length > 0
      ? `<section class="enrich-misattributed"><h3>この資料のものではない、と AI が判断した記述</h3><p class="enrich-note">${
          outcome.misattributed.some((entry) => entry.destination)
            ? "押すと、その人物の資料に追加します（入力済みの項目は上書きしません）"
            : "行き先の資料に追加できるのは、登場人物を読み直したときだけです"
        }</p><ul>${outcome.misattributed.map((entry, index) => renderMisattributed(entry, index)).join("")}</ul></section>`
      : "";
  const moves =
    outcome.moves.length > 0
      ? `<section class="enrich-moves"><h3>語り手の取り違えで入った疑いのある値</h3><p class="enrich-note">選ぶと、この資料から外して移し先の資料に追加します（移し先の入力済みの項目は上書きしません）</p>${outcome.moves
          .map((item, index) => renderNarratorMove(item, index))
          .join("")}</section>`
      : "";
  const actions =
    outcome.rows.length > 0 || outcome.moves.length > 0
      ? `<div class="draft-actions"><button class="primary" id="enrichApply">選んだ項目を反映</button><button id="enrichDiscard">破棄</button></div>`
      : `<p class="enrich-nothing">${ENRICH_NOTHING}</p><div class="draft-actions"><button id="enrichDiscard">戻る</button></div>`;
  return `<div class="enrich-rows">${rows}</div>${moves}${actions}${held}${dropped}${misattributed}`;
}

/** 移す案の1件（既定では選ばない。移し先は名指しできた人を先に、「外すだけ」も選べる） */
export function renderNarratorMove(item: NarratorMoveItem, index: number): string {
  const text = describeNarratorMove(item);
  const chosen = item.destination.kind === "named" ? item.destination.id : "";
  const options =
    item.destination.candidates
      .map((candidate) => `<option value="${escapeHtml(candidate.id)}"${candidate.id === chosen ? " selected" : ""}>「${escapeHtml(candidate.name)}」へ移す</option>`)
      .join("") + `<option value=""${chosen === "" ? " selected" : ""}>外すだけ</option>`;
  return (
    `<div class="enrich-move" data-index="${index}">` +
    `<label class="enrich-pick"><input type="checkbox" class="enrich-move-check"><span>${escapeHtml(text.label)}</span></label>` +
    `<p class="enrich-before">現在：${escapeHtml(text.before)}</p><p class="enrich-note">${escapeHtml(text.reason)}</p>` +
    `<select class="enrich-move-to" aria-label="移し先">${options}</select></div>`
  );
}

/** 画面の移す案から、選んだものと移し先を集める（空の移し先は「外すだけ」なので落とさない） */
export function chosenMoves(container: HTMLElement): Record<string, string> {
  const chosen: Record<string, string> = {};
  container.querySelectorAll<HTMLElement>(".enrich-move").forEach((move) => {
    if (!move.querySelector<HTMLInputElement>(".enrich-move-check")?.checked) return;
    chosen[`${NARRATOR_MOVE_PREFIX}${move.dataset.index}`] = move.querySelector<HTMLSelectElement>(".enrich-move-to")?.value ?? "";
  });
  return chosen;
}

/** はじいた記述の1件（行き先があれば、入れるボタン） */
export function renderMisattributed(entry: MisattributedItem, index: number): string {
  const place = entry.destination
    ? `<button type="button" class="enrich-place" data-index="${index}">${escapeHtml(
        entry.destination.kind === "existing" ? `「${entry.destination.name}」に追加` : `「${entry.destination.name}」の資料を新規作成して追加`
      )}</button>`
    : "";
  return `<li data-index="${index}"><b>${escapeHtml(entry.belongsTo)}</b>の${escapeHtml(entry.fieldLabel)}：${escapeHtml(entry.value)}<span class="enrich-evidence">「${escapeHtml(entry.evidence)}」</span>${place}</li>`;
}

/** 画面の案から、選んだ項目と（直した）値を集める */
export function chosenValues(container: HTMLElement): Record<string, string> {
  const chosen: Record<string, string> = {};
  container.querySelectorAll<HTMLElement>(".enrich-row").forEach((row) => {
    if (!row.querySelector<HTMLInputElement>(".enrich-check")?.checked) return;
    const value = row.querySelector<HTMLInputElement | HTMLTextAreaElement>(".enrich-after")?.value.trim() ?? "";
    if (value) chosen[row.dataset.key!] = value;
  });
  return chosen;
}

export function mountMaterialEnrich(screen: HTMLElement, deps: MaterialEnrichDeps): () => void {
  screen.innerHTML = `${renderAppBar("本文から読み直し", { back: true })}<div class="enrich" id="enrichSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#enrichSlot")!;
  const abort = new AbortController();
  const fail = (message: string) => {
    noteFailure("本文から読み直し（読み込み）", message);
    if (!deps.stillHere()) return;
    slot.removeAttribute("aria-busy");
    slot.innerHTML = `<p class="flag shu long" id="enrichProblem">${escapeHtml(message)}</p>`;
  };
  const now = deps.now ?? (() => new Date().toISOString());
  void (async () => {
    if (!isEnrichKind(deps.kind)) return fail("この種類の資料は、本文から読み直せません");
    const kind = deps.kind;
    const settings = await deps.settings;
    // 使える AI（引継ぎ書 219章。`platform/usableAi.ts`）
    const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
    const { assignments, defaultChoice } = readAiChoices(settings);
    let choice = decideFeatureAI("extract", assignments, defaultChoice, (id) => usable.has(id)).choice;
    let provider = choice ? usable.entry(choice.provider) : undefined;
    let base: Omit<PrepareEnrichInput, "notes">;
    let name: string;
    let excerptCount: number;
    try {
      const [work, layout] = await Promise.all([scanWorkFolder(deps.store, deps.root), readWorkLayout(deps.store, deps.root)]);
      const undecided = await undecidedSet(deps.undecidedConflicts);
      base = { store: deps.store, work, settingsDir: layout.settings, memoMarkers: layout.memoMarkers, kind, id: deps.id, undecidedConflicts: undecided };
      const material = await prepareEnrich({ ...base, notes: "" });
      name = material.target.record.name;
      excerptCount = material.excerpts.length;
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
    if (!deps.stillHere()) return;
    const title = screen.querySelector<HTMLElement>(".appbar-title");
    if (title) title.textContent = `本文から読み直し：${name}`;

    const showEstimate = () => {
      // AI を替えて描き直しても、打った留意点を残す（前は消えた。T0084）
      const typed = slot.querySelector<HTMLTextAreaElement>("#enrichNotes")?.value ?? "";
      const priceLine = choice && provider ? paidUsageNotice(provider.displayName, choice.model, { sends: "", calls: 1 }).lines[2]?.replace(/^料金[:：]\s*/, "") : undefined;
      const problem = excerptCount === 0 ? `本文に「${name}」の出る場面が見つかりません` : !choice || !provider ? "読み直しに使う AI が登録されていません" : undefined;
      slot.removeAttribute("aria-busy");
      slot.innerHTML =
        `<label class="enrich-notes-label" for="enrichNotes">留意点（空でもかまいません）</label>` +
        `<textarea id="enrichNotes" rows="3" placeholder="${escapeHtml(ENRICH_NOTES_EXAMPLE)}"></textarea>` +
        `<dl class="estimate">` +
        `<div class="estimate-row"><dt>本文</dt><dd>名前の出る場面 ${excerptCount}か所</dd></div>` +
        (usable.entries.length > 0
          ? `<div class="estimate-row"><dt>AI</dt><dd><button type="button" class="estimate-switch" id="enrichAi">${escapeHtml(choice ? usable.describe(choice) : "未選択")}</button></dd></div>`
          : `<div class="estimate-row"><dt>AI</dt><dd>${escapeHtml(choice ? usable.describe(choice) : "未選択")}</dd></div>`) +
        `<div class="estimate-row"><dt>料金</dt><dd>${escapeHtml(priceLine ?? "—")}</dd></div></dl>` +
        (problem
          ? `<p class="flag shu long" id="enrichProblem">${escapeHtml(problem)}</p>` + (choice ? "" : `<div class="menu-items"><button class="menu-item built" data-screen="ai">AI の設定</button></div>`)
          : `<div class="draft-actions"><button class="primary" id="enrichRun">読み直す</button></div>`) +
        `<p class="sync-result" id="enrichProgress" role="status"></p><div id="enrichAfter"></div>`;
      slot.querySelector<HTMLTextAreaElement>("#enrichNotes")!.value = typed;
      slot.querySelector<HTMLButtonElement>("#enrichAi")?.addEventListener("click", () => {
        void chooseAiForRun(usable, deps.toast).then((next) => {
          if (!next || !deps.stillHere()) return;
          choice = next;
          provider = usable.entry(next.provider);
          showEstimate();
        });
      });
      const run = slot.querySelector<HTMLButtonElement>("#enrichRun");
      if (!run || !choice || !provider) return;
      const chosen = choice;
      const chosenProvider = provider;
      run.addEventListener("click", () => void runOnce(run, chosen, chosenProvider));
    };

    const runOnce = async (run: HTMLButtonElement, chosen: NonNullable<typeof choice>, chosenProvider: NonNullable<typeof provider>) => {
      const notes = slot.querySelector<HTMLTextAreaElement>("#enrichNotes")?.value ?? "";
      const progress = slot.querySelector<HTMLElement>("#enrichProgress")!;
      const after = slot.querySelector<HTMLElement>("#enrichAfter")!;
      let material;
      try {
        // 留意点で頼みの文が変わるので、押したときに組み直す（材料は同じ読み方）
        material = await prepareEnrich({ ...base, notes });
      } catch (error) {
        progress.textContent = error instanceof Error ? error.message : String(error);
        return;
      }
      const ok = await confirmPaidUsage({
        actionLabel: "本文から読み直し",
        providerId: chosenProvider.id,
        providerName: chosenProvider.displayName,
        model: chosen.model,
        notice: { sends: `「${name}」の今の設定と、本文の名前の出る場面 約${material.prompt.length.toLocaleString("ja-JP")}字`, calls: 1 },
      });
      if (!ok || !deps.stillHere()) return;
      const caller = await usable.caller(chosenProvider.id, chosen.model);
      if (!caller) return deps.toast("APIキーが見つかりません");
      run.disabled = true;
      slot.querySelector<HTMLTextAreaElement>("#enrichNotes")?.setAttribute("disabled", "");
      progress.textContent = "AI が処理しています";
      let outcome: EnrichOutcome;
      try {
        outcome = await whileWorking(deps.background ?? backgroundWork(), "本文から読み直し", 1, async (step) => {
          try {
            return await runEnrich(material, (request) => caller({ ...request, signal: abort.signal }), { signal: abort.signal });
          } finally {
            step(1);
          }
        });
      } catch (error) {
        if (!abort.signal.aborted) {
          noteFailure("本文から読み直し", error, { 使用中のAI: `${chosenProvider.displayName} / ${chosen.model}` });
        }
        if (abort.signal.aborted || !deps.stillHere()) return;
        run.disabled = false;
        slot.querySelector<HTMLTextAreaElement>("#enrichNotes")?.removeAttribute("disabled");
        progress.textContent = error instanceof Error ? error.message : String(error);
        return;
      }
      if (!deps.stillHere()) return;
      run.remove();
      const count = outcome.rows.length + outcome.moves.length;
      progress.textContent = count > 0 ? `案が${count}つあります。選んで［選んだ項目を反映］を押すと、資料に保存します` : "";
      after.innerHTML = renderEnrichOutcome(outcome);
      after.querySelector<HTMLButtonElement>("#enrichDiscard")?.addEventListener("click", () => deps.done());
      let items = outcome.misattributed;
      // はじいた記述を行き先へ入れる（押した1件だけ。案の反映とは別に書く。本体と同じ）
      after.querySelector<HTMLElement>(".enrich-misattributed")?.addEventListener("click", (event) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>(".enrich-place");
        if (!button) return;
        const index = Number(button.dataset.index);
        const entry = items[index];
        if (!entry) return;
        button.disabled = true;
        void (async () => {
          let result;
          try {
            result = await placeMisattributed(deps.store, base.settingsDir, entry, now(), deps.beforeWrite);
          } catch (error) {
            result = { ok: false as const, notice: error instanceof Error ? error.message : String(error) };
          }
          if (!deps.stillHere()) return;
          if (!result.ok) {
            button.disabled = false;
            deps.toast(result.notice);
            return;
          }
          const line = document.createElement("p");
          line.className = "enrich-placed";
          line.setAttribute("role", "status");
          line.textContent = result.notice;
          button.replaceWith(line);
          // 残りの行き先を引き直す（新しく起こした人物へ、同じ相手の2件目が入るように）
          items = await refreshDestinations(deps.store, base.settingsDir, items).catch(() => items);
          if (!deps.stillHere()) return;
          after.querySelectorAll<HTMLButtonElement>(".enrich-place").forEach((other) => {
            const next = items[Number(other.dataset.index)]?.destination;
            if (next) other.textContent = next.kind === "existing" ? `「${next.name}」に追加` : `「${next.name}」の資料を新規作成して追加`;
          });
        })();
      });
      const apply = after.querySelector<HTMLButtonElement>("#enrichApply");
      apply?.addEventListener("click", () => {
        void (async () => {
          const values = chosenValues(after);
          const moveValues = chosenMoves(after);
          if (Object.keys(values).length === 0 && Object.keys(moveValues).length === 0) return deps.toast("反映する項目を選んでください");
          apply.disabled = true;
          // 書いているあいだは直せないようにする（押したときの値を書くので、そのあとに直した字は画面と一緒に消える）
          const fields = [...after.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")].filter((field) => !field.disabled);
          for (const field of fields) field.disabled = true;
          let result;
          try {
            result = await applyEnrich(deps.store, material, {
              root: deps.root,
              values,
              moves: outcome.moves,
              moveValues,
              now: now(),
              ...(deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {}),
            });
          } catch (error) {
            result = { ok: false as const, notice: error instanceof Error ? error.message : String(error) };
          }
          if (!deps.stillHere()) return;
          if (!result.ok) {
            apply.disabled = false;
            for (const field of fields) field.disabled = false;
            progress.textContent = result.notice;
            return;
          }
          if (Object.keys(moveValues).length === 0) {
            deps.done(result.notice);
            return;
          }
          // 移した結果（移せなかった訳・承認待ちの片づけ）は長いので、トーストで流さずに画面へ残す
          progress.textContent = result.notice;
          apply.remove();
          const back = after.querySelector<HTMLButtonElement>("#enrichDiscard");
          if (back) back.textContent = "戻る";
          after.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea").forEach((field) => (field.disabled = true));
        })();
      });
    };

    showEstimate();
  })();
  return () => abort.abort();
}
