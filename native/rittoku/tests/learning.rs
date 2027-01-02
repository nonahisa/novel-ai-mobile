//! 学習の書き出しと受け取り（モデルは要らない）。置き場は環境の変数で決まり、プロセスに1つなので、試験も1つにまとめる
use novel_ime_core::record;
use novelai_rittoku::call;
use serde_json::{json, Value};

const WORK: &str = "0f9a1c52-3b7d-4e7a-9c11-5d2f6a8b9c01";
const OTHER: &str = "1f9a1c52-3b7d-4e7a-9c11-5d2f6a8b9c02";

fn ask(value: Value) -> Value {
    serde_json::from_str(&call(&value.to_string())).unwrap()
}

#[test]
fn 起こさずに_作品1つの学習を書き出し_ほかの端末の分を受け取る() {
    let place = std::env::temp_dir().join(format!("novelai-learning-{}", std::process::id()));
    let export = |id: &str| ask(json!({"op": "export", "work": place, "id": id}));
    assert_eq!(ask(json!({"op": "learning"})), json!({"sync": true}));
    // まだ何も覚えていない
    let empty = export(WORK);
    assert_eq!(empty["lines"], 0, "{empty}");
    let device = empty["device"].as_str().unwrap().to_string();
    // 置き場の外には書かない
    assert!(record::dir().starts_with(&place), "{:?}", record::dir());

    let learn = |op: &str, work: &str, reading: &str, text: &str| record::append(op, work, reading, text, None).unwrap();
    learn("選んだ", WORK, "かざみ", "風見");
    learn("選んだ", OTHER, "かざみ", "風美");
    learn("選んだ", "共通", "かぜ", "風邪");
    learn("選んだ", WORK, "まって", "「待って」");
    let mine = export(WORK);
    let text = mine["text"].as_str().unwrap();
    assert_eq!((mine["lines"].as_u64(), mine["device"].as_str()), (Some(1), Some(device.as_str())), "{mine}");
    assert!(text.starts_with("#novel-ime-sync 2 ") && text.contains("風見"));
    // ほかの作品・共通・文の形の行は出ない。時刻は日付まで
    assert!(!text.contains("風美") && !text.contains("風邪") && !text.contains("待って"), "{text}");
    let row: Value = serde_json::from_str(text.lines().nth(1).unwrap()).unwrap();
    assert!(row["t"].as_u64().unwrap() % 86_400_000 < 60_000);

    // ほかの端末の写し：何度受け取っても1回分。ほかの作品の番号では受け取らない
    let foreign = text.replace(&device, "0123456789abcdef").replace("風見", "風視");
    let import = |id: &str, text: &str| ask(json!({"op": "import", "work": place, "id": id, "text": text}));
    for _ in 0..2 {
        assert_eq!(import(WORK, &foreign), json!({"ok": true}));
    }
    assert_eq!(import(OTHER, &foreign), json!({"ok": true}));
    let came = record::foreign();
    assert_eq!(came.len(), 1, "{came:?}");
    assert_eq!((came[0]["作品"].as_str(), came[0]["書き方"].as_str()), (Some(WORK), Some("風視")));
    // 自分の写しに、ほかの端末の分は混ざらない
    assert_eq!(export(WORK)["text"], mine["text"]);

    // 読めない物・番号でない物は、訳を返す
    for bad in ["", "ただの字", "#novel-ime-sync 2 dev=0123456789abcdef\n{}"] {
        assert!(import(WORK, bad)["error"].is_string(), "{bad}");
    }
    for bad in ["", "共通", "test-1"] {
        assert!(export(bad)["error"].is_string(), "{bad}");
    }
    assert!(ask(json!({"op": "export", "id": WORK}))["error"].as_str().unwrap().contains("work が無い"));
    std::fs::remove_dir_all(&place).unwrap();
}
