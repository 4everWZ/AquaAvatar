use super::*;

impl Host {
    pub(super) fn parse(args: impl IntoIterator<Item = String>) -> Result<Self> {
        let mut count = 1;
        let mut pack_id = None;
        let mut verify = false;
        let mut verify_jetson = false;
        let mut verify_voice = false;
        let mut verify_life = false;
        let mut verify_room = false;
        let mut verify_stride = false;
        let mut args = args.into_iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--character" if pack_id.is_none() => {
                    pack_id = Some(args.next().ok_or("missing character id")?);
                }
                "--pets" => {
                    count = match args.next().as_deref() {
                        Some("1") => 1,
                        Some("2") => 2,
                        Some("4") => 4,
                        _ => return Err("expected --pets 1, 2 or 4".into()),
                    }
                }
                "--verify" => verify = true,
                "--verify-life" => verify_life = true,
                "--verify-room" => verify_room = true,
                "--verify-stride" => verify_stride = true,
                "--verify-jetson" => verify_jetson = true,
                "--verify-voice" => verify_voice = true,
                _ => return Err("unknown parameter".into()),
            }
        }
        if [
            verify,
            verify_jetson,
            verify_voice,
            verify_life,
            verify_room,
            verify_stride,
        ]
        .into_iter()
        .filter(|v| *v)
        .count()
            > 1
        {
            return Err("choose one verification mode".into());
        }
        if verify_voice && (pack_id.is_some() || count != 1) {
            return Err("voice probe requires one pet using the built-in configuration".into());
        }
        let character = if let Some(id) = pack_id {
            if count != 1 || verify_jetson || verify_room || verify_stride {
                return Err(
                    "external characters support one pet, --verify or --verify-life".into(),
                );
            }
            let exe = std::env::current_exe().map_err(message)?;
            let root = exe
                .parent()
                .ok_or("missing install location")?
                .join("characters");
            Some(character_pack::load(&root, &id)?)
        } else {
            None
        };
        Ok(Self {
            character,
            interaction: Default::default(),
            count,
            verify: verify
                || verify_jetson
                || verify_life
                || verify_room
                || verify_stride
                || verify_voice,
            verify_jetson,
            verify_voice,
            verify_life,
            verify_room,
            verify_stride,
            strides: Default::default(),
            masks: Default::default(),
            room_epoch: Default::default(),
            ready: Default::default(),
            locked: AtomicU8::new(0),
            autonomy_mode: AtomicU8::new(0),
            last_active_pet: AtomicU8::new(1),
            bubble_mode: Mutex::new(std::array::from_fn(|_| (false, "chat".to_owned()))),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_forged_window_labels_and_nonstandard_counts() {
        assert_eq!(id_of("pet-2", "pet"), Ok(2));
        for label in ["pet-0", "pet-5", "bubble-2", "pet-1x", "pet-01"] {
            assert!(id_of(label, "pet").is_err());
        }
        assert!(Host::parse(["--pets".into(), "8".into()]).is_err());
        assert!(Host::parse(["--verify-voice".into(), "--verify".into()]).is_err());
        let voice = Host::parse(["--verify-voice".into()]).unwrap();
        assert!(voice.verify && voice.verify_voice && !voice.verify_jetson);
        assert!(Host::parse(["--character".into()]).is_err());
        for args in [
            "--character x --pets 2",
            "--character x --verify-jetson",
            "--character x --verify-room",
            "--character x --character y",
        ] {
            let error = Host::parse(args.split_whitespace().map(String::from))
                .err()
                .unwrap();
            assert!(error.contains("one pet") || error == "unknown parameter");
        }
        assert!(Host::parse(["--verify".into(), "--verify-jetson".into()]).is_err());
        assert!(Host::parse(["--verify-life".into(), "--verify-jetson".into()]).is_err());
        let host = Host::parse(["--verify-life".into()]).unwrap();
        assert!(host.verify && host.verify_life && !host.verify_jetson);
        assert!(Host::parse(["--verify-room".into(), "--verify-jetson".into()]).is_err());
        let host = Host::parse(["--verify-room".into()]).unwrap();
        assert!(host.verify && host.verify_room && !host.verify_jetson);
        assert!(Host::parse(["--verify-stride".into(), "--verify-room".into()]).is_err());
        let host = Host::parse(["--verify-stride".into()]).unwrap();
        assert!(host.verify && host.verify_stride && !host.verify_jetson);
    }
}
