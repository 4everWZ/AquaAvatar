use super::*;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Default)]
struct VoiceFixture {seen:Arc<Mutex<Vec<String>>>}
impl Backend for VoiceFixture{
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(8192),voice_clip:true,..Default::default()})}
        fn run(&self,_:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{emit("old text reply");Ok(Default::default())}
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{Err(Failure::Reply("unused"))}
        fn voice(&self,r:&serde_json::Value,_:&AtomicBool)->Result<VoiceWire,Failure>{
            use base64::{engine::general_purpose::STANDARD,Engine};
            self.seen.lock().unwrap().push(r["history"].to_string());
            Ok(VoiceWire{rate:24000,samples:1000,pcm:STANDARD.encode(vec![3u8;2000]),said:String::new(),reply_text:"模型并行生成的文字回答".into(),output_tokens:Some(20)})
        }
}

#[test]
fn voice_is_single_turn_and_only_acknowledged_audio_can_enter_the_real_personal_history(){
    use base64::{engine::general_purpose::STANDARD,Engine};
    let seen=Arc::new(Mutex::new(vec![]));let chat=Chat::new(Some(Arc::new(VoiceFixture{seen:seen.clone()})),ChatStore::in_memory(),false,Arc::new(|_,_|{}));
    let input=||STANDARD.encode(vec![2u8;3200]);
    assert!(chat.open_voice().is_err());action(&chat,1,"probe","");wait_for_slot(&chat);
    action(&chat,1,"send","前面的文字");wait_for_slot(&chat);
    let a=chat.open_voice().unwrap();assert!(chat.open_voice().is_err());assert!(chat.action(1,"send","overlap").is_err());
    chat.render_voice(a,input()).unwrap();assert_eq!(action(&chat,1,"state","").messages.len(),2);
    chat.finish_voice(a,240,true).unwrap();let s=action(&chat,1,"state","");
    assert!(s.messages[3].text.contains("随后停止") && !s.messages[3].text.contains("文字回答"));
    let b=chat.open_voice().unwrap();chat.finish_voice(a,1000,true).unwrap();
    assert_eq!(action(&chat,1,"state","").voice_turn,Some(b));
    assert_eq!(chat.render_voice(b,input()).unwrap().reply_text,"模型并行生成的文字回答");chat.finish_voice(b,1000,true).unwrap();
    assert_eq!(action(&chat,1,"state","").messages.last().unwrap().text,"模型并行生成的文字回答");
    // Full device playout is not a delivery receipt for a hidden parallel text channel.
    let hidden=chat.open_voice().unwrap();chat.render_voice(hidden,input()).unwrap();chat.finish_voice(hidden,1000,false).unwrap();
    assert!(action(&chat,1,"state","").messages.last().unwrap().text.contains("语音回复已播放"));
    let c=chat.open_voice().unwrap();chat.revoke_voice();assert!(chat.render_voice(c,input()).is_err());
    chat.finish_voice(c,1000,true).unwrap();
    assert_eq!(action(&chat,1,"state","").messages.len(),8);
    assert!(seen.lock().unwrap().iter().all(|s|s.contains("前面的文字")&&s.contains("old text reply")&&!s.contains(&input())));
}

#[test]
fn mandarin_recognition_is_provisional_revocable_and_only_user_sent_text_survives_restart() {
    use base64::{engine::general_purpose::STANDARD,Engine};
    use std::{fs,sync::{atomic::AtomicU8,mpsc},thread};
    static HEARD:&str="我去泡茶，你想喝什么？";
    let input=STANDARD.encode(vec![2u8;3200]);
    struct Recognizer{ mode:AtomicU8, entered:mpsc::Sender<()>, release:Mutex<mpsc::Receiver<()>>, chats:Mutex<Vec<String>> }
    impl Backend for Recognizer{
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(8192),mandarin_asr:true,..Default::default()})}
        fn run(&self,r:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            self.chats.lock().unwrap().push(serde_json::to_string(&r.messages).unwrap());emit("给我绿茶吧。");Ok(Default::default())
        }
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{unreachable!()}
        fn transcribe_zh(&self,v:&serde_json::Value,_:&AtomicBool)->Result<String,Failure>{
            assert_eq!(v.as_object().unwrap().len(),3);assert_eq!(v["op"],"transcribe_zh");assert_eq!(v["version"],2);
            assert_eq!(v["pcm"].as_str(),Some(STANDARD.encode(vec![2u8;3200]).as_str()));
            match self.mode.load(Ordering::Acquire){
                1=>{self.entered.send(()).unwrap();self.release.lock().unwrap().recv_timeout(TIMEOUT).unwrap();},
                2=>return Err(Failure::Reply("offline")), _=>{}
            }
            Ok(HEARD.to_owned())
        }
    }
    let (gate,entered)=mpsc::channel();let (release,wait)=mpsc::channel();
    let backend=Arc::new(Recognizer{mode:AtomicU8::new(0),entered:gate,release:Mutex::new(wait),chats:Mutex::default()});
    let tmp=std::env::temp_dir().canonicalize().unwrap();
    let dir=tmp.join(format!("aqua-confirmed-asr-{}-{}",std::process::id(),now_unix_secs()));fs::create_dir(&dir).unwrap();
    let store=ChatStore::at_root(dir.clone());let fresh=||Arc::new(Chat::new(Some(backend.clone()),store.clone(),false,Arc::new(|_,_|{})));
    let chat=fresh();assert!(chat.open_transcription().is_err());action(&chat,1,"probe","");wait_for_slot(&chat);
    let s=action(&chat,1,"state","");assert!(s.mandarin_asr&&!s.voice_clip&&!action(&chat,2,"state","").mandarin_asr);
    action(&chat,1,"send","之前的聊天");wait_for_slot(&chat);let durable=store.load_state(1).unwrap();
    let t=chat.open_transcription().unwrap();assert!(chat.render_voice(t,input.clone()).is_err());
    assert_eq!(chat.transcribe_voice(t,input.clone()).unwrap(),HEARD);
    assert!(chat.transcribe_voice(t,input.clone()).is_err());chat.finish_voice(t,0,false).unwrap();
    assert_eq!(store.load_state(1).unwrap(),durable);assert_eq!(action(&fresh(),1,"state","").messages.len(),2);
    backend.mode.store(1,Ordering::Release);let old=chat.open_transcription().unwrap();
    let c=chat.clone();let pcm=input.clone();let job=thread::spawn(move||c.transcribe_voice(old,pcm));
    entered.recv_timeout(TIMEOUT).unwrap();chat.revoke_voice();let next=chat.open_transcription().unwrap();
    release.send(()).unwrap();assert!(job.join().unwrap().is_err());
    chat.finish_voice(old,0,false).unwrap();assert_eq!(action(&chat,1,"state","").voice_turn,Some(next));
    backend.mode.store(2,Ordering::Release);assert!(chat.transcribe_voice(next,input.clone()).is_err());
    assert!(!action(&chat,1,"state","").busy);assert_eq!(store.load_state(1).unwrap(),durable);
    let approved="改过了：我去泡茶，你想喝绿茶还是红茶？";action(&chat,1,"send",approved);wait_for_slot(&chat);
    let last=backend.chats.lock().unwrap().last().unwrap().clone();assert!(last.contains(approved)&&last.contains("之前的聊天")&&!last.contains(HEARD)&&!last.contains(&input));
    let recovered=action(&fresh(),1,"state","");assert_eq!(recovered.messages.len(),4);assert_eq!(recovered.messages[2].text,approved);
    let disk=fs::read_to_string(dir.join("pets/pet-1/state.json")).unwrap();assert!(disk.contains(approved)&&!disk.contains(HEARD)&&!disk.contains(&input));
    assert_eq!(dir.canonicalize().unwrap().parent(),Some(tmp.as_path()));fs::remove_dir_all(dir).unwrap();
}

