import { NOT_BUILT_MESSAGE, escapeHtml, renderAppBar } from "./menuScreen";
import { askChoice } from "./dialog";
import { GITHUB_TOKEN_SECRET, type SecretVault } from "../platform/secretVault";
import { App as CapacitorApp } from "@capacitor/app";
import { noteFailure } from "../platform/failureLog";
import {
  requestDeviceCode,
  waitForToken,
  withTimeout,
  type DeviceCode,
  type DeviceFailureKind,
  type DeviceWait,
  type PostForm,
} from "../platform/githubDeviceFlow";
import { clearPending, readPending, writePending, type PendingStore } from "../platform/githubPending";

/**
 * **GitHub と同期**（［ほか］→ 設定 → GitHub と同期。`#/github`。引継ぎ書 58章）。
 *
 * 作者の決めた流れ（2026-11-16）：［サインイン］→ 8字のコード → ブラウザで GitHub を開いて入れる → 許す。
 * 許されたら合言葉（トークン）を端末の鍵の置き場へしまい、「サインイン済み」と GitHub の名前を出す。
 *
 * - Client ID（作者が登録する OAuth App の。秘密ではない）が無いあいだは、［サインイン］は灰色の「未」
 * - 合言葉は画面・記録・URL に出さない
 * - 説明の文を並べない。コードは大きく、押す所は1つずつ（設計書 4.6）
 */

/** 作者の OAuth App「統合小説執筆環境 モバイル版」（番号 4026042）の Client ID。秘密ではない。2026-11-17 作者が登録、12-30 に改名（引継ぎ書 58章） */
export const GITHUB_CLIENT_ID = "Ov23likxRymyIUSsCaed";

/**
 * 使う Client ID。端末では作者の OAuth App のもの。
 * ブラウザでは github.com/login が CORS を許さず本物にはつながらないので、試験が差し込んだものだけを使う（無ければ「未」）
 */
export function pickGithubClientId(native: boolean, injected: unknown): string {
  if (native) return GITHUB_CLIENT_ID;
  return typeof injected === "string" ? injected : "";
}

/** GitHub の名前（秘密ではない。サインイン済みの所に出す） */
export const GITHUB_LOGIN_KEY = "novelai.github.login";
/** GitHub の番号（秘密ではない。送る版の書き手のアドレス `<番号>+<名前>@users.noreply.github.com`） */
export const GITHUB_ID_KEY = "novelai.github.id";

export interface GithubUser {
  login: string;
  id?: number;
}

export const FAILURE_TEXT: Readonly<Record<DeviceFailureKind, string>> = {
  expired: "時間切れになりました",
  denied: "GitHub で許可されませんでした",
  disabled: "登録したアプリでデバイスフローが許可されていません",
  bad_client: "Client ID が違います",
  network: "GitHub に接続できません",
  unknown: "サインインできませんでした",
};

export const SIGN_OUT_QUESTION = "この端末から GitHub のサインイン情報を削除します。\nGitHub へ送信・GitHub から受信するには、サインインし直します";

export type GithubView =
  | { kind: "busy" }
  | { kind: "signedOut"; clientReady: boolean; failure?: DeviceFailureKind }
  | { kind: "code"; userCode: string; verificationUri: string }
  | { kind: "signedIn"; login?: string };

export function renderGithubView(view: GithubView): string {
  switch (view.kind) {
    case "busy":
      return `<div class="gh-panel" aria-busy="true"></div>`;
    case "signedOut": {
      const button = view.clientReady
        ? `<button class="primary" data-gh="signin">サインイン</button>`
        : `<button class="planned" aria-disabled="true" data-planned="${NOT_BUILT_MESSAGE}">サインイン<span class="menu-badge">未</span></button>`;
      const failure = view.failure ? `<p class="gh-state"><span class="flag warn">${escapeHtml(FAILURE_TEXT[view.failure])}</span></p>` : "";
      return `<div class="gh-panel">${failure}${button}</div>`;
    }
    case "code":
      return (
        `<div class="gh-panel">` +
        `<p class="gh-code" aria-label="コード">${escapeHtml(view.userCode)}</p>` +
        `<a class="primary gh-open" data-gh="open" href="${escapeHtml(view.verificationUri)}">コードをコピーして GitHub を開く</a>` +
        `<p class="gh-hint">${escapeHtml(CODE_HINT)}</p>` +
        `<button data-gh="cancel">やめる</button>` +
        `</div>`
      );
    case "signedIn":
      return (
        `<div class="gh-panel">` +
        `<p class="gh-state"><span class="flag ok">サインイン済み</span>${view.login ? `<span class="gh-login">${escapeHtml(view.login)}</span>` : ""}</p>` +
        `<button data-gh="signout">サインアウト</button>` +
        `</div>`
      );
  }
}

