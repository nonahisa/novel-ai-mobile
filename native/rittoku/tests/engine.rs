//! 本物のモデルで動かす試験。モデルの置き場を NOVELAI_RITTOKU_MODELS で渡したときだけ走る（モデルはリポジトリに入れない）。
//! エンジンはプロセスに1つなので、試験も1つにまとめる
use novelai_rittoku::call;
use serde_json::{json, Value};
use std::time::Instant;

fn ask(value: Value) -> Value {
    serde_json::from_str(&call(&value.to_string())).unwrap()
}
fn words(answer: &Value) -> Vec<String> {
    answer["candidates"].as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_string()).collect()
}

#[test]
fn 起こして変換し覚えて止める() {
    assert!(call("{").contains("error"));
    assert!(ask(json!({"op": "ask", "id": 1, "reading": "かぜ"}))["error"].as_str().unwrap().contains("起きていない"));
    assert!(ask(json!({"op": "start", "models": "無い所", "work": "無い所"}))["error"].as_str().unwrap().contains("モデルが無い"));
    let Ok(models) = std::env::var("NOVELAI_RITTOKU_MODELS") else { return };

    let work = std::env::temp_dir().join(format!("novelai-rittoku-{}", std::process::id()));
    let ready = ask(json!({"op": "start", "models": models, "work": work}));
    assert_eq!(ready["ready"], true, "{ready}");
    let words_of_work = json!([["風見璃寿", "かざみりじゅ", "character"], ["壊\tれ", "こわれ", "term"]]);
    assert_eq!(ask(json!({"op": "work", "id": "c-0123456789abcdef", "title": "灯台守_確認用", "words": words_of_work}))["ok"], true);
    let convert = |id: u32, reading: &str| ask(json!({"op": "ask", "id": id, "reading": reading, "context": "霧が港へ下りてくると、"}));
    let started = Instant::now();
    let wind = convert(2, "つめたいかぜがふいた");
    println!("{:?} {:?}\n{wind}", started.elapsed(), words(&wind));
    assert!(words(&wind).iter().any(|w| w == "冷たい風が吹いた"));
    // 設定資料の語が、辞書のファイルから候補に出る
    let name = convert(3, "かざみりじゅ");
    println!("{name}");
    assert_eq!(words(&name)[0], "風見璃寿");
    assert_eq!(name["learn_key"], "c-0123456789abcdef");
    // 文節に分ける。読みを渡さなければ、作品の語の読みも引く。つなぐと元に戻る
    let cut = |text: &str, reading: Option<&str>| {
        let answer = ask(json!({"op": "segments", "text": text, "context": "霧が港へ下りてくると、", "reading": reading}));
        println!("{answer}");
        let parts: Vec<(String, String)> = answer["segments"].as_array().unwrap().iter().map(|s| (s["text"].as_str().unwrap().into(), s["reading"].as_str().unwrap().into())).collect();
        assert_eq!(parts.iter().map(|p| p.0.as_str()).collect::<String>(), text);
        if let Some(reading) = reading {
            assert_eq!(parts.iter().map(|p| p.1.as_str()).collect::<String>(), reading);
        }
        parts
    };
    let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
    assert_eq!(cut("灯台の日を落とした", Some("とうだいのひをおとした")), [pair("灯台の", "とうだいの"), pair("日を", "ひを"), pair("落とした", "おとした")]);
    assert_eq!(cut("風見璃寿は手紙を読んだ", None), [pair("風見璃寿は", "かざみりじゅは"), pair("手紙を", "てがみを"), pair("読んだ", "よんだ")]);
    for text in ["「待って」と言いかけて、口を閉じた。", "……", "ABCの𠮷野家", "あ"] {
        cut(text, None);
    }
    let started = Instant::now();
    cut("冷たい風が吹いた", Some("つめたいかぜがふいた"));
    println!("文節 {:?}", started.elapsed());
    // 作品を替えると、前の作品の語は出ない
    assert_eq!(ask(json!({"op": "work", "id": "c-fedcba9876543210", "title": "別の作品_確認用", "words": []}))["ok"], true);
    assert_ne!(words(&convert(7, "かざみりじゅ"))[0], "風見璃寿");
    // 選んだ候補を覚えると、上に来る
    let before = words(&convert(4, "かう"));
    let pick = before.iter().skip(1).find(|w| w.chars().any(|c| c >= '一')).unwrap().clone();
    assert_eq!(ask(json!({"op": "learn", "reading": "かう", "text": pick, "key": "c-fedcba9876543210"}))["ok"], true);
    let after = words(&convert(5, "かう"));
    println!("{before:?}\n{after:?}");
    let at = |list: &[String]| list.iter().position(|w| *w == pick).unwrap();
    assert!(at(&after) < at(&before));
    assert_eq!(ask(json!({"op": "stop"}))["ok"], true);
    assert!(convert(6, "かぜ")["error"].is_string());
    std::fs::remove_dir_all(&work).unwrap();
}