#[test]
fn failed_voice_history_save_releases_the_token_and_preserves_the_last_durable_turn_on_restart() {
    use base64::{engine::general_purpose::STANDARD,Engine};
    use std::fs;
    let tmp=std::env::temp_dir().canonicalize().unwrap();
    let dir=tmp.join(format!("aqua-voice-history-{}-{}",std::process::id(),now_unix_secs()));
    fs::create_dir(&dir).unwrap();
    let store=ChatStore::at_root(dir.clone());
    let make_chat=||Chat::new(Some(Arc::new(VoiceFixture::default())),store.clone(),false,Arc::new(|_,_|{}));
    let input=||STANDARD.encode(vec![2u8;3200]);
    let chat=make_chat();
    action(&chat,1,"probe","");wait_for_slot(&chat);
    action(&chat,1,"send","原有聊天");wait_for_slot(&chat);
    let baseline=store.load_state(1).unwrap();
    assert_eq!(baseline.turns.len(),1);
    let blocked=dir.join("pets/pet-1/state.json.tmp");
    fs::create_dir(&blocked).unwrap();
    let token=chat.open_voice().unwrap();chat.render_voice(token,input()).unwrap();
    let error=chat.finish_voice(token,1000,true).unwrap_err();
    let after=action(&chat,1,"state","");
    assert_eq!(after.error.as_deref(),Some(error.as_str()));
    assert!(error.contains("未能保存") && !after.busy && after.voice_turn.is_none());
    assert_eq!(after.messages.len(),2);
    assert_eq!(store.load_state(1).unwrap(),baseline);
    fs::remove_dir(&blocked).unwrap();
    chat.finish_voice(token,1000,true).unwrap(); // delayed acknowledgement cannot revive a failed commit
    drop(chat);
    let restarted=make_chat();
    assert_eq!(action(&restarted,1,"state","").messages.len(),2);
    assert_eq!(store.load_state(1).unwrap(),baseline);
    action(&restarted,1,"probe","");wait_for_slot(&restarted);
    let next=restarted.open_voice().unwrap();restarted.render_voice(next,input()).unwrap();
    restarted.finish_voice(next,500,true).unwrap();restarted.finish_voice(next,1000,true).unwrap();
    let full=restarted.open_voice().unwrap();restarted.render_voice(full,input()).unwrap();restarted.finish_voice(full,1000,true).unwrap();
    drop(restarted);
    let recovered=make_chat();
    let entries=action(&recovered,1,"state","").messages;
    assert_eq!(entries.len(),6);
    assert!(entries[3].text.contains("随后停止") && !entries[3].text.contains("文字回答"));
    assert_eq!(entries[5].text,"模型并行生成的文字回答");
    let disk=fs::read_to_string(dir.join("pets/pet-1/state.json")).unwrap();
    assert!(!disk.contains(&input()) && !disk.contains(&STANDARD.encode(vec![3u8;2000])));
    drop(recovered);
    assert_eq!(dir.canonicalize().unwrap().parent(),Some(tmp.as_path()));
    fs::remove_dir_all(dir).unwrap();
}

const SMALL_PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSr8AAAAASUVORK5CYII=";

#[test]
fn selected_image_is_one_request_only_with_plain_text_followup_or_no_false_delivery() {
    struct Photos { log: Arc<Mutex<Vec<(bool, bool, String)>>>, fail: bool }
    impl Backend for Photos {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { Ok(ProbeMeta {ctx_size:Some(8192), vision:true, ..Default::default()}) }
        fn run_image(&self, r:&ChatRequest, p:&SelectedPng, _: &AtomicBool, emit:&mut dyn FnMut(&str)) -> Result<ChatDoneMeta,Failure> {
            assert_eq!(p.encoded(), SMALL_PNG);
            self.log.lock().unwrap().push((true,r.reset_cache,serde_json::to_string(&r.messages).unwrap()));
            if self.fail {return Err(Failure::Offline("连接中断"));} emit("blue"); Ok(ChatDoneMeta::default())
        }
        fn run(&self,r:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure> {
            self.log.lock().unwrap().push((false,r.reset_cache,serde_json::to_string(&r.messages).unwrap()));
            emit("blue"); Ok(ChatDoneMeta::default())
        }
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{Err(Failure::Reply("unused"))}
    }
    let image=||SelectedPng::new(SMALL_PNG.into()).unwrap();
    for fail in [false,true] {
        let log=Arc::new(Mutex::new(vec![]));
        let chat=Chat::new(Some(Arc::new(Photos{log:log.clone(),fail})), ChatStore::in_memory(),false,Arc::new(|_,_|{}));
        assert!(chat.send_image(1,"look",image()).is_err());
        assert!(action(&chat,1,"state","").messages.is_empty());
        action(&chat,1,"probe",""); wait_for_slot(&chat);
        assert!(action(&chat,1,"state","").image_input);
        assert!(!action(&chat,2,"state","").image_input);
        assert!(chat.send_image(2,"other",image()).is_err());
        assert!(action(&chat,2,"state","").messages.is_empty());
        chat.send_image(1,"look",image()).unwrap(); wait_for_slot(&chat);
        let first=action(&chat,1,"state","");
        if fail {
            assert!(first.error.is_some() && !first.image_input && first.messages.is_empty());
            assert_eq!(chat.draft(1,None).unwrap(),"look"); continue;
        }
        assert_eq!(first.messages[0].text,"〔附图〕\nlook");
        action(&chat,1,"send","repeat the color"); wait_for_slot(&chat);
        let calls=log.lock().unwrap();
        assert_eq!(calls.len(),2); assert!(calls[0].0 && !calls[1].0 && calls[1].1);
        assert!(calls[1].2.contains("blue") && calls[1].2.contains("look"));
        assert!(!calls.iter().any(|x| x.2.contains(SMALL_PNG)));
        assert!(!serde_json::to_string(&action(&chat,1,"state","")).unwrap().contains("iVBOR"));
    }
}

struct PhaseBackend { outbound_log: Arc<Mutex<Vec<Vec<Message>>>> }
impl Backend for PhaseBackend {
    fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
        Ok(ProbeMeta { ctx_size: Some(1024), persona_tokens: Some(100), ..Default::default() })
    }
    fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        assert!(!req.scene.is_empty());
        self.outbound_log.lock().unwrap().push(req.messages.clone());
        if !req.messages.is_empty() { emit("在的"); }
        Ok(ChatDoneMeta { prompt_tokens: Some(120), cached_tokens: Some(80), ..Default::default() })
    }
    fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { Ok("摘要".into()) }
}

