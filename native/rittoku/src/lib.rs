//! Rittoku IME のエンジンを、アプリの中で動かす口。1行の JSON を渡すと、1行の JSON が返る。
//!
//! - `{"op":"start","models":"…","work":"…"}`：モデルの置き場と、書いてよい置き場（アプリ専用の領域）を渡して起こす
//! - `{"op":"work","id":"…","title":"…","words":[["風見","かざみ","character"],…]}`：打つ作品と、その設定資料の語（表記・読み・種類）
//! - `{"op":"ask",…}`：変換を頼む（欄はエンジンの `compat::Request`。`app` はこちらで付ける）
//! - `{"op":"learn","reading":"…","text":"…","key":"…"}`：選んだ候補を覚える（`key` は答えの `learn_key`）
//! - `{"op":"segments","text":"…","context":"…","reading":"…"}`：字を文節に分ける（`{"segments":[{"text","reading"},…]}`）。`reading` を省くと、読みも引く（確定した字を直すとき）
//! - `{"op":"learning"}`：学習を書き出せるか（`{"sync":true}`）
//! - `{"op":"export","work":"…","id":"…"}`：作品1つの学習の写し（`{"device","text","lines"}`）。時刻は日付に丸めてある
//! - `{"op":"import","work":"…","id":"…","text":"…"}`：ほかの端末の写しを足す。起きていれば、次の変換から効く
//! - `{"op":"stop"}`：止めて、メモリーを返す
//!
//! 学習の3つは、起こしていなくても答える（送信のためだけに、大きいモデルを読み込ませない）
//!
//! 頼みは1つずつ順に答える。待たせるので、画面のスレッドからは呼ばない。失敗は `{"error":"…"}` で返す（panic でアプリごと落とさない）
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use anyhow::{bail, ensure, Context, Result};
use novel_ime_core::compat::{load, Args, Engine};
use novel_ime_core::record;
use serde_json::{json, Value};
use setsuna_core::{bunsetsu, engine_client::Word, segments::char_starts};

static ENGINE: Mutex<Option<Running>> = Mutex::new(None);

struct Running {
    engine: Engine,
    /// 書いてよい置き場
    place: PathBuf,
    /// 打つ作品の知らせと、書いた時
    notice: Option<(Value, Instant)>,
}

/// エンジンへの名乗り。作品の知らせは、頼みの `app` と同じ名前のときに効く
const APP: &str = "com.nonahisa.novelai";
/// 作品の知らせを書き直す間（エンジンは15分より古い知らせを使わない）
const NOTICE_AGE: Duration = Duration::from_secs(5 * 60);

/// 仮のファイルに書いてから名前を替える（エンジンに書きかけを読ませない）
fn put(path: &Path, text: &str) -> Result<()> {
    let draft = path.with_extension("tmp");
    std::fs::write(&draft, text)?;
    Ok(std::fs::rename(&draft, path)?)
}

impl Running {
    fn announce(&mut self) -> Result<()> {
        let Some((notice, written)) = &mut self.notice else { return Ok(()) };
        let now = chrono::Local::now().to_rfc3339();
        let dir = self.place.join("連携").join(APP);
        std::fs::create_dir_all(&dir)?;
        notice["at"] = json!(now);
        put(&dir.join("app.json"), &json!({"v": 1, "appId": APP, "processes": [APP], "at": now}).to_string())?;
        put(&dir.join("context.json"), &notice.to_string())?;
        *written = Instant::now();
        Ok(())
    }

    fn work(&mut self, id: &str, title: &str, words: &Value) -> Result<()> {
        let mut lines = String::from("#ime-dictionary v1\n");
        for word in words.as_array().context("words が無い")? {
            let row: Vec<&str> = (0..3).filter_map(|i| word[i].as_str()).collect();
            // タブ・改行のある語は行を壊すので、その語だけ飛ばす
            if row.len() == 3 && !row.iter().any(|cell| cell.contains(['\t', '\n', '\r'])) {
                lines.push_str(&row.join("\t"));
                lines.push('\n');
            }
        }
        let mut hasher = std::hash::DefaultHasher::new();
        lines.hash(&mut hasher);
        let dictionary = self.place.join("作品の語.tsv");
        put(&dictionary, &lines)?;
        self.notice = Some((json!({"v": 1, "id": id, "title": title, "folder": self.place, "dictionary": dictionary, "dictionaryHash": format!("{:x}", hasher.finish()), "vertical": false}), Instant::now()));
        self.announce()
    }
}

