use aqua_companion::{
    chat::Chat,
    chat_store::ChatStore,
    life::{Clock, Life},
    reading::{Book, BookKey, ReadingAction, ReadingPhase},
};
use std::{fs, sync::Arc, time::{SystemTime, UNIX_EPOCH}};

fn clock(now: u64) -> Clock {
    Clock {
        now, hour: 14, within_hour: 0, lively: false, chibi: true,
        can_read: true, can_put_book: true, busy: false, can_stroll: None,
    }
}

fn receipt(life: &mut Life, action: ReadingAction, now: u64) {
    life.reading_action(&action, life.revision(), clock(now)).unwrap();
}

#[test]
fn autonomous_selection_waits_for_book_and_seat_then_requires_exact_current_receipts() {
    let mut life = (1..=256).find_map(|seed| {
        let mut life = Life::new(100);
        life.stagger(seed);
        life.reading_poll(true, clock(200));
        life.snapshot().reading.is_some().then_some(life)
    }).unwrap();
    let selected = life.snapshot();
    assert_eq!(selected.posture, "idle");
    assert_eq!(selected.book, "unknown");
    assert_eq!(selected.reading.unwrap().phase, ReadingPhase::AwaitingBook);
    assert!(life.reading_action(&ReadingAction::Seat, life.revision(), clock(201)).is_err());
    assert!(life.reading_action(&ReadingAction::Progress { unit: 0, offset: 1 }, life.revision(), clock(201)).is_err());
    receipt(&mut life, ReadingAction::TakeBook, 201);
    assert_eq!(life.snapshot().book, "hand");
    assert_eq!(life.snapshot().posture, "idle");
    receipt(&mut life, ReadingAction::Seat, 202);
    assert_eq!(life.snapshot().posture, "read");
    let unit = life.reading_unit().unwrap();
    let end = unit.text.chars().count();
    assert!(life.reading_action(&ReadingAction::Progress { unit: 1, offset: 1 }, life.revision(), clock(203)).is_err());
    receipt(&mut life, ReadingAction::Progress { unit: 0, offset: 3 }, 203);
    assert!(life.read_evidence().is_empty());
    let stale = life.revision();
    receipt(&mut life, ReadingAction::Interrupt, 204);
    receipt(&mut life, ReadingAction::Interrupt, 205);
    let paused = life.snapshot();
    assert_eq!(paused.posture, "read");
    assert_eq!(paused.reading.unwrap().book.bookmark.offset, 3);
    assert!(life.reading_action(&ReadingAction::Progress { unit: 0, offset: end }, stale, clock(205)).is_err());
    receipt(&mut life, ReadingAction::Resume, 206);
    receipt(&mut life, ReadingAction::Progress { unit: 0, offset: end }, 207);
    assert_eq!(life.read_evidence(), vec![unit]);
    assert_eq!(life.snapshot().reading.unwrap().book.bookmark.through, 1);
    assert_eq!(life.snapshot().reading.unwrap().book.bookmark.offset, 0);
    assert!(life.reading_action(&ReadingAction::Progress { unit: 0, offset: end }, life.revision(), clock(208)).is_err());
    let before_hide = life.revision();
    life.reading_poll(false, clock(209));
    assert!(life.reading_action(&ReadingAction::Progress { unit: 1, offset: 4 }, before_hide, clock(209)).is_err());
    assert_eq!(life.read_evidence().len(), 1);
    receipt(&mut life, ReadingAction::Resume, 210);
    let revision = life.revision();
    assert!(life.reading_action(&ReadingAction::Progress { unit: 1, offset: 4 }, revision, clock(240)).is_err());
    life.reading_poll(true, clock(240));
    assert_eq!(life.read_evidence().len(), 1);
    assert!(life.valid());
}

#[test]
fn gifts_and_versions_are_independent_and_old_saves_do_not_invent_reading() {
    let mut life = Life::new(100);
    let key = BookKey { id: "gift".into(), edition: "2026".into() };
    let book = Book { key: key.clone(), title: "测试读物".into(), units: vec!["鱼🦈。".into(), "未来的证据".into()] };
    receipt(&mut life, ReadingAction::GiftBook { book: book.clone() }, 100);
    assert!(life.reading_action(&ReadingAction::GiftBook { book: Book { units: vec!["替换".into()], ..book.clone() } }, life.revision(), clock(101)).is_err());
    receipt(&mut life, ReadingAction::Select { book: key.clone() }, 101);
    receipt(&mut life, ReadingAction::TakeBook, 102);
    receipt(&mut life, ReadingAction::Seat, 103);
    receipt(&mut life, ReadingAction::Progress { unit: 0, offset: 3 }, 104);
    assert!(life.reading_evidence_prompt().unwrap().contains("鱼🦈。"));
    assert!(!life.reading_evidence_prompt().unwrap().contains("未来的证据"));
    receipt(&mut life, ReadingAction::Stop, 105);
    let new_key = BookKey { edition: "2027".into(), ..key.clone() };
    receipt(&mut life, ReadingAction::GiftBook { book: Book { key: new_key.clone(), ..book } }, 106);
    receipt(&mut life, ReadingAction::Select { book: new_key }, 107);
    assert_eq!(life.snapshot().reading.unwrap().book.bookmark.through, 0);
    assert_eq!(life.read_evidence()[0].book, key);
    assert!(life.valid());
    let mut legacy = Life::new(100);
    legacy.act("menu", "read", 0, clock(100)).unwrap();
    let old_json = serde_json::to_string(&legacy).unwrap();
    assert!(!old_json.contains("reading"));
    let reopened: Life = serde_json::from_str(&old_json).unwrap();
    assert_eq!(reopened.snapshot().posture, "read");
    assert!(reopened.read_evidence().is_empty());
}

