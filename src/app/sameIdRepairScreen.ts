import { firstMadeMember, likelySameRecord, sameNameElsewhere, type DuplicateIdMember } from "../shared";
import { KIND_OF_DIRECTORY, SAME_ID_REPAIR_LABEL, planOf, referenceCards, renumberingOf, repairFailureText, restartSameIdRepair, runSameIdRepair, setStoppedAside, startSameIdRepair, type ReferenceCard, type SameIdCase, type SameIdDeps, type SameIdStart } from "../platform/sameIdRepair";
import { baseName } from "../platform/sameIdStore";
import { chooseFrom } from "./dialog";
import { escapeHtml, renderAppBar } from "./menuScreen";

/**
 * **番号の重なりの修正の画面**（`#/materials/<作品>/<種類>/<id>/sameId`。引継ぎ書 407章。絵は `docs/試作/番号の重なりの修正の案.html`。
 * 2027-01-01 作者の答え「この形で作る」）。
 *
 * 1. 同じ資料か、別の資料か（釦は同じ見た目で並べる。どちらも勧めない）
 * 2. 別なら、その番号を指す記録を1件ずつ、どちらのことか選ぶ。名前の書いてある記録はその人を先に選んでおき、押す前に替えられる
 * 3. ［修正］で書く。書いているあいだは、ほかの画面へ移るのを済むまで待たせる（自動の受信も、この画面にいるあいだは始まらない）
 *
 * 絵に無い場面は、窓（`chooseFrom`）で1つずつ訊く：先に作ったほうが分からないとき・別の番号に同じ名前の資料が在るとき・
 * 途中で止まったあとに同じ番号の資料が増えたとき。**黙って決めない。**
 */
export interface SameIdScreenDeps {
  root: string;
  kind: string;
  id: string;
  /** 読む所と守り。組み立てに失敗したら投げる */
  repair: () => Promise<SameIdDeps>;
  stillHere: () => boolean;
  /** 直したあと・［閉じる］で開く1件（直したら新しい番号） */
  done: (kind: string, id: string) => void;
  /** 直し終えた（同期を勧める知らせを出す） */
  repaired: () => void;
  onError?: (error: unknown) => void;
}

const RESUMED = "前回、途中で停止した分の続きです。";

const byFileName = (members: readonly DuplicateIdMember[]): DuplicateIdMember[] => [...members].sort((left, right) => (baseName(left.path) < baseName(right.path) ? -1 : 1));

const dateOf = (time: number): string => {
  const date = new Date(time);
  return `${date.getFullYear() === new Date().getFullYear() ? "" : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日`;
};

function memberCard(one: SameIdCase, member: DuplicateIdMember): string {
  let appearance = "";
  try {
    const raw = JSON.parse(one.snapshot.files.find((file) => file.path === member.path)?.text.replace(/^\ufeff/, "") ?? "{}") as { appearance?: unknown };
    if (typeof raw.appearance === "string") appearance = raw.appearance.trim();
  } catch {
    // 読めた資料だけが並ぶ。外見が取れないだけなら、ほかの欄を見せる
  }
  const rows: [string, string][] = [
    [one.group.kind.directory === "foreshadows" ? "内容" : "紹介", member.summary],
    ["外見", appearance],
    ["登場", member.firstChapter === null ? "" : `第${member.firstChapter}話から`],
    ["作った日", member.createdAt === null ? "" : dateOf(member.createdAt)],
    ["ファイル", member.fileName],
  ];
  return (
    `<section class="same-id-who"><h2>${escapeHtml(member.name)}</h2><dl>` +
    rows.filter(([, value]) => value !== "").map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join("") +
    `</dl></section>`
  );
}

/** 名前が同じ2件は、ファイルの名前も添える（名前だけでは選べない） */
const nameOf = (one: SameIdCase, member: DuplicateIdMember): string =>
  one.group.members.some((other) => other !== member && other.name === member.name) ? `${member.name}（${member.fileName}）` : member.name;

/** 先に作ったほうを選ぶ窓の1行 */
const memberLine = (member: DuplicateIdMember): string => `${member.name}（${[member.firstChapter === null ? "" : `第${member.firstChapter}話から`, member.fileName].filter(Boolean).join("・")}）`;