struct CompactBackend { resets: Arc<Mutex<Vec<bool>>> }
impl Backend for CompactBackend {
    fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
        Ok(ProbeMeta { ctx_size: Some(1024), persona_tokens: Some(100), ..Default::default() })
    }
    fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        self.resets.lock().unwrap().push(req.reset_cache);
        emit(&"答".repeat(120));
        Ok(ChatDoneMeta { prompt_tokens: Some(900), cached_tokens: Some(0), ..Default::default() })
    }
    fn compact(&self, _: &str, turns: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
        assert!(turns.iter().all(|t| !t.user.contains("<runtime_directive>") && !t.user.contains("[state]")));
        Ok("紧凑摘要".into())
    }
}

struct FailingCompactBackend;
impl Backend for FailingCompactBackend {
    fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
        Ok(ProbeMeta { ctx_size: Some(1024), persona_tokens: Some(100), ..Default::default() })
    }
    fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        assert!(req.messages.len() <= 7);
        emit("好");
        Ok(ChatDoneMeta::default())
    }
    fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { Err(Failure::Offline("离线")) }
}

fn action(chat: &Chat, id: usize, command: &str, text: &str) -> Snapshot {
    chat.action(id, command, text).unwrap()
}

fn wait_for_slot(chat: &Chat) {
    let end = Instant::now() + TIMEOUT;
    while chat.state.lock().unwrap().active.is_some() {
        assert!(Instant::now() < end, "backend slot was not released");
        thread::sleep(Duration::from_millis(1));
    }
}

#[test]
fn system_reader_only_resolves_the_exact_completed_personal_reply_and_does_not_append() {
    let chat = Chat::new(None, ChatStore::in_memory(), false, Arc::new(|_, _| {}));
    chat.draft(1,Some("不要朗读的草稿".into())).unwrap();
    {
        let mut state=chat.state.lock().unwrap();
        for (assistant,completed,truncated) in [("",false,false),("我想喝绿茶。",true,false),("没写完",false,false),("截断",true,true),("〔语音回复已播放 1 秒〕",true,false)] {
            state.sessions[0].turns.push_back(Turn {user:"私密用户文字".into(),assistant:assistant.into(),reply_chars:assistant.chars().count(),completed,truncated});
        }
    }
    let before=action(&chat,1,"state","");
    assert_eq!(before.readable_replies,vec![2]);
    assert_eq!(chat.displayed_reply(2,"我想喝绿茶。").unwrap(),"我想喝绿茶。");
    for (i,v) in [(0,"私密用户文字"),(1,"私密用户文字"),(2,"替换文字"),(4,"没写完"),(6,"截断"),(8,"〔语音回复已播放 1 秒〕")] {
        assert!(chat.displayed_reply(i,v).is_err());
    }
    assert_eq!(action(&chat,1,"state","").messages.len(),before.messages.len());
    assert_eq!(chat.draft(1,None).unwrap(),"不要朗读的草稿");
    assert!(action(&chat,2,"state","").readable_replies.is_empty());
}

#[test]
fn activity_phases_emit_thinking_speaking_idle_and_probe_is_silent() {
    let (tx, rx) = mpsc::channel();
    let log = Arc::new(Mutex::new(Vec::new()));
    let chat = Chat::new(
        Some(Arc::new(PhaseBackend {
            outbound_log: Arc::clone(&log),
        })),
        ChatStore::in_memory(),
        false,
        Arc::new(move |id, p| {
            let _ = tx.send((id, p));
        }),
    );
    action(&chat, 1, "probe", "");
    wait_for_slot(&chat);
    assert!(rx.try_recv().is_err());

    action(&chat, 1, "send", "你好");
    wait_for_slot(&chat);
    let events: Vec<_> = (0..3).map(|_| rx.recv_timeout(TIMEOUT).unwrap()).collect();
    assert_eq!(events, vec![(1, ActivityPhase::Thinking), (1, ActivityPhase::Speaking), (1, ActivityPhase::Idle)]);
    let snap = action(&chat, 1, "state", "");
    assert_eq!((snap.ctx_size, snap.prompt_tokens, snap.cached_tokens), (1024, 120, 80));

    // Second turn strips <runtime_directive> from turn 1 and injects fresh directive only before turn 2.
    action(&chat, 1, "send", "第二句");
    wait_for_slot(&chat);
    let guard = log.lock().unwrap();
    assert_eq!(guard.len(), 2);
    assert!(guard[0][0].text.contains("<runtime_directive>") && guard[0][0].text.ends_with("你好"));
    assert_eq!(guard[1][0].text, "你好");
    assert!(guard[1][2].text.contains("<runtime_directive>") && guard[1][2].text.ends_with("第二句"));
    let ui_snap = action(&chat, 1, "state", "");
    assert!(ui_snap.messages.iter().all(|m| !m.text.contains("<runtime_directive>")));
}