#[test]
fn chat_persists_bookmark_and_evidence_across_forms_restart_and_failed_write() {
    let root = std::env::temp_dir().join(format!("aqua-reading-test-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    let store = ChatStore::at_root(root.clone());
    let open = || Chat::new(None, store.clone(), true, Arc::new(|_, _| {}));
    let chat = open();
    let mut state = chat.reading_poll(1, true).unwrap();
    let book = chat.reading_catalog(1).unwrap()[0].key.clone();
    let act = |state: &aqua_companion::life::LifeSnapshot, action| chat.reading_action(1, &action, state.revision).unwrap();
    state = act(&state, ReadingAction::Select { book });
    state = act(&state, ReadingAction::TakeBook);
    state = act(&state, ReadingAction::Seat);
    let unit = chat.reading_unit(1).unwrap();
    state = act(&state, ReadingAction::Progress { unit: 0, offset: unit.text.chars().count() });
    state = act(&state, ReadingAction::Progress { unit: 1, offset: 3 });
    let bookmark = state.reading.as_ref().unwrap().book.bookmark;
    let stale = state.revision;
    chat.set_form(1, "mature");
    assert!(chat.reading_action(1, &ReadingAction::Progress { unit: 1, offset: 4 }, stale).is_err());
    state = chat.reading_poll(1, true).unwrap();
    assert_eq!(state.reading.as_ref().unwrap().phase, ReadingPhase::Reading);
    assert_eq!(state.reading.as_ref().unwrap().book.bookmark, bookmark);
    chat.set_form(1, "q");
    state = chat.reading_poll(1, true).unwrap();
    assert_eq!(state.reading.as_ref().unwrap().book.bookmark, bookmark);
    assert_eq!(store.load_life(1).unwrap().life.snapshot().reading, state.reading);
    assert_eq!(chat.read_evidence(2).unwrap(), vec![]);
    assert!(chat.voice_context(1).unwrap().contains(&unit.text));
    assert!(!chat.voice_context(1).unwrap().contains("守灯人"));
    state = chat.reading_poll(1, true).unwrap();
    assert_eq!(state.reading.as_ref().unwrap().phase, ReadingPhase::Reading);
    assert_eq!(state.reading.as_ref().unwrap().book.bookmark, bookmark);
    let blocked = root.join("pets/pet-1/life.json.tmp");
    fs::create_dir(&blocked).unwrap();
    assert!(chat.reading_action(1, &ReadingAction::Progress { unit: 1, offset: 4 }, state.revision).is_err());
    fs::remove_dir(&blocked).unwrap();
    assert_eq!(store.load_life(1).unwrap().life.snapshot().reading.as_ref().unwrap().book.bookmark, bookmark);
    drop(chat);
    let reopened = open();
    let after = reopened.reading_poll(1, true).unwrap();
    assert_eq!(after.reading.as_ref().unwrap().book.bookmark, bookmark);
    assert_eq!(after.reading.as_ref().unwrap().phase, ReadingPhase::Paused);
    assert!(after.revision > state.revision);
    assert!(reopened.reading_action(1, &ReadingAction::Progress { unit: 1, offset: 4 }, state.revision).is_err());
    assert_eq!(reopened.read_evidence(1).unwrap(), vec![unit]);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn desktop_poll_invalidates_hidden_stroll_and_preserves_modern_reading_availability() {
    let chat = Chat::new(None, ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    chat.desktop_poll(1, true, true).unwrap();
    let strolling = chat.life_action(1, "menu", "stroll", 0).unwrap();
    assert_eq!(strolling.step, "stroll");
    assert!(chat.stride_allowed(1, strolling.revision));
    let hidden = chat.desktop_poll(1, false, true).unwrap();
    assert_eq!(hidden.posture, "idle");
    assert!(!chat.stride_allowed(1, strolling.revision));
    assert!(chat.renderer_action(1, "complete", "stroll", strolling.revision, false).is_err());
    let ready = chat.desktop_poll(1, true, true).unwrap();
    let book = chat.reading_catalog(1).unwrap()[0].key.clone();
    let selected = chat.reading_action(1, &ReadingAction::Select { book }, ready.revision).unwrap();
    assert_eq!(selected.reading.unwrap().phase, ReadingPhase::AwaitingBook);
}