export function renderReferenceCard(one: SameIdCase, card: ReferenceCard, index: number, chosen: string | undefined): string {
  const owners = card.owners.length > 3 ? `${card.owners.slice(0, 3).join("・")} ほか` : card.owners.join("・");
  const count = card.keys.length;
  const where = card.recordedName ? `書いてある名前：${card.recordedName}` : "名前は書いてありません";
  return (
    `<section class="same-id-ref" data-card="${index}"><h2>${owners ? `「${escapeHtml(owners)}」の` : ""}${escapeHtml(card.label)}${count > 1 ? `（${count}件）` : ""}</h2><p>${escapeHtml(where)}</p>` +
    `<div class="same-id-pair" role="group" aria-label="どちらのことか">${one.group.members
      .map((member) => `<button type="button" data-member="${escapeHtml(member.path)}" aria-pressed="${member.path === chosen}">${escapeHtml(nameOf(one, member))}</button>`)
      .join("")}</div>` +
    `${count > 1 ? `<button type="button" class="same-id-each" data-each>1件ずつ選ぶ</button>` : ""}</section>`
  );
}

export function mountSameIdRepair(screen: HTMLElement, deps: SameIdScreenDeps): { isDirty: () => boolean; beforeLeave: () => Promise<boolean>; destroy: () => void } {
  screen.innerHTML = `${renderAppBar(SAME_ID_REPAIR_LABEL, { back: true })}<div class="same-id" id="sameIdSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#sameIdSlot")!;
  /** 書いているあいだの約束。離れる前に済むのを待つ */
  let running: Promise<void> | undefined;
  const show = (html: string): boolean => {
    if (!deps.stillHere()) return false;
    slot.removeAttribute("aria-busy");
    slot.innerHTML = html;
    window.scrollTo(0, 0);
    return true;
  };
  const on = (selector: string, act: () => unknown) =>
    slot.querySelector<HTMLElement>(selector)?.addEventListener("click", () => {
      void Promise.resolve(act()).catch(failed);
    });
  const close = () => deps.done(deps.kind, deps.id);
  const failed = (error: unknown) => {
    deps.onError?.(error);
    if (!show(`<p class="same-id-ask" role="alert">${escapeHtml(repairFailureText(error))}</p><div class="same-id-foot"><button type="button" id="sameIdAgain">もう一度</button><button type="button" id="sameIdClose">閉じる</button></div>`)) return;
    on("#sameIdAgain", begin);
    on("#sameIdClose", close);
  };

  async function begin(): Promise<void> {
    slot.setAttribute("aria-busy", "true");
    const io = await deps.repair();
    const start = await startSameIdRepair(io, deps.kind, deps.id);
    if (!deps.stillHere()) return;
    if (start.kind === "none") {
      show(`<p class="same-id-ask">番号の重なりはありません</p><div class="same-id-foot"><button type="button" id="sameIdClose">閉じる</button></div>`);
      return on("#sameIdClose", close);
    }
    if (start.kind === "stopped") return stopped(io, start);
    if (start.resumed) return resume(io, start);
    askSame(io, start);
  }

  function stopped(io: SameIdDeps, start: Extract<SameIdStart, { kind: "stopped" }>): void {
    const { restart } = start;
    if (!show(`<p class="same-id-ask" role="alert">${escapeHtml(start.message)}</p><div class="same-id-foot">${restart ? `<button type="button" id="sameIdRestart">初めからやり直す</button>` : ""}<button type="button" id="sameIdClose">閉じる</button></div>`)) return;
    on("#sameIdClose", close);
    on("#sameIdRestart", async () => {
      const picked = await chooseFrom(
        [{ id: "restart", label: "初めからやり直す" }],
        "やめる",
        "番号の重なりの修正を、初めからやり直しますか。途中までの分は、そのまま残ります。同じ資料が2件になっていないか、呼称などの相手が入れ替わっていないかを、あとで確認してください。ほかの端末やパソコンでは、続きをしないでください。"
      );
      if (picked !== "restart" || !deps.stillHere()) return;
      await restartSameIdRepair(io, restart!);
      await begin();
    });
  }

  /** 1：同じか、別か */
  function askSame(io: SameIdDeps, one: SameIdCase): void {
    const { members, kind } = one.group;
    const many = members.length > 2;
    const same = `<button type="button" id="sameIdSame">${many ? `同じ${kind.label}が入っている` : `同じ${kind.label}`}</button>`;
    const different = `<button type="button" id="sameIdDifferent">${many ? `どれも別の${kind.label}` : `別の${kind.label}`}</button>`;
    if (
      !show(
        `<p class="same-id-ask">${many ? `この${members.length}件は、どれも別の${kind.label}ですか` : `この2件は、同じ${kind.label}ですか`}</p>${members.map((member) => memberCard(one, member)).join("")}` +
          `<div class="same-id-foot"><p>「${many ? `どれも別の${kind.label}` : `別の${kind.label}`}」を選ぶ前に、この端末とほかの端末、パソコンで同期を済ませてください</p><div class="same-id-pair">${same}${different}</div></div>`
      )
    )
      return;
    on("#sameIdSame", () => kept(one, members));
    on("#sameIdDifferent", () => split(io, one));
  }

  /** 途中で止まった直しの続き。控えに無い（あとから増えた）資料だけを訊く */
  async function resume(io: SameIdDeps, one: SameIdCase): Promise<void> {
    const { group } = one;
    slot.removeAttribute("aria-busy");
    for (const member of group.members) {
      if (member.path === group.keep || member.copiedAs || member.reservedId) continue;
      const others = group.members.filter((other) => other !== member);
      const answer = await askSameOrNot(`${RESUMED}「${member.name}」は、あとから増えました。ほかのどれか（${others.map((other) => other.name).join("・")}）と同じ${group.kind.label}ですか`, one, others.some((other) => likelySameRecord(one.snapshot.files, { ...group, members: [member, other] })));
      if (!deps.stillHere()) return;
      if (answer === undefined) return close();
      if (answer === "same") {
        setStoppedAside(io, one);
        return kept(one, group.members);
      }
    }
    const elsewhere = await askElsewhere(one);
    if (!deps.stillHere()) return;
    if (elsewhere === undefined) return close();
    if (elsewhere !== "different") {
      setStoppedAside(io, one);
      return kept(one, elsewhere);
    }
    askReferences(io, one, group.keep!);
  }

  const askSameOrNot = (title: string, one: SameIdCase, sameFirst: boolean): Promise<string | undefined> => {
    const options = [
      { id: "different", label: `別の${one.group.kind.label}` },
      { id: "same", label: `同じ${one.group.kind.label}` },
    ];
    return chooseFrom(sameFirst ? options.reverse() : options, "やめる", title);
  };

  /** 別と答えたあと：番号を保つほうと、別の番号に同じ名前の資料が無いかを決める */
  async function split(io: SameIdDeps, one: SameIdCase): Promise<void> {
    const { group } = one;
    const keep =
      firstMadeMember(group)?.path ??
      (await chooseFrom(group.members.map((member) => ({ id: member.path, label: memberLine(member) })), "やめる", `先に作った${group.kind.label}はどれですか。番号 ${group.id} は、選んだほうに残ります`));
    if (keep === undefined || !deps.stillHere()) return;
    const elsewhere = await askElsewhere(one);
    if (elsewhere === undefined || !deps.stillHere()) return;
    if (elsewhere !== "different") return kept(one, elsewhere);
    askReferences(io, one, keep);
  }

  /** 別の番号に同じ名前の資料が在れば、同じ資料かを訊く（ほかで先に直した分が届いていると、もう1件できる）。同じなら見比べる資料、やめたら undefined */
  async function askElsewhere(one: SameIdCase): Promise<"different" | readonly DuplicateIdMember[] | undefined> {
    const { group } = one;
    for (const member of group.members) {
      // 控えで番号が決まっている物は、その番号のファイルが自分の写し
      if (member.copiedAs || member.reservedId) continue;
      const others = sameNameElsewhere(one.snapshot.files, group, member);
      if (others.length === 0) continue;
      const answer = await askSameOrNot(`「${member.name}」は、別の番号のファイルにもあります（${others.map((other) => other.fileName).join("・")}）。同じ${group.kind.label}ですか`, one, true);
      if (answer === undefined || !deps.stillHere()) return undefined;
      if (answer === "same") return [member, ...others];
    }
    return "different";
  }

  /** 2：その番号を指す記録を選ぶ */
  function askReferences(io: SameIdDeps, one: SameIdCase, keep: string): void {
    const { cards: first, each } = referenceCards(one);
    let cards = first;
    const answers = new Map<string, string>();
    for (const card of cards) if (card.hinted !== undefined) for (const key of card.keys) answers.set(key, card.hinted);
    const ids = renumberingOf(one, keep)
      .map(({ path, id, newId }) => `<span>${escapeHtml(nameOf(one, one.group.members.find((member) => member.path === path)!))}</span><span>${escapeHtml(newId === undefined ? `${id} のまま` : `${id} → ${newId}`)}</span>`)
      .join("");
    if (
      !show(
        `${one.resumed ? `<p class="same-id-lead">${RESUMED}</p>` : ""}<p class="same-id-ask">${cards.length === 0 ? "この番号を指す記録はありません" : `次の記録は、どちらの${escapeHtml(one.group.kind.label)}のことですか`}</p><div id="sameIdCards"></div>` +
          `<div class="same-id-foot same-id-sticky"><div class="same-id-ids">${ids}</div><p id="sameIdLeft" role="status"></p><button type="button" class="primary" id="sameIdRun">修正</button></div>`
      )
    )
      return;
    const list = slot.querySelector<HTMLElement>("#sameIdCards")!;
    const run = slot.querySelector<HTMLButtonElement>("#sameIdRun")!;
    const left = slot.querySelector<HTMLElement>("#sameIdLeft")!;
    const chosenOf = (card: ReferenceCard): string | undefined => {
      const chosen = new Set(card.keys.map((key) => answers.get(key)));
      return chosen.size === 1 ? [...chosen][0] : undefined;
    };
    const count = () => {
      const rest = cards.filter((card) => card.keys.some((key) => !answers.has(key))).length;
      run.disabled = rest > 0;
      left.textContent = rest > 0 ? `残り${rest}件を選択してください` : "";
    };
    const paint = () => {
      list.innerHTML = cards.map((card, index) => renderReferenceCard(one, card, index, chosenOf(card))).join("");
      count();
    };
    paint();
    list.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
      const index = Number(button?.closest<HTMLElement>("[data-card]")?.dataset.card);
      const card = cards[index];
      if (!button || !card || running) return;
      if (button.dataset.each !== undefined) {
        cards = [...cards.slice(0, index), ...each(card), ...cards.slice(index + 1)];
        return paint();
      }
      for (const key of card.keys) answers.set(key, button.dataset.member!);
      button.parentElement!.querySelectorAll("button").forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
      count();
    });
    run.addEventListener("click", () => {
      if (running || run.disabled) return;
      run.disabled = true;
      left.textContent = "直しています…";
      running = (async () => {
        const plan = planOf(one, keep, answers);
        await runSameIdRepair(io, one, plan);
        deps.repaired();
        // 番号で開いたのは、名前の順で先の1件（`workMaterials.ts`）。続きで別の番号を直したときは、番号を保ったほうへ
        const opened = one.group.members.find((member) => member.fileName === deps.id)?.path ?? (deps.id === one.group.id ? byFileName(one.group.members)[0]!.path : keep);
        const id = plan.renumbered.find((record) => record.from === opened)?.newId ?? one.group.id;
        running = undefined;
        if (deps.stillHere()) deps.done(KIND_OF_DIRECTORY[one.group.kind.directory]!, id);
      })().catch((error: unknown) => {
        running = undefined;
        failed(error);
      });
    });
  }

  /** 同じ資料だったとき。何も変えない */
  function kept(one: SameIdCase, members: readonly DuplicateIdMember[]): void {
    const { label } = one.group.kind;
    const inside = (member: DuplicateIdMember) => one.group.members.some((other) => other.path === member.path);
    // 同じ番号どうしなら、使われるのは名前の順で先の1件だけ（`workMaterials.ts`）
    const used = members.every(inside) ? byFileName(members)[0] : undefined;
    if (
      !show(
        `<p class="same-id-ask">${members.length}件とも、変えていません</p><p class="same-id-lead">同じ${label}の資料は、残したい内容を片方へコピーし、もう片方はパソコンで片づけてください。${used ? `本文の色付けと AI に使うのは「${escapeHtml(used.name)}」です。` : ""}</p>` +
          `${members.map((member) => memberCard(one, member)).join("")}<div class="same-id-foot"><button type="button" id="sameIdClose">閉じる</button></div>`
      )
    )
      return;
    on("#sameIdClose", close);
  }

  void begin().catch(failed);
  return {
    isDirty: () => false,
    // 書いているあいだに離れようとしたら、済むのを待ってとどまる（済めば直した資料へ移り、失敗なら訳を読んでもらう）
    beforeLeave: async () => {
      if (!running) return true;
      await running;
      return false;
    },
    destroy: () => undefined,
  };
}

/** 直したあとの知らせを、まだ閉じていない作品。ほかの端末で直す前に同期してもらうため、押すまで残す */
const notices = new Set<string>();
export const noteRepaired = (root: string): void => void notices.add(root);

/** 資料の画面の下に、同期を勧める知らせを出す */
export function showRepairNotice(screen: HTMLElement, root: string, sync: () => void): void {
  if (!notices.has(root)) return;
  const box = document.createElement("div");
  box.className = "same-id-notice";
  box.setAttribute("role", "status");
  box.innerHTML = `<p>番号の重なりを直しました。ほかの端末やパソコンで直す前に、同期してください。</p><div><button type="button" data-close>閉じる</button><button type="button" data-sync>同期</button></div>`;
  const dismiss = () => {
    notices.delete(root);
    box.remove();
  };
  box.querySelector("[data-close]")!.addEventListener("click", dismiss);
  box.querySelector("[data-sync]")!.addEventListener("click", () => {
    dismiss();
    sync();
  });
  screen.appendChild(box);
}
