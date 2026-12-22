//! One explicitly sent voice clip shares the personal conversation's device slot and history.
//! Audio bytes live only inside this request. Only receiver receipts can write a reply.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;

#[derive(serde::Deserialize)]
pub struct VoiceWire { pub rate: usize, pub samples: usize, pub pcm: String, pub said: String, pub reply_text: String, pub output_tokens: Option<usize> }
#[derive(serde::Serialize)]
pub struct VoiceClip { pub rate: usize, pub samples: usize, pub pcm: String, pub reply_text: String, pub output_tokens: Option<usize> }
pub(super) struct Receipt { recognition: bool, running: bool, samples: usize, rate: usize, said: String, reply_text: String }

impl State {
    pub(super) fn expire_voice(&mut self) {
        if self.active.as_ref().is_some_and(|a|a.voice_id.is_some() && Instant::now()>=a.expires_at){self.cancel_voice_run();}
    }
    pub(super) fn cancel_voice_run(&mut self) {
        if self.active.as_ref().is_some_and(|a| a.voice_id.is_some()) {
            let before=self.connection();
            self.active.take().unwrap().cancel.store(true,Ordering::Release);
            self.voice_receipt=None; self.changed(1,before);
        }
    }
}

impl Chat {
    pub fn open_voice(&self) -> Result<u64,String> {self.open_clip(false)}
    pub fn open_transcription(&self) -> Result<u64,String> {self.open_clip(true)}

    fn open_clip(&self,recognition:bool) -> Result<u64,String> {
        let mut s=self.state.lock().map_err(|_|"无法开始语音。")?;
        s.expire_voice();
        if recognition && (s.connection()!=Connection::Ready || !s.mandarin_asr){return Err("当前连接不支持中文转写。".into());}
        if !recognition && (s.connection()!=Connection::Ready || !s.voice_cap){return Err("当前连接不支持模型原声回复。".into());}
        if s.active.is_some() {return Err("请先结束当前回复。".into());}
        let before=s.connection(); s.cancel_invitation(); s.cancel_autonomy_run(None);
        s.voice_serial=s.voice_serial.checked_add(1).ok_or("无法开始语音。")?;
        let token=s.voice_serial;
        s.active=Some(Active{owner:1,kind:Kind::Send,image:false,voice_id:Some(token),
            cancel:Arc::new(AtomicBool::new(false)),phase:ActivityPhase::Thinking,
            life_revision:s.sessions[0].world.life.revision(),expires_at:Instant::now()+std::time::Duration::from_secs(120)});
        s.voice_receipt=Some(Receipt{recognition,running:false,samples:0,rate:0,said:String::new(),reply_text:String::new()});
        s.sessions[0].error=None;s.changed(1,before);
        Ok(token)
    }

    fn validate_clip(pcm:&str)->Result<(),String>{
        const MAX_INPUT:usize=16_000 * 2 * 12;
        if pcm.is_empty() || pcm.len()>4*MAX_INPUT.div_ceil(3) {return Err("请选择 12 秒以内的语音。".into());}
        let decoded=STANDARD.decode(pcm).map_err(|_|"无效的单声道音频。")?;
        if decoded.len()<3200 || decoded.len()%2!=0 || decoded.len()>MAX_INPUT{return Err("语音长度须在 0.1 至 12 秒之间。".into());}
        Ok(())
    }

    // Return a suggestion only. No dialogue, transcript or audio is stored by this operation.
    pub fn transcribe_voice(&self,token:u64,pcm:String)->Result<String,String>{
        Self::validate_clip(&pcm)?;
        let cancel={
            let mut s=self.state.lock().map_err(|_|"无法读取语音状态。")?;
            s.expire_voice();
            let a=s.live().filter(|a|a.voice_id==Some(token)).ok_or("该转写已结束。")?;
            let c=Arc::clone(&a.cancel);
            let r=s.voice_receipt.as_mut().filter(|r|r.recognition && !r.running).ok_or("该转写不可用。")?;
            r.running=true;c
        };
        let result=self.backend.as_ref().ok_or("当前没有转写设备。")?.transcribe_zh(&json!({"version":2,"op":"transcribe_zh","pcm":pcm}),&cancel);
        let mut s=self.state.lock().map_err(|_|"无法读取转写状态。")?;s.expire_voice();
        if cancel.load(Ordering::Acquire)||!s.live().is_some_and(|a|a.voice_id==Some(token)){return Err("该转写已取消。".into());}
        match result {
            Ok(t) if !t.trim().is_empty() && t.chars().count()<=2400=>Ok(t.trim().to_owned()),
            _=>{s.cancel_voice_run();Err("未能转写，没有发送消息。".into())}
        }
    }

