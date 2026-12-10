import { LINKS, type ActionEntry, type LinkId, type PlannedItem, type PlannedTab } from "./menuPlan";

/**
 * メニューの画面の HTML（文字列で作るので、DOM の無いテストでも中身を確かめられる）。
 * 配線（押したら開く・灰色を押したら知らせる）は `shell.ts`。
 *
 * **灰色の項目も「押せる形」にしておく**（`disabled` にはしない）。押せないと作者が
 * 「なぜ灰色なのか」を確かめられないので、押したら「まだ作っていません」と、置く予定の所を出す。
 * 読み上げには `aria-disabled="true"` で「使えない」と伝える。
 */

export const NOT_BUILT_MESSAGE = "まだ作っていません";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** 外の URL を開く項目（`<a>`。押すと Capacitor が端末のブラウザへ渡す） */
function linkItem(link: LinkId, inner: string): string {
  return `<a class="menu-item built" href="${escapeHtml(LINKS[link])}" data-link="${link}">${inner}</a>`;
}

export function itemButton(item: PlannedItem): string {
  const note = item.note ? `<span class="menu-note">${escapeHtml(item.note)}</span>` : "";
  if (item.link) return linkItem(item.link, `${escapeHtml(item.label)}${note}`);
  if (item.built) {
    return `<button class="menu-item built" data-screen="${item.built}">${escapeHtml(item.label)}${note}</button>`;
  }
  const tell = [NOT_BUILT_MESSAGE, item.note].filter(Boolean).join("。");
  return `<button class="menu-item planned" aria-disabled="true" data-planned="${escapeHtml(tell)}">${escapeHtml(item.label)}<span class="menu-badge">未</span>${note}</button>`;
}

/*
  絵（画面の見本「Android版 画面デザイン」と同じ線の絵。24 の枡に 2 の線）。
  見本どおり、作品は本を2冊、書くはペン、提案は吹き出し、ほかは点3つ
*/
export const ICON_BACK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`;
export const TAB_ICONS: Readonly<Record<PlannedTab["id"], string>> = {
  works: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 5h6v14H4zM14 5h6v14h-6z"/></svg>`,
  write: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>`,
  proposals: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 4h14v12H9l-4 4z"/></svg>`,
  other: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/></svg>`,
};

/**
 * 上のバー（見本の topbar）。`back` なら左に丸い［戻る］、題の下に小さい補い（`sub`）。
 * `subId` を付けると、補いの所をあとから書き換えられる（縦書きの試しの字数）
 */
export function renderAppBar(title: string, options: { back?: boolean; sub?: string; subId?: string } = {}): string {
  const back = options.back ? `<button class="appbar-back" data-back aria-label="戻る">${ICON_BACK}</button>` : "";
  const sub =
    options.sub !== undefined || options.subId
      ? `<small${options.subId ? ` id="${options.subId}"` : ""}>${escapeHtml(options.sub ?? "")}</small>`
      : "";
  return `<header class="appbar">${back}<span class="appbar-title">${escapeHtml(title)}${sub}</span></header>`;
}

/**
 * タブの画面。題はタブと同じ名前。版（`version`）は渡されたときだけ題の下に出す（［ほか］だけ）。
 * 説明の行は置かない：灰色と「未」の印で、作っていないことは見える（2026-11-14 作者「不要なセカンダリラベルや
 * 説明を避け、レイアウトに説明させてください」。設計書 4.6）。`lead` は題の下・まとまりの上に置く HTML（［作品］の作品一覧）
 */
export function renderTab(tab: PlannedTab, version?: string, lead = ""): string {
  // まだ作っていない項目はタブに出さない（2026-11-18 作者「画面配置もテスト用のものでなくてもいいかもしれません」）。
  // 中が空になったまとまりは見出しごと出さない。作っていない機能は「すべての機能」で灰色のまま見られる
  const sections = tab.sections
    .map((section) => ({ ...section, items: section.items.filter((item) => item.built || item.link) }))
    .filter((section) => section.items.length > 0)
    .map(
      (section) => `
      <section class="menu-section">
        <h2>${escapeHtml(section.title)}</h2>
        <div class="menu-items">${section.items.map(itemButton).join("")}</div>
      </section>`
    )
    .join("");
  return `
    ${renderAppBar(tab.label, version ? { sub: version } : {})}
    ${lead}
    ${sections}`;
}

/**
 * 「すべての機能」の行。**大分類の見出しで束ね**、行には名前と置き場だけを出す（分類を行ごとに書かない。
 * 2026-11-14 作者の答え。設計書 4.6）。並びは渡された順のまま（同じ大分類が続くところで見出しを1つ）
 */
export function renderActionRows(entries: readonly ActionEntry[]): string {
  if (entries.length === 0) return `<p class="menu-empty">当てはまる機能がありません</p>`;
  let html = "";
  let group: string | undefined;
  for (const entry of entries) {
    if (entry.group !== group) {
      if (group !== undefined) html += "</div>";
      group = entry.group;
      html += `<h2 class="menu-group">${escapeHtml(group)}</h2><div class="menu-items">`;
    }
    const ai = entry.usesAI ? `<span class="menu-ai">AI</span>` : "";
    const place = `<span class="menu-note">${escapeHtml(entry.place)}</span>`;
    if (entry.link) {
      html += linkItem(entry.link, `${escapeHtml(entry.label)}${ai}${place}`);
    } else if (entry.built) {
      // 作品の一覧へ移るものは、そこで何を押すかを移ったあとに知らせる
      const guide = entry.built === "works" ? ` data-guide="${escapeHtml(entry.place)}"` : "";
      html += `<button class="menu-item built" data-screen="${entry.built}"${guide}>${escapeHtml(entry.label)}${ai}${place}</button>`;
    } else {
      const tell = `${NOT_BUILT_MESSAGE}。置く予定の所：${entry.place}`;
      html += `<button class="menu-item planned" aria-disabled="true" data-planned="${escapeHtml(tell)}">${escapeHtml(entry.label)}${ai}<span class="menu-badge">未</span>${place}</button>`;
    }
  }
  return html + "</div>";
}

/** 件数の印（99 を超えたら「99+」） */
export function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** 下のタブ。`badges` はタブごとの件数（設計書 4.3「［提案］には未決の件数を付ける」）。0 なら出さない */
export function renderTabBar(tabs: readonly PlannedTab[], current: string | undefined, badges: Readonly<Record<string, number>> = {}): string {
  return tabs
    .map((tab) => {
      const count = badges[tab.id] ?? 0;
      const badge = count > 0 ? `<span class="tab-badge" aria-label="${escapeHtml(`${count}件`)}">${badgeText(count)}</span>` : "";
      return `<button class="tab${tab.id === current ? " current" : ""}" data-tab="${tab.id}"${tab.id === current ? ' aria-current="page"' : ""}>${TAB_ICONS[tab.id]}${escapeHtml(tab.label)}${badge}</button>`;
    })
    .join("");
}