/**
 * コードの画面の案内（2026-12-13 作者「案内がないので難しいです」。パスキーが効かず GitHub Mobile で数字を入れて戻った）。
 * 説明はレイアウトに任せる決まりの例外：作者の頼み
 */
export const CODE_HINT = "パスキーが使えないときは、GitHub Mobile など、ほかの方法で入れても続けられます。入れ終えたら、このアプリへ戻ってください。自動で続きます。";

export type FetchUser = (token: string) => Promise<GithubUser | undefined>;

/** 合言葉で GitHub の名前を訊く（`api.github.com` は CORS を許す） */
export const fetchGithubLogin: FetchUser = async (token) => {
  try {
    const response = await fetch("https://api.github.com/user", {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return undefined;
    const data = (await response.json()) as { login?: unknown; id?: unknown };
    if (typeof data.login !== "string") return undefined;
    return { login: data.login, ...(typeof data.id === "number" ? { id: data.id } : {}) };
  } catch {
    return undefined;
  }
};

export interface GithubScreenDeps {
  vault: SecretVault;
  post: PostForm;
  clientId: string;
  fetchUser: FetchUser;
  storage?: UserStorage;
  stillHere: () => boolean;
  /**
   * 取り寄せの画面の［サインイン］から来たとき：サインイン前なら、もう一度［サインイン］を押させずにコードを出す。
   * 許されたら `afterSignIn` で元の画面へ戻す（2026-12-13 作者「サインインと2回続きます。1回にしてください」）
   */
  start?: boolean;
  afterSignIn?: () => void;
  /** 待っている途中のサインインの置き場（アプリが作り直されても続きから待つ。`githubPending.ts`）。無ければ覚えない */
  pending?: PendingStore;
  now?: () => number;
}

type UserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 覚えている GitHub の名前と番号 */
export function readGithubUser(storage: UserStorage | undefined): GithubUser | undefined {
  try {
    const login = storage?.getItem(GITHUB_LOGIN_KEY);
    if (!login) return undefined;
    const id = Number(storage?.getItem(GITHUB_ID_KEY));
    return Number.isInteger(id) && id > 0 ? { login, id } : { login };
  } catch {
    return undefined;
  }
}

export function writeGithubUser(storage: UserStorage | undefined, user: GithubUser | undefined): void {
  try {
    if (user) storage?.setItem(GITHUB_LOGIN_KEY, user.login);
    else storage?.removeItem(GITHUB_LOGIN_KEY);
    if (user?.id) storage?.setItem(GITHUB_ID_KEY, String(user.id));
    else storage?.removeItem(GITHUB_ID_KEY);
  } catch {
    /* 名前を覚えられなくても、サインインは済んでいる */
  }
}

/** 画面を描いて動かす。離れるとき（`destroy`）に待つのをやめる */
export function mountGithubScreen(screen: HTMLElement, deps: GithubScreenDeps): { destroy(): void } {
  screen.innerHTML = `${renderAppBar("GitHub と同期", { back: true })}<div id="ghSlot"></div>`;
  const slot = screen.querySelector<HTMLElement>("#ghSlot")!;
  const clientReady = deps.clientId !== "";
  let wait: DeviceWait | undefined;
  let destroyed = false;
  const alive = () => !destroyed && deps.stillHere();
  const show = (view: GithubView) => {
    if (alive()) slot.innerHTML = renderGithubView(view);
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") wait?.wake();
  };
  document.addEventListener("visibilitychange", onVisible);
  // ブラウザから戻ったとき：WebView の visibilitychange が来ない端末もあるので、アプリが前に戻った知らせでも訊き直す
  const resumed = CapacitorApp.addListener("appStateChange", ({ isActive }) => {
    if (isActive) wait?.wake();
  }).catch(() => undefined);
  // コードは、前にいるうちに写す（2026-12-13 AQUOS：［GitHub を開く］の click で写すと、もうブラウザが前にいて Android に断られた）
  const copyCode = () => {
    const code = slot.querySelector(".gh-code")?.textContent ?? "";
    if (code) void navigator.clipboard?.writeText(code).catch(() => undefined);
  };
  slot.addEventListener("pointerdown", (event) => {
    if ((event.target as HTMLElement).closest('[data-gh="open"]')) copyCode();
  });

  const begin = async () => {
    show({ kind: "busy" });
    const result = await requestDeviceCode(deps.post, deps.clientId, Date.now());
    if (!alive()) return;
    if (result.kind === "failed") return show({ kind: "signedOut", clientReady, failure: result.reason });
    if (deps.pending) await writePending(deps.pending, { code: result.code, start: deps.start === true });
    if (!alive()) return;
    awaitToken(result.code);
  };

  const awaitToken = (code: DeviceCode) => {
    show({ kind: "code", userCode: code.userCode, verificationUri: code.verificationUri });
    wait = waitForToken({ post: deps.post, clientId: deps.clientId, code });
    void wait.done.then(async (result) => {
      wait = undefined;
      // 画面を離れて止めたときは残す（戻れば続きから待つ）。許された・断られた・期限切れは消す
      if (result.kind === "stopped") return;
      if (deps.pending) await clearPending(deps.pending);
      if (result.kind === "failed") return show({ kind: "signedOut", clientReady, failure: result.reason });
      try {
        await deps.vault.set(GITHUB_TOKEN_SECRET, result.token);
      } catch (error) {
        noteFailure("GitHub のサインイン（合言葉の保存）", error);
        return show({ kind: "signedOut", clientReady, failure: "unknown" });
      }
      // 名前は飾り。読めなくても、時間がかかっても、サインイン済みへ進む（2026-12-13 AQUOS：ここで止まり、画面がコードのまま残った）
      const user = await withTimeout(deps.fetchUser(result.token), 15_000, "GitHub の名前の読み取り").catch((error: unknown) => {
        noteFailure("GitHub のサインイン（名前の読み取り）", error);
        return undefined;
      });
      writeGithubUser(deps.storage, user);
      show({ kind: "signedIn", login: user?.login });
      if (alive()) deps.afterSignIn?.();
    });
  };

  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-gh]");
    if (!target) return;
    switch (target.dataset.gh) {
      case "signin":
        void begin();
        return;
      case "open":
        // 写すのは押した瞬間（pointerdown）。click でも念のため写す（写せなくても開く。画面にコードは出ている）
        copyCode();
        return;
      case "cancel":
        wait?.stop();
        wait = undefined;
        if (deps.pending) void clearPending(deps.pending);
        show({ kind: "signedOut", clientReady });
        return;
      case "signout":
        void askChoice(SIGN_OUT_QUESTION, "サインアウト", "やめる").then(async (yes) => {
          if (!yes) return;
          await deps.vault.remove(GITHUB_TOKEN_SECRET);
          writeGithubUser(deps.storage, undefined);
          show({ kind: "signedOut", clientReady });
        });
        return;
    }
  });

  show({ kind: "busy" });
  const signedOut = async () => {
    // 待っている途中のサインインがあれば、新しいコードを取らずに続きから待つ（2026-12-13 AQUOS。引継ぎ書 326章）
    const pending = clientReady && deps.pending ? await readPending(deps.pending, (deps.now ?? Date.now)()) : undefined;
    if (!alive()) return;
    if (pending) return awaitToken(pending.code);
    if (deps.start && clientReady) void begin();
    else show({ kind: "signedOut", clientReady });
  };
  void deps.vault.get(GITHUB_TOKEN_SECRET).then(
    (token) => {
      if (!token) return void signedOut();
      if (deps.pending) void clearPending(deps.pending);
      show({ kind: "signedIn", login: readGithubUser(deps.storage)?.login });
    },
    () => void signedOut()
  );

  return {
    destroy() {
      destroyed = true;
      wait?.stop();
      document.removeEventListener("visibilitychange", onVisible);
      void resumed.then((handle) => handle?.remove());
    },
  };
}