#[test]
fn memory_crud_sets_reset_cache_and_compaction_archives_preserving_clean_ui_turns() {
    let dir = std::env::temp_dir().join(format!("aqua-chat-unit-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let resets = Arc::new(Mutex::new(Vec::new()));
    let chat = Chat::new(
        Some(Arc::new(CompactBackend {
            resets: Arc::clone(&resets),
        })),
        ChatStore::at_root(dir.clone()),
        false,
        Arc::new(|_, _| {}),
    );
    action(&chat, 1, "probe", "");
    wait_for_slot(&chat);

    let added = chat.memory_action(1, "add", "喜欢热白饭", None).unwrap();
    assert_eq!(added.memories.len(), 1);
    let mem_id = added.memories[0].id;

    for i in 0..5 {
        action(&chat, 1, "send", &format!("问题{i}: {}", "字".repeat(80)));
        wait_for_slot(&chat);
    }
    let snap = action(&chat, 1, "state", "");
    assert!(snap.compaction_count >= 1 && snap.archived_count >= 1);
    assert_eq!(snap.summary, "紧凑摘要");
    assert!(snap.messages.iter().all(|m| !m.text.contains("<runtime_directive>") && !m.text.contains("[state]")));

    let after_del = chat.memory_action(1, "delete", "", Some(mem_id)).unwrap();
    assert!(after_del.memories.is_empty());
    action(&chat, 1, "send", "之前的问题还记得吗");
    wait_for_slot(&chat);
    assert_eq!(resets.lock().unwrap().last().copied(), Some(true));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn memory_card_disk_failures_leave_the_durable_selection_in_the_ui_and_next_request() {
    struct Capture(Sender<ChatRequest>);
    impl Backend for Capture {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { Ok(ProbeMeta { ctx_size: Some(8192), persona_tokens: Some(120), ..Default::default() }) }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
        fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            self.0.send(req.clone()).unwrap();
            emit("收到。");
            Ok(ChatDoneMeta::default())
        }
    }
    let root = std::env::temp_dir().join(format!("aqua-card-failure-{}-{}", std::process::id(), now_unix_secs()));
    let store = ChatStore::at_root(root.clone());
    let (tx, rx) = mpsc::channel();
    let make_chat = || Chat::new(Some(Arc::new(Capture(tx.clone()))), store.clone(), true, Arc::new(|_, _| {}));
    let chat = make_chat();
    let original = chat.memory_action(1, "add", "蓝色书签", None).unwrap().memories;
    let id = original[0].id;
    let blocker = root.join("pets/pet-1/memories.json.tmp");
    std::fs::create_dir(&blocker).unwrap();
    for (verb, value, card) in [("add", "未保存的卡", None), ("delete", "", Some(id)), ("clear", "", None)] {
        assert!(chat.memory_action(1, verb, value, card).is_err(), "{verb} reported success");
        assert_eq!(action(&chat, 1, "state", "").memories, original);
        assert_eq!(store.load_memories(1), original);
    }
    assert!(chat.memory_edit(1,id,"蓝色书签","未保存的修改").is_err());
    assert_eq!(action(&chat,1,"state","").memories,original);
    assert_eq!(store.load_memories(1),original);
    action(&chat, 1, "send", "在吗");
    assert_eq!(rx.recv_timeout(TIMEOUT).unwrap().memories, ["蓝色书签"]);
    wait_for_slot(&chat);
    assert_eq!(action(&make_chat(), 1, "state", "").memories, original);
    std::fs::remove_dir(blocker).unwrap();
    let before=action(&chat,1,"state","");
    let corrected=chat.memory_edit(1,id,"蓝色书签","绿色书签").unwrap();
    assert_eq!(corrected.memories[0].id,id);
    assert_eq!(corrected.memories[0].created_at,original[0].created_at);
    assert_eq!(corrected.summary,before.summary);
    assert_eq!(corrected.messages.len(),before.messages.len());
    assert!(chat.memory_edit(1,id,"蓝色书签","过时修改").is_err());
    assert!(chat.memory_edit(2,id,"绿色书签","跨实例").is_err());
    assert!(chat.memory_edit(1,id,"绿色书签"," ").is_err());
    assert!(chat.memory_edit(1,id,"绿色书签",&"字".repeat(257)).is_err());
    assert_eq!(action(&make_chat(),1,"state","").memories,corrected.memories);
    action(&chat,1,"send","看看更新后的记忆");
    let req=rx.recv_timeout(TIMEOUT).unwrap();
    assert_eq!(req.memories,["绿色书签"]);
    assert!(req.reset_cache);
    // Change the card while the former request is in flight (or already done).
    // The already captured request is immutable; only the next request changes.
    chat.memory_edit(1,id,"绿色书签","再次更新").unwrap();
    wait_for_slot(&chat);
    action(&chat,1,"send","再看一次");
    let req=rx.recv_timeout(TIMEOUT).unwrap();
    assert_eq!(req.memories,["再次更新"]);
    assert!(req.reset_cache);
    wait_for_slot(&chat);
    let added = chat.memory_action(1, "add", "另一张卡", None).unwrap().memories;
    assert_eq!(added[1].id, id + 1);
    chat.memory_action(1, "delete", "", Some(id)).unwrap();
    action(&chat, 1, "send", "再聊一句");
    let next = rx.recv_timeout(TIMEOUT).unwrap();
    assert_eq!(next.memories, ["另一张卡"]);
    assert!(next.reset_cache);
    wait_for_slot(&chat);
    assert_eq!(action(&make_chat(), 1, "state", "").memories, vec![added[1].clone()]);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn failed_compaction_keeps_turns_intact_and_trims_outbound_copy_only() {
    let chat = Chat::new(
        Some(Arc::new(FailingCompactBackend)),
        ChatStore::in_memory(),
        false,
        Arc::new(|_, _| {}),
    );
    action(&chat, 1, "probe", "");
    wait_for_slot(&chat);
    for i in 0..6 {
        action(&chat, 1, "send", &format!("第{i}轮{}", "文".repeat(180)));
        wait_for_slot(&chat);
    }
    let snap = action(&chat, 1, "state", "");
    assert_eq!((snap.messages.len(), snap.compaction_count), (12, 0));
}

#[test]
fn short_history_survives_over_one_hundred_turns_under_model_window() {
    let dir = std::env::temp_dir().join(format!("aqua-chat-long-history-{}", std::process::id()));
    let store = ChatStore::at_root(dir.clone());
    let mut session = Session::new(1, &store, false);
    for i in 0..150 {
        session.push(format!("q{i}"));
        let turn = session.turns.back_mut().unwrap();
        turn.assistant = format!("a{i}");
        turn.completed = true;
    }
    session.push("last".into());
    let window = 32768;
    let budget = session.compaction_budget(window, 100, true).unwrap();
    assert!(!budget.should_compact(session.estimated_tokens(window,100,true) + reply_reserve(window)));
    let messages = session.build_outbound_projected(window, 100, true, session.memory_total_tokens);
    assert_eq!(messages.len(), 301);
    assert_eq!(messages[0].text, "q0");
    store.save_state(1, &session.to_persisted()).unwrap();
    let restored = Session::new(1, &store, false);
    assert_eq!(restored.turns.len(), 150);
    assert_eq!(restored.turns.front().unwrap().user, "q0");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn summary_over_install_budget_preserves_original_dialogue() {
    struct OversizeSummary;
    impl Backend for OversizeSummary {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(ProbeMeta { ctx_size: Some(1024), persona_tokens: Some(100), ..Default::default() })
        }
        fn run(&self, _: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            emit("答");
            Ok(ChatDoneMeta::default())
        }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
            Ok("文".repeat(1000))
        }
    }
    let chat = Chat::new(Some(Arc::new(OversizeSummary)), ChatStore::in_memory(), false, Arc::new(|_, _| {}));
    action(&chat, 1, "probe", "");
    wait_for_slot(&chat);
    for i in 0..5 {
        action(&chat, 1, "send", &format!("第{i}轮{}", "文".repeat(120)));
        wait_for_slot(&chat);
    }
    let snapshot = action(&chat, 1, "state", "");
    assert_eq!(snapshot.messages.len(), 10);
    assert_eq!(snapshot.compaction_count, 0);
    assert_eq!(snapshot.archived_count, 0);
    assert!(snapshot.summary.is_empty());
}

#[test]
fn unavailable_archive_cannot_evict_completed_turns() {
    let dir = std::env::temp_dir().join(format!("aqua-chat-blocked-archive-{}", std::process::id()));
    let blocked = dir.join("pets/pet-1/archive.jsonl");
    std::fs::create_dir_all(&blocked).unwrap();
    let store = ChatStore::at_root(dir.clone());
    let chat = Chat::new(
        Some(Arc::new(CompactBackend { resets: Arc::new(Mutex::new(Vec::new())) })),
        store.clone(), false, Arc::new(|_, _| {}),
    );
    action(&chat, 1, "probe", "");
    wait_for_slot(&chat);
    for i in 0..5 {
        action(&chat, 1, "send", &format!("问题{i}: {}", "字".repeat(80)));
        wait_for_slot(&chat);
    }
    let snap = action(&chat, 1, "state", "");
    assert_eq!(snap.compaction_count, 0);
    assert_eq!(snap.messages.len(), 10);
    assert_eq!(store.load_state(1).unwrap().turns.len(), 5);
    std::fs::remove_dir_all(dir).unwrap();
}

#[cfg(windows)]
#[test]
fn clearing_requires_both_conversation_sources_to_be_removable() {
    use std::{fs, os::windows::fs::OpenOptionsExt};
    let tmp = std::env::temp_dir().canonicalize().unwrap();
    let root = tmp.join(format!("aqua-clear-locked-{}-{}", std::process::id(), now_unix_secs()));
    fs::create_dir(&root).unwrap();
    let store = ChatStore::at_root(root.clone());
    let log = Arc::new(Mutex::new(Vec::new()));
    let make = || Chat::new(Some(Arc::new(PhaseBackend { outbound_log: log.clone() })), store.clone(), true, Arc::new(|_,_|{}));
    let turn = |u: &str| StoredTurn { user: u.into(), assistant: "好".into(), reply_chars: 1, truncated: false, completed: true };
    store.save_state(1, &PersistedState { version: 1, epoch: 3, summary: "摘要旧标记".into(), compaction_count: 3, turns: vec![turn("热历史旧标记")], ..Default::default() }).unwrap();
    store.append_archive(1, 2, &[turn("灯塔原文旧标记")]).unwrap();
    store.save_state(2, &PersistedState { version: 1, turns: vec![turn("另一只宠物")], ..Default::default() }).unwrap();
    let chat = make();
    chat.draft(1, Some("尚未发送".into())).unwrap();
    chat.memory_action(1, "add", "故意保留的卡", None).unwrap();
    let life = chat.life_action(1, "menu", "read", 0).unwrap();
    let preserved = store.load_state(1).unwrap();
    let pet = root.join("pets/pet-1");
    for name in ["archive.jsonl", "state.json"] {
        // Existing readable Windows handle that does not grant FILE_SHARE_DELETE.
        let held = fs::OpenOptions::new().read(true).share_mode(1).open(pet.join(name)).unwrap();
        let clear = chat.action(1, "clear", "");
        let hot = action(&chat, 1, "state", "");
        let resurrected = store.recall(1, "灯塔", 1, 1800);
        assert!(clear.is_err(), "{name}: UI reported success, remaining recall: {resurrected:?}");
        assert_eq!(hot.messages.len(), 2);
        assert_eq!(hot.epoch, 3);
        assert_eq!(chat.draft(1, None).unwrap(), "尚未发送");
        assert_eq!(store.load_state(1), Some(preserved.clone()));
        assert!(resurrected.unwrap().contains("灯塔原文旧标记"));
        drop(held);
    }
    let cleared = action(&chat, 1, "clear", "");
    assert!(cleared.messages.is_empty() && cleared.summary.is_empty());
    assert_eq!(cleared.archived_count, 0);
    assert_eq!(cleared.compaction_count, 0);
    assert_eq!(chat.draft(1, None).unwrap(), "");
    assert!(!pet.join("state.json").exists() && !pet.join("archive.jsonl").exists());
    drop(chat);
    let next = make();
    assert_eq!(action(&next, 1, "state", "").memories[0].text, "故意保留的卡");
    assert_eq!(next.life_snapshot(1), life);
    assert_eq!(action(&next, 2, "state", "").messages[0].text, "另一只宠物");
    action(&next, 1, "send", "还记得灯塔吗？"); wait_for_slot(&next);
    let requests = log.lock().unwrap();
    let outgoing = serde_json::to_string(requests.last().unwrap()).unwrap();
    assert!(!outgoing.contains("旧标记"));
    assert!(outgoing.contains("还记得灯塔吗"));
    assert_eq!(root.canonicalize().unwrap().parent(), Some(tmp.as_path()));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn clearing_a_running_chat_discards_old_callbacks_but_admits_the_next_turn() {
    use std::{fs, sync::mpsc};
    struct Delayed {
        entered: mpsc::Sender<()>,
        release: Mutex<mpsc::Receiver<()>>,
        saw_cancel: AtomicBool,
    }
    impl Backend for Delayed {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(ProbeMeta { ctx_size: Some(8192), ..Default::default() })
        }
        fn run(&self, req: &ChatRequest, cancel: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            if req.messages.last().is_some_and(|m| m.text.contains("等旧请求")) {
                self.entered.send(()).unwrap();
                self.release.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
                self.saw_cancel.store(cancel.load(Ordering::Acquire), Ordering::Release);
                emit("迟到的旧答复"); // Simulate an upstream already in flight when cancelled.
            } else {
                emit("已收到");
            }
            Ok(Default::default())
        }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
    }
    let (started, entered) = mpsc::channel();
    let (release, wait) = mpsc::channel();
    let backend = Arc::new(Delayed { entered: started, release: Mutex::new(wait), saw_cancel: AtomicBool::new(false) });
    let tmp = std::env::temp_dir().canonicalize().unwrap();
    let root = tmp.join(format!("aqua-clear-inflight-{}-{}", std::process::id(), now_unix_secs()));
    fs::create_dir(&root).unwrap();
    let store = ChatStore::at_root(root.clone());
    let make = || Chat::new(Some(backend.clone()), store.clone(), false, Arc::new(|_,_|{}));
    let chat = make();
    action(&chat, 1, "send", "已存旧消息"); wait_for_slot(&chat);
    action(&chat, 1, "send", "等旧请求"); entered.recv_timeout(TIMEOUT).unwrap();
    chat.draft(1, Some("保留草稿".into())).unwrap();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let _held = fs::OpenOptions::new().read(true).share_mode(1).open(root.join("pets/pet-1/state.json")).unwrap();
        assert!(chat.action(1, "clear", "").is_err());
        assert!(action(&chat, 1, "state", "").busy);
        assert_eq!(chat.draft(1, None).unwrap(), "保留草稿");
    }
    let clear = action(&chat, 1, "clear", "");
    assert!(!clear.busy && clear.messages.is_empty());
    release.send(()).unwrap(); wait_for_slot(&chat);
    assert!(backend.saw_cancel.load(Ordering::Acquire));
    assert!(action(&chat, 1, "state", "").messages.is_empty());
    assert!(store.load_state(1).is_none());
    assert!(action(&make(), 1, "state", "").messages.is_empty());
    action(&chat, 1, "send", "新的开始"); wait_for_slot(&chat);
    let messages = action(&make(), 1, "state", "").messages;
    assert_eq!(messages.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["新的开始", "已收到"]);
    assert_eq!(root.canonicalize().unwrap().parent(), Some(tmp.as_path()));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn snapshots_preserve_base_wire_contract_and_clear_authoritatively() {
    let chat = Chat::new(None, ChatStore::in_memory(), false, Arc::new(|_, _| {}));
    let val = serde_json::to_value(action(&chat, 1, "send", "试写")).unwrap();
    assert_eq!((val["revision"].clone(), val["connection"].clone(), val["busy"].clone()), (serde_json::json!(1), serde_json::json!("local"), serde_json::json!(false)));
    assert_eq!(val["messages"], serde_json::json!([{ "role": "user", "text": "试写" }]));
    assert_eq!((val["error"].clone(), val["epoch"].clone()), (serde_json::Value::Null, serde_json::json!(0)));
    assert!(action(&chat, 1, "clear", "").messages.is_empty());
}

#[test]
fn reading_support_follows_each_form_without_rewriting_existing_activity() {
    let chat = Chat::new(None, ChatStore::in_memory(), false, Arc::new(|_, _| {}));
    let reading = chat.life_action(1, "menu", "read", 0).unwrap();
    assert!(chat.life_action(2, "menu", "read", 0).is_err());
    chat.set_form(1, "mature");
    for source in ["menu", "invite"] {
        assert!(chat
            .life_action(1, source, "read", reading.revision)
            .is_err());
        assert_eq!(chat.life_snapshot(1), reading);
    }
    chat.set_form(2, "q");
    assert!(chat.life_action(2, "menu", "read", 0).is_ok());
    chat.set_form(1, "q");
    assert_eq!(chat.life_snapshot(1), reading);
    let equipped = Chat::new(None, ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    equipped.set_form(1, "mature");
    for id in [1, 2] {
        assert_eq!(
            equipped.life_action(id, "menu", "read", 0).unwrap().posture,
            "read"
        );
    }
}

#[test]
fn life_is_shared_across_forms_but_not_across_pets_or_chat_history() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tmp")
        .join(format!("aqua-life-test-{}-{}", std::process::id(), now_unix_secs()));
    let store = ChatStore::at_root(dir.clone());
    let log = Arc::new(Mutex::new(Vec::new()));
    let backend = PhaseBackend {
        outbound_log: Arc::clone(&log),
    };
    let chat = Chat::new(
        Some(Arc::new(backend)),
        store.clone(),
        false,
        Arc::new(|_, _| {}),
    );
    let reading = chat.life_action(1, "menu", "read", 0).unwrap();
    chat.set_form(1, "mature");
    action(&chat, 1, "send", "在做什么？");
    wait_for_slot(&chat);
    assert_eq!(chat.life_snapshot(1), reading);
    assert_eq!(chat.life_snapshot(2).posture, "idle");
    assert!(log.lock().unwrap()[0][0].text.contains("在沙发边捧书阅读"));
    let stored = store.load_state(1).unwrap();
    assert_eq!(stored.turns[0].user, "在做什么？");
    assert_eq!(stored.turns.len(), 1);
    chat.set_form(1, "q");
    assert_eq!(action(&chat, 1, "state", "").world_state.life, reading);
    let nap = chat.life_action(1, "menu", "nap", 0).unwrap();
    chat.set_form(1, "mature");
    assert_eq!(chat.life_snapshot(1), nap);
    let restarted = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
    assert_eq!(restarted.life_snapshot(1), nap);
    assert_eq!(restarted.life_snapshot(2).posture, "idle");
    assert_eq!(action(&restarted, 1, "state", "").messages.len(), 2);
    action(&restarted, 1, "clear", "");
    assert!(store.load_state(1).is_none());
    assert_eq!(store.load_life(1).unwrap().life.snapshot(), nap);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn chat_expires_a_stroll_when_rendering_has_stopped() {
    let chat = Chat::new(None, ChatStore::in_memory(), false, Arc::new(|_, _| {}));
    let moving = {
        let mut state = chat.state.lock().unwrap();
        let session = &mut state.sessions[0];
        let mut clock = session.world.clock(false);
        clock.now -= 30;
        session.world.life = Life::new(clock.now);
        session
            .sync_life(&chat.store, 1, clock, Some(("menu", "stroll", 0)))
            .unwrap();
        session.world.life_snapshot()
    };
    assert!(!chat.stride_allowed(1, moving.revision));
    let stopped = action(&chat, 1, "state", "").world_state.life;
    assert_eq!(stopped.posture, "idle");
    assert_eq!(stopped.outcome, "cancelled");
    assert!(chat
        .life_action(1, "complete", "stroll", moving.revision)
        .is_err());
    assert_eq!(chat.life_snapshot(1), stopped);
}

#[test]
fn stroll_revision_isolated_per_pet_and_invalidated_on_restart() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../tmp")
        .join(format!(
            "aqua-stroll-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
    let store = ChatStore::at_root(dir.clone());
    let chat = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
    let moving = chat.life_action(1, "menu", "stroll", 0).unwrap();
    assert!(chat.stride_allowed(1, moving.revision));
    assert!(!chat.stride_allowed(2, moving.revision));
    assert!(!chat.stride_allowed(0, moving.revision));
    assert_eq!(chat.life_snapshot(1), moving);
    assert_eq!(action(&chat, 1, "state", "").world_state.life, moving);
    assert_eq!(store.load_life(1).unwrap().life.snapshot(), moving);
    let stopped = chat.life_snapshot_with_stroll(1, false);
    assert_eq!(stopped.posture, "idle");
    assert!(!chat.stride_allowed(1, moving.revision));
    assert_eq!(store.load_life(1).unwrap().life.snapshot(), stopped);

    chat.set_form(1, "mature");
    let second = chat.life_action(1, "menu", "stroll", 0).unwrap();
    assert!(chat.stride_allowed(1, second.revision));
    drop(chat);
    let restarted = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
    assert!(!restarted.stride_allowed(1, second.revision));
    let restored = restarted.life_snapshot_with_stroll(1, true);
    assert_eq!(restored.posture, "idle");
    assert_eq!(restored.pending, None);
    assert!(restored.revision > second.revision);
    assert!(restarted
        .life_action(1, "complete", "stroll", second.revision)
        .is_err());
    assert_eq!(store.load_life(1).unwrap().life.snapshot(), restored);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn failed_life_write_preserves_last_position_and_revision() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tmp")
        .join(format!("aqua-life-write-test-{}-{}", std::process::id(), now_unix_secs()));
    let store = ChatStore::at_root(dir.clone());
    let chat = Chat::new(None, store.clone(), false, Arc::new(|_, _| {}));
    let reading = chat.life_action(1, "menu", "read", 0).unwrap();
    let blocked = dir.join("pets/pet-1/life.json.tmp");
    std::fs::create_dir(&blocked).unwrap();
    assert!(chat.life_action(1, "menu", "nap", 0).is_err());
    let snapshot = chat.life_snapshot(1);
    assert!(snapshot.save_error);
    assert_eq!(snapshot.revision, reading.revision);
    assert_eq!(snapshot.posture, "read");
    assert_eq!(store.load_life(1).unwrap().life.snapshot(), reading);
    std::fs::remove_dir(&blocked).unwrap();
    assert_eq!(chat.life_snapshot(1), reading);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn memory_edit_full_cards_and_inflight_request_keep_identity_and_next_prompt(){
    struct Gate { requests:Sender<ChatRequest>, proceed:Mutex<mpsc::Receiver<()>> }
    impl Backend for Gate {
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(8192),persona_tokens:Some(120),..Default::default()})}
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{unreachable!()}
        fn run(&self,req:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            self.requests.send(req.clone()).unwrap();
            self.proceed.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
            emit("确认。");Ok(ChatDoneMeta::default())
        }
    }
    let (tx,rx)=mpsc::channel();let (go,proceed)=mpsc::channel();
    let chat=Chat::new(Some(Arc::new(Gate{requests:tx,proceed:Mutex::new(proceed)})),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    for i in 0..MAX_MEMORIES{chat.memory_action(1,"add",&format!("卡{i}"),None).unwrap();}
    let full=action(&chat,1,"state","");let id=full.memories[0].id;
    assert!(chat.memory_action(1,"add","溢出",None).is_err());
    chat.memory_action(2,"add","另一实例",None).unwrap();
    assert!(chat.memory_edit(2,id,"卡0","跨实例误改").is_err());
    action(&chat,1,"send","第一轮");
    let first=rx.recv_timeout(TIMEOUT).unwrap();
    assert_eq!(first.memories[0],"卡0");
    let amended=chat.memory_edit(1,id,"卡0","改后的卡").unwrap();
    assert_eq!(amended.memories.len(),MAX_MEMORIES);
    assert_eq!(amended.memories[0].id,id);
    assert_eq!(amended.memories[0].created_at,full.memories[0].created_at);
    assert_eq!(action(&chat,2,"state","").memories[0].text,"另一实例");
    assert_eq!(first.memories[0],"卡0");
    go.send(()).unwrap();wait_for_slot(&chat);
    action(&chat,1,"send","第二轮");
    let next=rx.recv_timeout(TIMEOUT).unwrap();
    assert_eq!(next.memories.len(),MAX_MEMORIES);
    assert_eq!(next.memories[0],"改后的卡");
    assert!(next.reset_cache);
    go.send(()).unwrap();wait_for_slot(&chat);
}

#[test]
fn memory_projection_full_cards_fit_small_text_model_and_keep_query_and_identity(){
    struct Capture(Sender<ChatRequest>);
    impl Backend for Capture {
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(4096),persona_tokens:Some(120),..Default::default()})}
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{Err(Failure::Reply("unused"))}
        fn run(&self,r:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{self.0.send(r.clone()).unwrap();emit("好。");Ok(Default::default())}
    }
    let(tx,rx)=mpsc::channel();
    let chat=Chat::new(Some(Arc::new(Capture(tx))),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    for i in 0..30 {let topic=if i==27{"蓝鲸"}else if i==29{"赤狐"}else{"石头"};
        let card=format!("{topic}{i:02}{}","中".repeat(250));
        chat.memory_action(1,"add",&card,None).unwrap();}
    let all=action(&chat,1,"state","").memories;
    action(&chat,1,"send","蓝鲸是什么？");let a=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert!(a.memories.contains(&all[27].text));assert!(!a.memories.contains(&all[29].text));
    assert!(a.messages.last().unwrap().text.ends_with("蓝鲸是什么？"));
    assert!(a.memories.iter().map(|m|estimate_tokens(m)+4).sum::<usize>()<=4096/4);
    assert!(action(&chat,1,"state","").occupancy_pct<100);
    action(&chat,1,"send","赤狐是什么？");let b=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert!(b.memories.contains(&all[29].text));assert!(!b.memories.contains(&all[27].text));assert!(b.reset_cache);
    action(&chat,1,"send","蓝鲸是什么？");let c=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert_eq!(a.memories,c.memories);assert!(c.reset_cache);
    let changed=chat.memory_edit(1,all[27].id,&all[27].text,"蓝鲸更新").unwrap();
    assert_eq!(changed.memories.len(),30);assert_eq!(changed.memories[27].id,all[27].id);
    action(&chat,1,"send","蓝鲸是什么？");let d=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert!(d.memories.contains(&"蓝鲸更新".to_owned()));assert!(d.reset_cache);
    assert!(!d.memories.contains(&all[27].text));
    action(&chat,1,"send",&"长".repeat(3000));wait_for_slot(&chat);
    assert!(rx.try_recv().is_err());assert!(action(&chat,1,"state","").error.is_some());
}

#[test]
fn memory_projection_overflow_no_match_and_true_image_path_preserve_card_order(){
    struct Capture {tx:Sender<(bool,ChatRequest)>,failed:AtomicBool}
    impl Backend for Capture {
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(4096),persona_tokens:Some(120),vision:true,..Default::default()})}
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{Err(Failure::Reply("unused"))}
        fn run(&self,r:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            self.tx.send((false,r.clone())).unwrap();
            if r.messages.last().is_some_and(|m|m.text.ends_with("蓝鲸故障？"))&&!self.failed.swap(true,Ordering::AcqRel){return Err(Failure::Reply("synthetic transport failure"));}
            emit("确认。");Ok(Default::default())
        }
        fn run_image(&self,r:&ChatRequest,_:&SelectedPng,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            self.tx.send((true,r.clone())).unwrap();emit("图片回复。");Ok(Default::default())
        }
    }
    let(tx,rx)=mpsc::channel();let chat=Chat::new(Some(Arc::new(Capture{tx,failed:AtomicBool::new(false)})),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    // Small card collections retain prior complete order, even without matches.
    let small=["短卡A", "短卡B！","正常偏好"];
    for s in small{chat.memory_action(1,"add",s,None).unwrap();}
    action(&chat,1,"send","早上好！");let (_,small_req)=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert_eq!(small_req.memories,small);
    for i in 0..27{
        let prefix=if i==23||i==25{"蓝鲸"}else if i==26{"赤狐"}else{"石块"};
        let card=format!("{prefix}{i:02}{}",if i==23{"甲".repeat(180)}else{"中".repeat(248)});
        chat.memory_action(1,"add",&card,None).unwrap();
    }
    let cards=action(&chat,1,"state","").memories;
    action(&chat,1,"send","你好？！");let (_,greeting)=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert!(greeting.memories.is_empty());assert!(greeting.reset_cache);
    assert!(greeting.messages.last().unwrap().text.ends_with("你好？！"));
    action(&chat,1,"send","蓝鲸？");let (_,before)=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert_eq!(before.memories,[cards[26].text.clone(),cards[28].text.clone()]);
    chat.send_image(1,"赤狐？",SelectedPng::new(SMALL_PNG.into()).unwrap()).unwrap();
    let (image,photo)=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert!(image);assert_eq!(photo.memories,[cards[29].text.clone()]);assert!(photo.reset_cache);
    assert!(photo.messages.last().unwrap().text.ends_with("赤狐？"));
    action(&chat,1,"send","蓝鲸故障？");let (_,failure)=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert!(action(&chat,1,"state","").error.is_some());
    action(&chat,1,"send","蓝鲸故障？");let (_,retry)=rx.recv_timeout(TIMEOUT).unwrap();wait_for_slot(&chat);
    assert_eq!(failure.memories,retry.memories);assert!(retry.reset_cache);
    assert_eq!(action(&chat,1,"state","").memories,cards);
}

