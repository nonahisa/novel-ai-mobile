/**
 * 変換のエンジン（native/rittoku）を Android の arm64 向けに組み、APK に入る所へ置く。
 * 置かなくても APK は組める（そのアプリでは変換のエンジンが「無い」になる）。
 * 要る物：Rust（rustup target add aarch64-linux-android）と、Android の NDK（場所は ANDROID_NDK_HOME）
 * `--x86_64`：PC のエミュレーターで確かめるときの分を組む。確かめたあとは jniLibs/x86_64 を消す（配る APK には入れない）
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

const ndk = process.env.ANDROID_NDK_HOME;
if (!ndk || !existsSync(ndk)) throw new Error("ANDROID_NDK_HOME に、NDK のフォルダーを渡してください");
const windows = process.platform === "win32";
const host = windows ? "windows-x86_64" : process.platform === "darwin" ? "darwin-x86_64" : "linux-x86_64";
const bin = path.join(ndk, "toolchains", "llvm", "prebuilt", host, "bin");
const [cmd, exe] = windows ? [".cmd", ".exe"] : ["", ""];
const crate = path.resolve("native/rittoku");
const target = process.env.CARGO_TARGET_DIR ?? path.join(crate, "target");
const [abi, triple] = process.argv.includes("--x86_64") ? ["x86_64", "x86_64-linux-android"] : ["arm64-v8a", "aarch64-linux-android"];
const key = triple.replaceAll("-", "_");
// 24 は、モバイル版の minSdkVersion と同じ
const clang = path.join(bin, `${triple}24-clang${cmd}`);
const result = spawnSync("cargo", ["build", "--release", "--locked", "--lib", "--target", triple], {
  cwd: crate,
  stdio: "inherit",
  env: {
    ...process.env,
    CARGO_TARGET_DIR: target,
    CARGO_NET_GIT_FETCH_WITH_CLI: "true",
    [`CARGO_TARGET_${key.toUpperCase()}_LINKER`]: clang,
    // 16KB の記憶の区切りの端末でも読めるように
    [`CARGO_TARGET_${key.toUpperCase()}_RUSTFLAGS`]: "-C link-arg=-Wl,-z,max-page-size=16384",
    [`CC_${key}`]: clang,
    [`CXX_${key}`]: path.join(bin, `${triple}24-clang++${cmd}`),
    [`AR_${key}`]: path.join(bin, `llvm-ar${exe}`),
  },
});
if (result.status !== 0) process.exit(result.status ?? 1);
const to = path.resolve("android/app/src/main/jniLibs", abi);
mkdirSync(to, { recursive: true });
copyFileSync(path.join(target, triple, "release/libnovelai_rittoku.so"), path.join(to, "libnovelai_rittoku.so"));
console.log(`エンジンを置きました（${abi}・${(statSync(path.join(to, "libnovelai_rittoku.so")).size / 1e6).toFixed(1)}MB）`);
