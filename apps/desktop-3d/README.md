# Aqua Desktop 3D (`apps/desktop-3d`)

Independent Tauri 2 desktop pet host skeleton that embeds `@aqua-avatar/runtime` (`packages/aqua-avatar-runtime/`) and delegates companion life, chat, memory, stomach holding queue, and gradual-trust care to `packages/companion` (`aqua-companion`).

## Architecture

- **Frameless transparent always-on-top window**: Configured in `src-tauri/tauri.conf.json` with `transparent: true`, `decorations: false`, `alwaysOnTop: true`, strict CSP, and minimal capabilities in `src-tauri/capabilities/default.json`.
- **Click-through transparency**: UI controls opt into pointer events via `set_click_through(enabled)` so transparent margins pass clicks directly to the desktop underneath while Aqua, the fixed quick bubble, and action controls remain clickable.
- **Native file drag-and-drop -> 小肚子 (`stomach`)**: Dragging files onto Aqua triggers drag-over anticipation in `@aqua-avatar/runtime` and invokes `stomach_ingest` (metadata/hash preview only — original files are never moved or deleted until an explicit plan executes). Users can click **吐出来 / 撤销** at any time to invoke `stomach_spit_undo`.
- **Fixed-coordinate quick chat bubble**: `src/QuickBubble.tsx` anchors to a fixed viewport corner and does **not** jitter or drift while Aqua walks around the desktop or room.
- **`AquaSpace` expand toggle**: `toggle_aqua_space` switches the host window mode between `desktop_cutout` (compact transparent cutout) and `aqua_space` (cozy ocean loft room), preserving posture, book location, privacy pause, and stomach queue state.
- **Privacy pause** cancels the current observation. `care_tick` reports only changes in app category, sustained typing and fullscreen status. It never prescribes speech or an action.

## IPC Commands (`src-tauri/src/main.rs`)

| Command | Purpose |
| --- | --- |
| `stomach_ingest` | Stage dropped file metadata into the stomach holding queue (no move/delete) |
| `stomach_plan_organize` | Validate proposed organize ops inside allowlist (`ReadyToExecute` vs `NeedsConfirmation` vs `Rejected`) |
| `stomach_execute_plan` | Atomically execute a validated plan inside allowlist and append to `UndoLedger` |
| `stomach_spit_undo` | Reverse the latest holding batch or undo ledger entry in LIFO order |
| `care_tick` | Return null for unchanged context, or a revision and context. A null context invalidates the previous observation on DND or privacy pause. |
| `chat_send` | Route a chat message to `aqua_companion::chat::Chat` |
| `set_click_through` | Toggle cursor event passthrough on the transparent Tauri window |
| `toggle_aqua_space` | Switch between `desktop_cutout` and `aqua_space` preserving live state |

## Companion Integration Status

`src-tauri/src/main.rs` wires directly to `aqua_companion` as the single source of truth:
- `aqua_companion::chat::Chat` & `aqua_companion::chat_store::ChatStore`
- `aqua_companion::policy_guard::PolicyGuard`
- `aqua_companion::stomach::StomachQueue`
- `aqua_companion::undo_ledger::UndoLedger`
- `aqua_companion::care_perception::CarePerception`

## Build & Check Notes

```bash
# Default host-core compile check (offline, uses aqua-companion only):
cargo test --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --offline

# Full Tauri 2 shell check (all tauri-2.13.0 / wry / webview2-com crates compile offline;
# requires local `src-tauri/icons/icon.ico` for Windows resource embedding and `../dist` for bundling):
cargo check --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri --offline
```

Frontend preview without Tauri or bundler: open `packages/aqua-avatar-runtime/preview.html` directly in a browser.