#[test]
fn voice_context_projection_real_request_keeps_small_cards_and_recent_turns_without_query(){
    use base64::{engine::general_purpose::STANDARD,Engine};
    struct Capture(Sender<serde_json::Value>);
    impl Backend for Capture{
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(4096),persona_tokens:Some(120),voice_clip:true,mandarin_asr:true,..Default::default()})}
        fn run(&self,_:&ChatRequest,_:&AtomicBool,_:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{unreachable!()}
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{unreachable!()}
        fn voice(&self,r:&serde_json::Value,_:&AtomicBool)->Result<VoiceWire,Failure>{
            self.0.send(r.clone()).unwrap();Err(Failure::Reply("capture only"))
        }
        fn transcribe_zh(&self,r:&serde_json::Value,_:&AtomicBool)->Result<String,Failure>{self.0.send(r.clone()).unwrap();Ok("短句".into())}
    }
    let(tx,rx)=mpsc::channel();let chat=Chat::new(Some(Arc::new(Capture(tx))),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    action(&chat,1,"probe","");wait_for_slot(&chat);
    chat.memory_action(1,"add","称呼为伙伴",None).unwrap();
    chat.memory_action(1,"add","喜欢蓝鲸",None).unwrap();
    let capture=|samples:usize|{let id=chat.open_voice().unwrap();
        assert!(chat.render_voice(id,STANDARD.encode(vec![0u8;samples*2])).is_err());
        rx.recv_timeout(TIMEOUT).unwrap()};
    let small=capture(1600);
    assert_eq!(small["reference"]["memories"],serde_json::json!(["称呼为伙伴","喜欢蓝鲸"]));
    // Full count with short cards is still small enough; no arbitrary limit by count.
    for i in 2..30{chat.memory_action(1,"add",&format!("卡{i}"),None).unwrap();}
    assert_eq!(capture(1600)["reference"]["memories"].as_array().unwrap().len(),30);
    // Fill the existing cards with legal long content. No trustworthy text query
    // exists for raw speech, so the oversized collection is omitted in full.
    let cards=action(&chat,1,"state","").memories;
    for m in &cards{chat.memory_edit(1,m.id,&m.text,&format!("卡{:02}{}",m.id,"字".repeat(250))).unwrap();}
    let full=action(&chat,1,"state","").memories;
    assert!(capture(1600)["reference"]["memories"].as_array().unwrap().is_empty());
    {
        let mut state=chat.state.lock().unwrap();let room=&mut state.sessions[0];
        room.summary="摘要".repeat(2200);
        for i in 0..12{room.push(format!("旧轮{i}{}", "中".repeat(140)));let t=room.turns.back_mut().unwrap();t.assistant="答".repeat(140);t.completed=true;}
    }
    let before=action(&chat,1,"state","");let short=capture(1600);let long=capture(192000);
    for req in [&short,&long]{
        assert_eq!(req["reference"]["summary"],"");
        assert!(req["reference"]["memories"].as_array().unwrap().is_empty());
        assert!(req["history"].as_array().unwrap().iter().any(|m|m["text"].as_str().is_some_and(|t|t.starts_with("旧轮11"))));
        assert_eq!(req["history"].as_array().unwrap().len()%2,0);
    }
    assert!(long["history"].as_array().unwrap().len()<short["history"].as_array().unwrap().len());
    let after=action(&chat,1,"state","");assert_eq!(after.memories,full);
    assert_eq!(after.messages,before.messages);assert_eq!(after.summary,before.summary);
    let asr=chat.open_transcription().unwrap();assert_eq!(chat.transcribe_voice(asr,STANDARD.encode(vec![0u8;3200])).unwrap(),"短句");
    let r=rx.recv_timeout(TIMEOUT).unwrap();assert_eq!(r.as_object().unwrap().len(),3);assert!(r.get("reference").is_none());assert!(r.get("history").is_none());
    chat.revoke_voice();
    chat.state.lock().unwrap().ctx_size=256;
    let id=chat.open_voice().unwrap();
    assert!(chat.render_voice(id,STANDARD.encode(vec![0u8;3200])).is_err());
    assert!(rx.try_recv().is_err());
    assert!(chat.state.lock().unwrap().active.is_none());
}