    pub fn render_voice(&self, token:u64, pcm:String) -> Result<VoiceClip,String> {
        Self::validate_clip(&pcm)?;
        let (cancel,request)={
            let mut s=self.state.lock().map_err(|_|"无法读取语音状态。")?;
            let a=s.live().filter(|a|a.voice_id==Some(token) && Instant::now()<a.expires_at).ok_or("该语音已结束。")?;
            let cancel=Arc::clone(&a.cancel); let r=s.voice_receipt.as_mut().filter(|r|!r.recognition).ok_or("该请求不是原声回复。")?;
            if r.running{return Err("该语音已发送。".into());}r.running=true;
            let room=&s.sessions[0];
            let context=room.world.compile_turn_directive(None,&[]);
            let reference=json!({"summary":room.summary,"memories":room.memories.iter().map(|m|m.text.as_str()).collect::<Vec<_>>()});
            let history=room.build_outbound(s.ctx_size,s.persona_tokens.saturating_add(384),false);
            (cancel,json!({"version":2,"op":"voice","pcm":pcm,"history":history,"reference":reference,"context":context,
                "instruction":include_str!("../../../tools/jetson-chat/persona.txt").trim()}))
        };
        let reply=self.backend.as_ref().ok_or("当前没有语音设备。")?.voice(&request,&cancel);
        let mut s=self.state.lock().map_err(|_|"语音状态不可用。")?;
        if cancel.load(Ordering::Acquire) || !s.live().is_some_and(|a|a.voice_id==Some(token)){return Err("该语音已结束。".into());}
        let wire=match reply {Ok(w)=>w,Err(_)=>{s.cancel_voice_run();return Err("未收到有效的原声回复，未写入聊天。".into());}};
        if wire.rate!=24_000 || wire.samples==0 || wire.samples>24_000*22 || wire.pcm.len() != 4*(wire.samples*2).div_ceil(3)
            || !STANDARD.decode(&wire.pcm).is_ok_and(|b|b.len()==wire.samples*2) || wire.said.chars().count()>2400 || wire.reply_text.chars().count()>2400 {
            s.cancel_voice_run();return Err("设备返回了无效的音频。".into());
        }
        let r=s.voice_receipt.as_mut().ok_or("该语音已结束。")?;
        r.samples=wire.samples;r.rate=wire.rate;r.said=wire.said.trim().to_owned();r.reply_text=wire.reply_text.trim().to_owned();
        Ok(VoiceClip{rate:wire.rate,samples:wire.samples,pcm:wire.pcm,reply_text:r.reply_text.clone(),output_tokens:wire.output_tokens})
    }

    pub fn finish_voice(&self, token:u64, presented:usize, text_shown:bool) -> Result<(),String> {
        let mut s=self.state.lock().map_err(|_|"无法结束语音。")?;
        s.expire_voice();
        if !s.live().is_some_and(|a|a.voice_id==Some(token)){return Ok(());}
        let Some(r)=s.voice_receipt.take() else{return Ok(());};
        if presented>r.samples{s.cancel_voice_run();return Err("无效的播放回执。".into());}
        if presented>0 && r.rate>0 {
            let seconds=presented as f64/r.rate as f64;
            // The bubble confirms a written answer separately from the audio device's sample receipt.
            let text=if presented==r.samples && text_shown && !r.reply_text.is_empty(){r.reply_text}
                else if presented==r.samples && !r.said.is_empty(){r.said}
                else if presented==r.samples {format!("〔语音回复已播放 {seconds:.1} 秒〕")}
                else {format!("〔语音回复已播放前 {seconds:.1} 秒，随后停止〕")};
            let turn=Turn{user:"〔语音片段〕".into(),reply_chars:text.chars().count(),assistant:text,
                truncated:false,completed:true};
            let mut candidate=s.sessions[0].to_persisted();
            candidate.turns.push(turn.to_stored());
            // This is an acknowledgement of playback, not permission to publish a history
            // entry that would disappear on restart. A failed write consumes this token too.
            if self.store.save_state(1,&candidate).is_err() {
                let message="语音已播放，但这次记录未能保存。";
                s.sessions[0].error=Some(message.into());
                s.cancel_voice_run();
                return Err(message.into());
            }
            s.sessions[0].turns.push_back(turn);
            s.sessions[0].reset_cache=true;
        }
        s.cancel_voice_run();Ok(())
    }

    pub fn revoke_voice(&self) {if let Ok(mut s)=self.state.lock(){s.cancel_voice_run();}}
}