impl Running {
    fn analyze(&mut self, item: Value) -> Result<Vec<Word>> {
        let answer: Value = serde_json::from_str(&self.engine.respond(&json!({"app": APP, "analyze": [item]}).to_string()))?;
        Ok(serde_json::from_value(answer["analyses"][0].clone())?)
    }

    /// 字を文節に分ける。分けられなければ、丸ごと1つ。返す字と読みは、つなぐと元に戻る
    fn segments(&mut self, text: &str, context: &str, reading: Option<&str>) -> Result<Value> {
        ensure!(!text.is_empty(), "text が空");
        let reading = match reading {
            Some(reading) => reading.to_string(),
            // 作品の語・覚えた語の読みを先に引き、残りは解析器の読み
            None => {
                let words = self.analyze(json!({"text": text, "context": context, "reconvert": true}))?;
                words.into_iter().map(|word| word.reading.unwrap_or(word.surface)).collect()
            }
        };
        let words = self.analyze(json!({"text": text, "context": context, "reading": reading}))?;
        let cut = char_starts(&reading, text, None).and_then(|starts| bunsetsu::cut(text, &reading, &words, &starts));
        let Some((_, parts, _)) = cut else { return Ok(json!({"segments": [{"text": text, "reading": reading}]})) };
        let take = |of: &str, (from, to): (usize, usize)| of.chars().skip(from).take(to - from).collect::<String>();
        let parts: Vec<Value> = parts.iter().map(|part| json!({"text": take(text, part.text), "reading": take(&reading, part.reading)})).collect();
        Ok(json!({"segments": parts}))
    }
}

const CONVERTER: &str = "Diphylleia-v1.1-flash/Diphylleia-v1.1-flash.manifest.json";
const ANALYZER: &str = "analyzer/nid-ma-v2-600k-tb-packed/analyzer.manifest.json";
const CORRECTOR: &str = "Nandina-v1.0-tiny/Nandina-v1.0-tiny.manifest.json";

/// エンジンの書く置き場を決める。エンジンのどの口よりも先に呼ぶ
fn settle(work: &str) -> Result<()> {
    std::fs::create_dir_all(work).context("書く置き場を作れない")?;
    // 学習・状態は、渡された置き場の中だけに書かせる。HOME は替えない（アプリのほかの所が見ている）。
    // 頼みの記録（NOVEL_IME_REQLOG）は付けない
    for (key, place) in [
        ("LOCALAPPDATA", ""),
        ("APPDATA", ""),
        ("NOVEL_IME_LEARN", "/学習"),
        ("NOVEL_IME_WORDS", "/単語"),
        ("NOVEL_IME_STATE", "/state.json"),
        ("NOVEL_IME_MACHINE", "/機械.json"),
        ("NOVEL_IME_SHELL_LEARN", "/learning.jsonl"),
    ] {
        let value = format!("{work}{place}");
        // 起きているエンジンの裏の仕事が読んでいるかもしれないので、同じなら触らない
        if std::env::var_os(key).is_none_or(|now| now != *value) {
            std::env::set_var(key, value);
        }
    }
    Ok(())
}

fn wake(models: &str, work: &str) -> Result<(Engine, String)> {
    let model = |path: &str| format!("{models}/{path}");
    for path in [CONVERTER, ANALYZER, CORRECTOR] {
        ensure!(Path::new(&model(path)).is_file(), "モデルが無い：{path}");
    }
    settle(work)?;
    load(&Args::parse(&[
        "--manifest".to_string(),
        model(CONVERTER),
        "--emit-alignment".to_string(),
        format!("--analyzer={}", model(ANALYZER)),
        format!("--corrector={}", model(CORRECTOR)),
        "--corrector-threshold=4".to_string(),
    ]))
}

