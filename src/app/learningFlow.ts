import { noteFailure } from "../platform/failureLog";
import type { createGitFs } from "../platform/gitFs";
import { checkLearningRepo } from "../platform/learningShare";
import { learningStateOf, prepareLearning, readLearningSwitch, receiveLearning, writeLearningSwitch, type LearningEngine, type LearningPlace } from "../platform/learningSync";
import { learningFilesIn } from "../platform/workPush";
import { workRepo } from "../platform/workSync";
import { readRepoTarget } from "../platform/workSyncRun";
import { askLearningRemoval, askLearningSync, showLearningStatus, type LearningStatus } from "./learningDialog";

/**
 * **学習した文字変換の同期の、入り切りと出番**（D0329〜D0333。運ぶのは `platform/learningSync.ts`）。
 *
 * はじめは切。漢字変換を使っていて、自分だけが見られる非公開の作品を開いたときに、1度だけ訊く。あとからは、キーボードの［形］の行で替える。
 * **エンジンが書き出せないあいだは、行も窓も出さず、1度だけの問いも使わない**
 */
type GitFs = ReturnType<typeof createGitFs>;

export interface LearningDeps {
  engine: LearningEngine;
  fs: () => GitFs;
  token: () => Promise<string | undefined>;
  storage: Pick<Storage, "getItem" | "setItem"> | undefined;
  base?: string;
  check?: typeof checkLearningRepo;
  /** 窓（テストで替える） */
  windows?: { ask: typeof askLearningSync; show: typeof showLearningStatus; remove: typeof askLearningRemoval };
  /** 作品の GitHub から記録を消し、済んだかを返す（結果を知らせるのも、こちら） */
  remove: (root: string) => Promise<boolean>;
}

export class LearningFlow {
  private readonly seen = new Set<string>();
  private asking = false;

  private readonly windows: NonNullable<LearningDeps["windows"]>;

  constructor(private readonly deps: LearningDeps) {
    this.windows = deps.windows ?? { ask: askLearningSync, show: showLearningStatus, remove: askLearningRemoval };
  }

  /** ［形］の窓に出す行。出さないときは undefined */
  async label(): Promise<string | undefined> {
    return (await this.deps.engine.canSync()) ? `学習した文字変換の同期（${this.on() ? "入" : "切"}）` : undefined;
  }

  /** ［形］の行を押した */
  async open(root: string, title: string): Promise<void> {
    if (!this.on()) {
      if (await this.windows.ask()) await this.turnOn(root);
      return;
    }
    const answer = await this.windows.show(title, await this.status(root), await this.recorded(root));
    if (answer === "stop") {
      this.write("off");
      if ((await this.recorded(root)) && (await this.windows.remove(title, "stopped"))) await this.deps.remove(root);
    } else if (answer === "remove" && (await this.windows.remove(title, "asked"))) {
      // 消せなかったら入のまま（切にすると、消すボタンのある窓を開けなくなる）
      if (await this.deps.remove(root)) this.write("off");
    }
  }

  /**
   * 同期のあと。**記録の在る作品が、公開・共有に変わっていたら知らせる**（新しく載せるのは、送る側が止めている）。
   * 切にしたあとで公開することもあるので、入り切りは見ない。記録が無ければ GitHub にも訊かない。［残す］は、状態が変わるまで覚える
   */
  async synced(root: string, title: string): Promise<void> {
    try {
      const key = `novelai.learningKept:${root}`;
      if (!(await this.deps.engine.canSync()) || !(await this.recorded(root))) return;
      const status = await this.status(root);
      if (status === "private" || status === "no_uid") this.deps.storage?.setItem(key, "");
      if ((status !== "public" && status !== "shared") || this.deps.storage?.getItem(key) === status) return;
      if (await this.windows.remove(title, status)) await this.deps.remove(root);
      else this.deps.storage?.setItem(key, status);
    } catch (error) {
      noteFailure("学習した文字変換の同期（公開範囲の確認）", error);
    }
  }

  /** 漢字変換を使える形で、話を開いた。`idle` は、まだ打ち始めていないか（打っている途中に窓を出さない） */
  async opened(root: string, idle: () => boolean): Promise<void> {
    try {
      const choice = readLearningSwitch(this.deps.storage);
      if (choice === "off" || this.asking || !(await this.deps.engine.canSync())) return;
      if (choice === "on") return await this.receive(root);
      if ((await this.status(root)) !== "private" || this.asking || !idle()) return;
      this.asking = true;
      try {
        if (await this.windows.ask()) await this.turnOn(root);
        else this.write("off");
      } finally {
        this.asking = false;
      }
    } catch (error) {
      noteFailure("学習した文字変換の同期", error);
    }
  }

  /** 送信に渡す物。切なら undefined */
  preparer(token: string, fs: GitFs): ((place: LearningPlace) => Promise<string | undefined>) | undefined {
    return this.on() ? (place) => prepareLearning(fs, place, token, this.deps.engine, this.deps.check) : undefined;
  }

  /** 前に同期した版に、どれかの端末の記録が在るか（書庫なら、中のどの作品でも） */
  private async recorded(root: string): Promise<boolean> {
    const { dir, prefix } = workRepo(root, this.deps.base);
    return (await learningFilesIn(this.deps.fs(), dir, (path) => path.startsWith(prefix))).length > 0;
  }

  private on(): boolean {
    return readLearningSwitch(this.deps.storage) === "on";
  }

  private write(value: "on" | "off"): void {
    if (this.deps.storage) writeLearningSwitch(this.deps.storage, value);
  }

  private async turnOn(root: string): Promise<void> {
    this.write("on");
    await this.receive(root);
  }

  private async receive(root: string): Promise<void> {
    await receiveLearning(this.deps.fs(), workRepo(root, this.deps.base), this.deps.engine, this.seen);
  }

  private async status(root: string): Promise<LearningStatus> {
    const fs = this.deps.fs();
    const place = workRepo(root, this.deps.base);
    const target = await readRepoTarget(fs, place.dir);
    const token = target && (await this.deps.token());
    return target && token ? learningStateOf(fs, { ...place, owner: target.owner, repo: target.repo }, token, this.deps.check) : "local";
  }
}
