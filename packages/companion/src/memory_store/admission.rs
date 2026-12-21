use super::*;

pub(super) fn should_promote(rec: &MemoryRecord, latest_kind: EvidenceKind, latest_confidence: f32) -> bool {
    if latest_kind.is_model_derived() { return false; }
    (latest_kind == EvidenceKind::OwnerStatement && latest_confidence >= EXPLICIT_PROMOTE_CONFIDENCE)
        || rec.non_model_source_ids.len() >= PROMOTE_MIN_DISTINCT_SOURCES
}

pub(super) fn normalized_claim_hash(scope: MemoryScope, char_id: &str, subject: &str, claim: &str) -> String {
    let norm = format!(
        "{}|{}|{}|{}",
        scope.as_str(),
        char_id.trim().to_lowercase(),
        subject.trim().to_lowercase(),
        claim.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
    );
    format!("{:016x}", fnv1a_64(norm.as_bytes()))
}

pub(super) fn is_noise_chatter(claim: &str) -> bool {
    let norm = claim.trim().trim_matches(|c: char| "。！!？?,.，、~～ ".contains(c)).to_lowercase();
    matches!(
        norm.as_str(),
        "" | "嗯" | "哦" | "啊" | "好" | "好的" | "收到" | "谢谢" | "哈哈" | "哈哈哈" | "在吗" | "ok" | "okay" | "hi" | "hello" | "lol"
    ) || norm.chars().count() < 2
}

pub(super) fn contains_credential(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("sk-") || lower.contains("bearer ") || lower.contains("api_key=")
        || lower.contains("apikey=") || lower.contains("password=") || lower.contains("secret_key=")
}