fn run(line: &str) -> Result<String> {
    let mut request: Value = serde_json::from_str(line).context("頼みが JSON でない")?;
    request["app"] = json!(APP);
    let text = |key: &str| request[key].as_str().with_context(|| format!("{key} が無い"));
    let mut slot = ENGINE.lock().unwrap_or_else(|e| e.into_inner());
    let done = || json!({"ok": true}).to_string();
    match text("op")? {
        "start" => {
            let (engine, ready) = wake(text("models")?, text("work")?)?;
            *slot = Some(Running { engine, place: text("work")?.into(), notice: None });
            return Ok(ready);
        }
        "stop" => {
            *slot = None;
            return Ok(done());
        }
        "learning" => return Ok(json!({"sync": true}).to_string()),
        "export" => {
            settle(text("work")?)?;
            let copy = record::export_day(Some(text("id")?))?;
            return Ok(json!({"device": record::machine_id(), "text": copy.text, "lines": copy.lines}).to_string());
        }
        "import" => {
            settle(text("work")?)?;
            record::import_work(text("id")?, text("text")?)?;
            return Ok(done());
        }
        _ => {}
    }
    let running = slot.as_mut().context("起きていない")?;
    match text("op")? {
        "work" => running.work(text("id")?, text("title")?, &request["words"]).map(|_| done()),
        "ask" => {
            if running.notice.as_ref().is_some_and(|(_, written)| written.elapsed() > NOTICE_AGE) {
                running.announce()?;
            }
            Ok(running.engine.respond(&request.to_string()))
        }
        "segments" => {
            if running.notice.as_ref().is_some_and(|(_, written)| written.elapsed() > NOTICE_AGE) {
                running.announce()?;
            }
            running.segments(text("text")?, request["context"].as_str().unwrap_or(""), request["reading"].as_str()).map(|answer| answer.to_string())
        }
        "learn" => running.engine.core.commit(text("reading")?, text("text")?, text("key")?).map(|_| done()),
        other => bail!("知らない op：{other}"),
    }
}

pub fn call(line: &str) -> String {
    match catch_unwind(AssertUnwindSafe(|| run(line))) {
        Ok(Ok(answer)) => answer,
        Ok(Err(error)) => json!({"error": format!("{error:#}")}).to_string(),
        Err(panic) => {
            // panic した途中のエンジンは使わない。次に start からやり直す
            *ENGINE.lock().unwrap_or_else(|e| e.into_inner()) = None;
            let why = panic.downcast_ref::<String>().cloned().or_else(|| panic.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
            json!({"error": format!("panic: {why}")}).to_string()
        }
    }
}

/// iOS から呼ぶ口。返した字は `novelai_rittoku_free` で放す
///
/// # Safety
/// `line` は、終わりに 0 のある UTF-8 の字か、null
#[no_mangle]
pub unsafe extern "C" fn novelai_rittoku_call(line: *const std::ffi::c_char) -> *mut std::ffi::c_char {
    let line = if line.is_null() { String::new() } else { std::ffi::CStr::from_ptr(line).to_string_lossy().into_owned() };
    std::ffi::CString::new(call(&line)).unwrap_or_default().into_raw()
}

/// # Safety
/// `answer` は、`novelai_rittoku_call` が返した物か、null
#[no_mangle]
pub unsafe extern "C" fn novelai_rittoku_free(answer: *mut std::ffi::c_char) {
    if !answer.is_null() {
        drop(std::ffi::CString::from_raw(answer));
    }
}

/// Android から呼ぶ口（`RittokuPlugin.java`）。字は UTF-8 のバイトで渡す（JNI の字の形は「𠮷」のような字で合わない）
#[cfg(target_os = "android")]
#[no_mangle]
#[allow(non_snake_case)]
pub unsafe extern "system" fn Java_com_nonahisa_novelai_RittokuEngine_call(env: *mut jni_sys::JNIEnv, _class: jni_sys::jclass, line: jni_sys::jbyteArray) -> jni_sys::jbyteArray {
    let table = &**env;
    let (Some(length), Some(read), Some(make), Some(write)) = (table.GetArrayLength, table.GetByteArrayRegion, table.NewByteArray, table.SetByteArrayRegion) else {
        return std::ptr::null_mut();
    };
    if line.is_null() {
        return std::ptr::null_mut();
    }
    let size = length(env, line);
    let mut bytes = vec![0u8; size as usize];
    read(env, line, 0, size, bytes.as_mut_ptr().cast());
    let answer = call(&String::from_utf8_lossy(&bytes));
    let made = make(env, answer.len() as i32);
    if !made.is_null() {
        write(env, made, 0, answer.len() as i32, answer.as_ptr().cast());
    }
    made
}
