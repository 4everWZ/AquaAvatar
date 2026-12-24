#[cfg(feature = "desktop-tauri")]
fn stage_webview() {
    use std::{fs, path::Path};
    // Keep the embedded module graph identical to the browser runtime. Never
    // serve the workspace or collect files by recursively copying its contents.
    let root = Path::new("../../..");
    let output = Path::new("target/aqua-web");
    for source in [
        "apps/desktop-3d/dist/index.html",
        "apps/desktop-3d/src/desktop.css",
        "apps/desktop-3d/src/bubble.html",
        "apps/desktop-3d/src/ledge_fixture.html",
        "apps/desktop-3d/src/bubble.css",
        "apps/desktop-3d/src/bubble.mjs",
        "apps/desktop-3d/src/home_settings.mjs",
        "apps/desktop-3d/src/check_home_settings.mjs",
        "apps/desktop-3d/src/check_memory_edit.mjs",
        "apps/desktop-3d/src/chat_image.mjs",
        "apps/desktop-3d/src/chat_voice.mjs",
        "apps/desktop-3d/src/short_recording.mjs",
        "apps/desktop-3d/src/check_short_recording.mjs",
        "apps/desktop-3d/src/check_voice.mjs",
        "apps/desktop-3d/src/chat_readback.mjs",
        "apps/desktop-3d/src/check_readback.mjs",
        "apps/desktop-3d/src/check_image.mjs",
        "apps/desktop-3d/src/check_bubble.mjs",
        "apps/desktop-3d/src/bubble_edge.mjs",
        "apps/desktop-3d/src/check_bubble_edge.mjs",
        "apps/desktop-3d/src/pet_controls.css",
        "apps/desktop-3d/src/pet_controls.mjs",
        "apps/desktop-3d/src/body_touch_attention.mjs",
        "apps/desktop-3d/src/play_toys.mjs",
        "apps/desktop-3d/src/air_ball_interaction.mjs",
        "apps/desktop-3d/src/check_air_ball.mjs",
        "apps/desktop-3d/src/fluke_bubble.mjs",
        "apps/desktop-3d/src/check_play_toys.mjs",
        "apps/desktop-3d/src/check_contact_surface.mjs",
        "apps/desktop-3d/src/check_body_attention.mjs",
        "apps/desktop-3d/src/check_anatomical_touch.mjs",
        "apps/desktop-3d/src/check_passive_live.mjs",
        "apps/desktop-3d/src/check_leaf_hold.mjs",
        "apps/desktop-3d/src/check_ledge_support.mjs",
        "apps/desktop-3d/src/check_native_forearm_flow.mjs",
        "apps/desktop-3d/src/check_native_walk.mjs",
        "apps/desktop-3d/src/ground_presentation.mjs",
        "apps/desktop-3d/src/floor_sit_owner.mjs",
        "packages/aqua-avatar-runtime/src/floor_squat.mjs",
        "packages/aqua-avatar-runtime/src/mature_floor_rest.mjs",
        "packages/aqua-avatar-runtime/src/mature_floor_rear.mjs",
        "packages/aqua-avatar-runtime/src/mature_floor_rear_solver.mjs",
        "apps/desktop-3d/src/check_own_bubble_scene.mjs",
        "apps/desktop-3d/src/check_bubble_forearm_witness.mjs",
        "apps/desktop-3d/src/check_own_desk.mjs",
        "apps/desktop-3d/src/bubble_lean_geometry.mjs",
        "apps/desktop-3d/src/clearance_shelf.mjs",
        "apps/desktop-3d/src/owned_bubble_clearance.mjs",
        "apps/desktop-3d/src/forearm_surface_packet.mjs",
        "apps/desktop-3d/src/sole_support.mjs",
        "apps/desktop-3d/src/forearm_ledge.mjs",
        "packages/aqua-avatar-runtime/src/sole_probe.mjs",
        "packages/aqua-avatar-runtime/src/sole_rocker_binding.mjs",
        "packages/motion-engine/stride_progression.mjs",
        "packages/motion-engine/source_phase_root.mjs",
        "packages/aqua-avatar-runtime/src/contact_phase_prior.mjs",
        "packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs",
        "packages/aqua-avatar-runtime/src/sole_clearance.mjs",
        "apps/desktop-3d/src/check_fast_fluke.mjs",
        "apps/desktop-3d/src/pet_gesture.mjs",
        "apps/desktop-3d/src/desktop.mjs",
        "apps/desktop-3d/src/check_texture_pixels.mjs",
        "apps/desktop-3d/src/idle_cadence.mjs",
        "apps/desktop-3d/src/check_idle_lifecycle.mjs",
        "apps/desktop-3d/src/check_idle_activity.mjs",
        "apps/desktop-3d/src/check_idle_resources.mjs",
        "apps/desktop-3d/src/check_awake_sit.mjs",
        "apps/desktop-3d/src/desk_ticket_bridge.mjs",
        "apps/desktop-3d/src/desktop_diagnostics.mjs",
        "apps/desktop-3d/src/window_encounter.mjs",
        "apps/desktop-3d/src/check_window_host.mjs",
        "apps/desktop-3d/src/navigation.mjs",
        "apps/desktop-3d/src/ground_scale.mjs",
        "apps/desktop-3d/src/walking_profile.mjs",
        "apps/desktop-3d/src/autonomous_motion.mjs",
        "apps/desktop-3d/src/tail_attention.mjs",
        "apps/desktop-3d/src/stomach.mjs",
        "packages/aqua-avatar-runtime/src/pelvis_drape.mjs",
        "packages/aqua-avatar-runtime/src/pose_rotations.mjs",
        "packages/aqua-avatar-runtime/src/caudal_surface.mjs",
        "packages/aqua-avatar-runtime/src/limb_ik.mjs",
        "packages/aqua-avatar-runtime/src/owned_forearm_flow.mjs",
        "packages/aqua-avatar-runtime/src/shelf_egress.mjs",
        "packages/aqua-avatar-runtime/src/forearm_bend_segment.mjs",
        "packages/aqua-avatar-runtime/src/pose_math.mjs",
        "packages/aqua-avatar-runtime/src/caudal_kinematics.mjs",
        "packages/aqua-avatar-runtime/src/cranial_dynamics.mjs",
        "packages/aqua-avatar-runtime/src/caudal_elastic.mjs",
        "packages/aqua-avatar-runtime/src/cloth_dynamics.mjs",
        "packages/aqua-avatar-runtime/src/leaf_material.mjs",
        "packages/aqua-avatar-runtime/src/shaft_tissue.mjs",
        "packages/aqua-avatar-runtime/src/leaf_indentation.mjs",
        "packages/aqua-avatar-runtime/src/figure_finish.mjs",
        "packages/aqua-avatar-runtime/src/figure_shaders.mjs",
        "packages/aqua-avatar-runtime/src/preview_gl.mjs",
        "packages/aqua-avatar-runtime/src/q_rear_hair_paint.mjs",
        "apps/desktop-3d/src/check_native_rear_hair.mjs",
        "apps/desktop-3d/src/check_native_mature_skin.mjs",
        "packages/aqua-avatar-runtime/src/air_ball_probe.mjs",
        "packages/aqua-avatar-runtime/src/air_ball_bounds.mjs",
        "packages/aqua-avatar-runtime/src/seated_rear.mjs",
        "packages/aqua-avatar-runtime/src/activity_props.mjs",
        "packages/aqua-avatar-runtime/src/own_desk.mjs",
        "packages/aqua-avatar-runtime/src/desk_candidate.mjs",
        "packages/aqua-avatar-runtime/src/mature_desk_flow.mjs",
        "packages/aqua-avatar-runtime/src/contact_surface.mjs",
        "packages/aqua-avatar-runtime/src/contact_regions.mjs",
        "packages/aqua-avatar-runtime/src/fluke_contact.mjs",
        "packages/contracts/motion.mjs",
        "packages/motion-engine/index.mjs",
        "packages/motion-engine/intent_encoder.mjs",
        "packages/motion-engine/constraints.mjs",
        "packages/motion-engine/leg_ik.mjs",
        "packages/motion-engine/grounded_gait.mjs",
        "packages/motion-engine/route_support.mjs",
        "packages/motion-engine/footfall_planner.mjs",
        "packages/motion-engine/q_cruise.mjs",
        "packages/motion-engine/tail_control.mjs",
        "packages/motion-engine/touch_response.mjs",
        "packages/motion-engine/embodied_touch.mjs",
        "packages/motion-engine/neural_policy.mjs",
        "packages/motion-engine/rig_adapter.mjs",
        "packages/motion-engine/weights.json",
    ] {
        let input = root.join(source);
        println!("cargo:rerun-if-changed={}", input.display());
        let file = output.join(
            source
                .strip_prefix("apps/desktop-3d/dist/")
                .unwrap_or(source),
        );
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let bytes = fs::read(&input).unwrap_or_else(|e| panic!("{source}: {e}"));
        if fs::read(&file).ok().as_ref() != Some(&bytes) {
            fs::write(file, bytes).unwrap();
        }
    }
}

fn main() {
    #[cfg(feature = "desktop-tauri")]
    {
        stage_webview();
        tauri_build::build();
    }
}
