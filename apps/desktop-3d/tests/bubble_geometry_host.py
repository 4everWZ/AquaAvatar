"""Exercise real WebView2 settings on a newly created, never-activated Windows desktop.

From the checkout, build the locked debug desktop-tauri host before running this file.
Only the two windows created by the verification process are used; the program refuses
to show the bubble for this test if the native thread is not on the named private desktop.
"""
import argparse
import json
import ctypes as C
from ctypes import wintypes as W
import msvcrt
import os
import shutil
from pathlib import Path
import tempfile
import threading
import time
from owned_desk_video import verify_desk_video
from owned_pointer_review import verify_packaged_editor_report, verify_held_drag, verify_ball_pointer
from owned_anatomical_review import verify_cheek, verify_reading_page, verify_q_courtesy
from owned_surface_worker import own_surface_worker, PREVIEW_MODEL
from owned_window_encounter import K, fn, checked, create_desktop, close_desktop

ROOT = Path(__file__).resolve().parents[3]
EXE = ROOT / 'apps/desktop-3d/src-tauri/target/debug/aqua-desktop-3d.exe'
H, D, S, P = W.HANDLE, W.DWORD, W.LPWSTR, C.c_void_p

class Startup(C.Structure):
    _fields_ = [('cb',D),('reserved',S),('desktop',S),('title',S),
                *[(n,D) for n in ('x','y','w','h','cx','cy','fill','flags')],
                ('show',W.WORD),('reserved2size',W.WORD),('reserved2',P),
                ('stdin',H),('stdout',H),('stderr',H)]

class Process(C.Structure):
    _fields_ = [('process',H),('thread',H),('pid',D),('tid',D)]

launch = fn(K,'CreateProcessW',W.BOOL,S,S,P,P,W.BOOL,D,P,S,C.POINTER(Startup),C.POINTER(Process))
wait = fn(K,'WaitForSingleObject',D,H,D)
exitcode = fn(K,'GetExitCodeProcess',W.BOOL,H,C.POINTER(D))
terminate = fn(K,'TerminateProcess',W.BOOL,H,W.UINT)
close = fn(K,'CloseHandle',W.BOOL,H)

def verified_ledge_report(row):
    """A wrapper or featureless binary can exit zero without opening a WebView2."""
    if row.get('source') != 'fixed separate owned native fixture' or row.get('supports') != 'one standing sole':
        return False
    entries = row.get('forms', [])
    if len(entries) != 2 or {item['form'] for item in entries} != {'chibi', 'mature'}:
        return False
    for item in entries:
        target = item['forearmTarget']
        if not (target['status'] == 'target-only' and target['destroyed'] is True and
                target['windowMoved'] == 'released' and target['withoutSurface'] == 'approach/unknown' and
                0 <= target['endpointErrorDip'] <= 1 and 0 <= target['verticalErrorMm'] <= target['halfPixelToleranceMm'] + .01 and
                item['closed'] == 'released' and item['rawTouch'] is True and item['breathingFrames'] >= 30 and item['contactColumns'] >= 3):
            return False
    return True


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    modes=parser.add_mutually_exclusive_group()
    modes.add_argument("--short-recording",action="store_true",help="Real WebView2 synthetic MediaStream short capture, no physical audio or model.")
    modes.add_argument("--own-bubble-egress",action="store_true",help="Private actual conversation remains open through independent swept egress.")
    modes.add_argument("--own-bubble-flow",action="store_true",help="Real chat controls and same owned conversation HWND drive the certified repaired Chibi surface on a non-input desktop.")
    modes.add_argument("--bubble-lean",action="store_true",help="Private actual conversation HWND, explicit top-edge geometry consent only; no placement or physical support.")
    modes.add_argument("--memory-edit",action="store_true",help="Actual private native memory-card edit, close and reopen with same draft/card.")
    modes.add_argument("--home-entry",action="store_true",help="Private native settings controls and owned loopback house dispatch; never launches system browser.")
    modes.add_argument("--air-ball",action="store_true",help="Private native rendered hand/3D sphere receipts with isolated candidate models.")
    modes.add_argument("--stomach-drop",action="store_true",help="Private native drop receipt + actual WebView skin/explicit target gate with one disposable file.")
    modes.add_argument("--leaf-hold",action="store_true",help="Real private desktop controls and native receipts on allowlisted organic-Y candidates.")
    modes.add_argument("--gestures",action="store_true",help="Run real WebView input handlers on the private desktop; no injected OS clicks or native drag.")
    modes.add_argument("--editor-routing",action="store_true",help="Exercise actual private WebView editor hit routes against an owned native bottom window (no input injection).")
    modes.add_argument("--toys",action="store_true",help="Verify two visible toy props and native route receipts on this non-input desktop.")
    modes.add_argument("--self-play",action="store_true",help="Watch one natural desktop nap and its result in real elapsed time, up to five minutes.")
    modes.add_argument("--ledge-cadence",action="store_true",help="Measure a normal single original-Q draw plus independently polled owned-window geometry; no skin solver or new permissions.")
    modes.add_argument("--support",action="store_true",help="Measure the actual skinned shoe against a second independently positioned native test window on the private desktop.")
    modes.add_argument("--contact",action="store_true",help="Verify visible skinned head, shoe and tail contacts and occluding props on both original GLBs.")
    modes.add_argument("--actions",action="store_true",help="Verify seven actual actions on both models with the current debug build on the private desktop.")
    modes.add_argument("--package",type=Path,help="Exercise seven real actions on both models inside a local packaged Aqua.exe on the same private desktop.")
    parser.add_argument('--test-package-air-ball',action='store_true',help='Exercise the two real hands of both original packaged rigs; the isolated preview identity is mandatory.')
    parser.add_argument('--with-mature-own-desk',action='store_true',help='Explicit isolated nonrelease Mature single-arm grounded desk trial.')
    parser.add_argument('--with-combined-q-desk-trial',action='store_true',help='Isolated nonrelease combined-Q dual-arm desk trial, exact independently qualified model.')
    parser.add_argument('--expect-combined-q-desk-package',action='store_true',help='Ordinary packaged desk verifier expects combined-Q from the distribution marker, not a host test flag.')
    parser.add_argument('--expect-rounded-desk-model',action='store_true',help='Python-only exact new Mature digest during ordinary combined-Q desk switch; no capability selection.')
    parser.add_argument('--with-own-desk-reload',action='store_true',help='Reload same private native Q WebView while desk held; confirm exact retirement and new ticket.')
    parser.add_argument('--with-own-desk-chat',action='store_true',help='Additional native typed chat and delayed classifier desk ticket replay; in-memory fixture only.')
    parser.add_argument('--transient-desk-evidence',action='store_true',help='Verify normal Q and disabled Mature as usual, preserve evidence only inside disposable private scratch.')
    parser.add_argument('--test-package-texture-pixels',action='store_true',help='Separate isolated native offscreen actual Q/M all-vs-sampled RGBA comparison.')
    parser.add_argument('--with-sampled-textures',action='store_true',help='Only private resource replay uses sampled model texture uploads; keep original cadence.')
    parser.add_argument('--with-idle-lifecycle',action='store_true',help='Separate private 30Hz interaction lifecycle (no A/B/A timing).')
    parser.add_argument('--expect-mature-floor-rest',action='store_true',help='Require the packaged Mature floor garment and its ordinary menu result; observer assertion only.')
    parser.add_argument('--with-floor-sit',action='store_true',help='Named private floor-support candidate; requires ordinary awake-sit verifier.')
    parser.add_argument('--with-awake-sit',action='store_true',help='Actual isolated awake sit/nap/wake menu, full-rate 31s per form.')
    parser.add_argument('--with-walk-read-handoff',action='store_true',help='Short ordinary rounded Mature native map-to-book interruption and quiet return.')
    parser.add_argument('--with-idle-activity',action='store_true',help='Short private 30Hz book and owner ground travel + fresh return (no lifecycle TTL or A/B/A timing).')
    parser.add_argument('--with-cranial-cost',action='store_true',help='Same-window two-form cranial OFF/ON actual RAF ResourceJob replay, no physical input.')
    parser.add_argument('--with-idle-30hz',action='store_true',help='Only private idle resource replay uses candidate paired cadence.')
    parser.add_argument('--test-package-memory-edit',action='store_true',help='Native edit, close/reopen on isolated preview with disposable profile.')
    parser.add_argument('--test-package-resource',action='store_true',help='Native visible/hidden/restored idle resource windows in isolated preview only.')
    parser.add_argument('--expect-dual-idle-profile',action='store_true',help='Python-only expectation for the explicit dual-shape marker; does not select policy.')
    parser.add_argument('--expect-rounded-dual-idle-profile',action='store_true',help='Python-only expectation for the exact rounded Mature dual marker; does not select policy.')
    parser.add_argument('--expect-mature-heel-support',action='store_true',help='Python-only exact authored heel-support model modifier for the existing rounded ordinary desk/floor/idle checks.')
    parser.add_argument('--expect-rear-hair-idle-trial',action='store_true',help='Verify actual same Q chart in explicit active/rollback research package observer, Python only')
    parser.add_argument('--test-package-idle-profile',choices=('active','inactive','rollback'),help='Observe the ordinary packaged marker, without enabling it. inactive expects no eligible marker; rollback uses the ordinary --full-rate flag.')
    parser.add_argument('--classic-paint',action='store_true',help='Original color in ordinary reviewed Q desk package')
    parser.add_argument('--expect-rear-hair',choices=['painted','classic'],help='Python-only actual Q/M/Q color and owner expectation')
    parser.add_argument('--figure-finish',choices=['skin-contact'],help='Existing skin-contact finish in ordinary exact combined desk or rounded dual idle comparison')
    parser.add_argument('--test-package-desk',action='store_true',help='Actual own blue/gold desk in isolated packaged Q, physical input not injected.')
    parser.add_argument('--test-package-body',action='store_true',help='Test two-sided, low-latency reading response on the actual preview models, on the private desktop only.')
    parser.add_argument('--with-anatomical-touch',action='store_true',help='Private packaged real anatomy detail and owned child mouse message/receipt verifier; no global input.')
    parser.add_argument('--with-anatomical-live-path',action='store_true',help='Same private anatomy gate, ordinary actual RAF torso, carried sleeve and early regional face/fin responses instead of fixed-heading replay.')
    parser.add_argument('--with-anatomical-cheek-path',action='store_true',help='One private live Mature sided cheek acknowledgement: real accepted clicks and generation cancellation (Python test selector only).')
    parser.add_argument('--with-anatomical-reading-page',action='store_true',help='One private ordinary Mature read/book/sleeve/return gate using the existing trusted live path.')
    parser.add_argument('--expect-foot-anatomical',action='store_true',help='Require actual ordinary RAF foot response on both anatomical sides and both models.')
    parser.add_argument('--with-anatomical-passive-path',action='store_true',help='Independent ordinary RAF no-button native mousemove and passive permission witness.')
    parser.add_argument('--with-q-affection',action='store_true',help='Short actual private Q head-rub phrase and held-book negative on existing passive browser input lane.')
    parser.add_argument('--with-q-courtesy',action='store_true',help='One private Q visit dwell, actual grounded courtesy and read handoff in the existing native passive browser lane.')
    parser.add_argument('--with-anatomical-passive-diagnostic',action='store_true',help='Short passive eligibility/origin/probe diagnostics; not semantic acceptance.')
    parser.add_argument('--with-anatomical-passive-browser-input',action='store_true',help='Local controller software browser move plus separate Win32 real-leave negative, no physical OS cursor claim.')
    parser.add_argument('--with-held-drag-response',action='store_true',help='Short actual owned drag response, isolated private samples, no global input.')
    parser.add_argument('--test-package-editor',action='store_true',help='Run the private native routing and scale-anchor fixture on the actual isolated preview executable.')
    parser.add_argument('--with-direct-hand-ball',action='store_true',help='Short isolated two-form direct pointer sphere receipts (owned child only).')
    parser.add_argument('--with-own-hand-journey',action='store_true',help='Observe the real offline walk, independently measured HWND arrival and one autonomous hand-toy contact after an owner demonstration. No clock advance or injected outcome.')
    parser.add_argument('--gesture-support-rig',action='store_true',help='Gestures only: use the two allowlisted private organic-Y rigs to exercise genuinely established tail support.')
    parser.add_argument('--surface-flow',action='store_true',help='Run the private staged, target-relative Q approach and independently measured visible support.')
    parser.add_argument('--surface-preview-model',action='store_true',help='Use only the registered repaired preview Q and its independently paired certificate/worker.')
    parser.add_argument('--surface-pipe',action='store_true',help='Test the measured original Q single-view source against its own native surface certificate (no network).')
    parser.add_argument('--surface-trace',action='store_true',help='For the private single-view cadence fixture: observe the exact drawn original skin and morph upload frames.')
    parser.add_argument('--system-renderer',action='store_true',help='Use the WebView2 system graphics backend on the private desktop; report its observed adapter.')
    parser.add_argument('--touch-at',choices=('arrival','flight'),help='Touch Aqua once on arrival or during her spontaneous bubble; compare the rest of the same visit.')
    opts=parser.parse_args()
    from rear_hair_review import M_HEEL, M_ROUNDED, HEEL_IDLE_PROFILE, HEEL_WALK_PROFILE, verify_skin_finish
    if opts.expect_mature_heel_support and not (opts.package and opts.system_renderer and (opts.expect_rounded_desk_model or opts.expect_mature_floor_rest or opts.expect_rounded_dual_idle_profile or opts.with_anatomical_reading_page)):parser.error('Heel-support expectation requires the existing rounded packaged desk, floor or idle gate')
    expected_mature_sha=M_HEEL if opts.expect_mature_heel_support else M_ROUNDED
    floor_pair=bool(opts.with_awake_sit and opts.test_package_idle_profile)
    floor_modes={'with_awake_sit','with_floor_sit','expect_mature_floor_rest'} if floor_pair else set()
    if floor_pair and not (opts.test_package_idle_profile in ('active','rollback') and opts.with_floor_sit and opts.expect_mature_floor_rest and opts.expect_rounded_dual_idle_profile and opts.expect_rear_hair_idle_trial and not opts.with_walk_read_handoff):
        parser.error('Paired seated observation requires the ordinary rounded two-form package, reviewed rear and actual floor owner')
    if opts.test_package_idle_profile:
        mixed=[k for k,v in vars(opts).items() if v and k not in {'package','system_renderer','test_package_idle_profile','expect_rear_hair_idle_trial','expect_dual_idle_profile','expect_rounded_dual_idle_profile','with_walk_read_handoff','expect_mature_heel_support','figure_finish'}|floor_modes]
        if not opts.package or not opts.system_renderer or mixed:parser.error('Ordinary idle profile observation requires only --package, --system-renderer and --test-package-idle-profile')
    skin_idle=opts.figure_finish=='skin-contact' and opts.test_package_idle_profile is not None
    if skin_idle and not (opts.test_package_idle_profile in ('active','rollback') and opts.expect_rounded_dual_idle_profile and opts.expect_rear_hair_idle_trial and not floor_pair and not opts.with_walk_read_handoff):parser.error('Skin-contact idle observation requires the exact rounded two-form active/rollback profile and existing same-paint system lane')
    idle_file=f'desktop-idle-package-{opts.test_package_idle_profile}'+('-skin-contact' if skin_idle else '')
    if opts.with_walk_read_handoff and not (opts.test_package_idle_profile=='active' and opts.expect_rounded_dual_idle_profile and opts.expect_rear_hair_idle_trial):parser.error('--with-walk-read-handoff needs the exact rounded active ordinary observer')
    if opts.expect_rounded_dual_idle_profile and opts.expect_dual_idle_profile:parser.error('Select one exact dual marker expectation')
    if opts.expect_rounded_dual_idle_profile:opts.expect_dual_idle_profile=True
    if opts.expect_dual_idle_profile and not (opts.expect_rear_hair_idle_trial and opts.test_package_idle_profile in ('active','rollback')):parser.error('Dual idle expectation requires the existing exact same-paint active or rollback observer')
    if opts.expect_rear_hair_idle_trial and opts.test_package_idle_profile not in ('active','rollback'):parser.error('Rear paint idle trial requires the exact active or full-rate observer')
    if opts.expect_mature_floor_rest and not (opts.with_floor_sit and opts.with_awake_sit):parser.error('--expect-mature-floor-rest requires an ordinary awake ground-rest observation')
    if opts.with_floor_sit and not opts.with_awake_sit:parser.error('--with-floor-sit requires --with-awake-sit')
    if opts.with_awake_sit and not floor_pair:
        mixed=[k for k,v in vars(opts).items() if v and k not in ('package','system_renderer','test_package_resource','with_awake_sit','with_floor_sit','expect_mature_floor_rest','expect_mature_heel_support')]
        if not opts.package or not opts.system_renderer or not opts.test_package_resource or mixed:parser.error('Awake sit requires only isolated package system renderer and resource observer')
    if opts.with_cranial_cost:
        mixed=[k for k,v in vars(opts).items() if v and k not in ('package','system_renderer','test_package_resource','with_sampled_textures','with_cranial_cost')]
        if not opts.package or not opts.system_renderer or not opts.test_package_resource or not opts.with_sampled_textures or mixed:parser.error('Cranial cost requires only isolated package system renderer, resource and sampled-texture observer')
    idle_expected=opts.test_package_idle_profile=='active'
    if opts.own_bubble_egress:opts.own_bubble_flow=True
    if opts.own_bubble_flow:
        opts.ledge_cadence=opts.system_renderer=opts.surface_trace=opts.surface_pipe=opts.surface_flow=opts.surface_preview_model=True
    if opts.expect_combined_q_desk_package and (not opts.package or not opts.test_package_desk or opts.with_combined_q_desk_trial or opts.with_mature_own_desk or opts.with_own_desk_chat or opts.with_own_desk_reload or opts.with_own_hand_journey or opts.gesture_support_rig or opts.touch_at or opts.surface_flow or opts.surface_pipe or opts.surface_trace or opts.surface_preview_model):parser.error('--expect-combined-q-desk-package is a Python-only expectation for ordinary packaged desk replay')
    if opts.expect_rounded_desk_model and not (opts.expect_combined_q_desk_package and opts.test_package_desk and opts.system_renderer and opts.expect_rear_hair in ('painted','classic')):parser.error('--expect-rounded-desk-model requires ordinary combined Q desk, system renderer and explicit paint/classic expectation')
    if opts.with_combined_q_desk_trial and (not opts.package or not opts.test_package_desk or opts.with_mature_own_desk or opts.with_own_desk_chat or opts.with_own_desk_reload or opts.transient_desk_evidence or opts.with_own_hand_journey or opts.gesture_support_rig or opts.touch_at or opts.surface_flow or opts.surface_pipe or opts.surface_trace or opts.surface_preview_model):parser.error('--with-combined-q-desk-trial requires its own isolated packaged desk replay')
    if (opts.classic_paint or opts.expect_rear_hair or opts.figure_finish and not skin_idle) and (not opts.expect_combined_q_desk_package or not opts.test_package_desk or opts.classic_paint!=(opts.expect_rear_hair=="classic") or (opts.classic_paint and opts.figure_finish)):parser.error("rear hair/finish requires ordinary exact packaged combined Q desk")
    if opts.transient_desk_evidence and (not opts.test_package_desk or opts.with_mature_own_desk or opts.with_own_desk_chat or opts.with_own_desk_reload):parser.error('--transient-desk-evidence is for ordinary --test-package-desk only')
    if opts.with_sampled_textures and (not opts.test_package_resource or opts.with_idle_30hz or not opts.system_renderer):parser.error('--with-sampled-textures requires its own system-renderer packaged resource replay')
    if opts.test_package_texture_pixels and (not opts.package or not opts.system_renderer or opts.test_package_resource or opts.test_package_desk or opts.test_package_editor or opts.test_package_air_ball or opts.test_package_body):parser.error('--test-package-texture-pixels requires its own system-renderer isolated package')
    if opts.with_idle_lifecycle and not (opts.test_package_resource and opts.with_idle_30hz and opts.system_renderer and not opts.with_sampled_textures):parser.error('--with-idle-lifecycle requires isolated 30Hz system renderer resource route')
    if opts.with_idle_activity and not (opts.test_package_resource and opts.with_idle_30hz and opts.system_renderer and not opts.with_sampled_textures and not opts.with_idle_lifecycle and not opts.test_package_memory_edit):parser.error('--with-idle-activity requires its own isolated 30Hz system renderer resource route')
    if opts.with_idle_30hz and not opts.test_package_resource:parser.error('--with-idle-30hz requires its own packaged resource replay')
    if opts.test_package_memory_edit and (not opts.package or not opts.system_renderer or opts.test_package_resource or opts.test_package_texture_pixels or opts.test_package_desk or opts.test_package_editor or opts.test_package_air_ball or opts.test_package_body):parser.error("--test-package-memory-edit requires its own isolated preview --package and --system-renderer")
    if opts.test_package_resource and (not opts.package or opts.test_package_desk or opts.test_package_editor or opts.test_package_air_ball or opts.test_package_body):parser.error('--test-package-resource requires its own isolated --package replay')
    if opts.with_mature_own_desk and (not opts.test_package_desk or opts.with_own_desk_chat or opts.with_own_desk_reload):parser.error('--with-mature-own-desk requires separate isolated desk replay')
    if opts.with_own_desk_reload and (not opts.test_package_desk or opts.with_own_desk_chat):parser.error('--with-own-desk-reload needs its own --test-package-desk replay')
    if opts.with_own_desk_chat and not opts.test_package_desk:parser.error('--with-own-desk-chat requires --test-package-desk')
    if opts.test_package_desk and (not opts.package or opts.test_package_body or opts.test_package_air_ball or opts.test_package_editor):parser.error('--test-package-desk requires its own isolated --package replay')
    if opts.test_package_body and (not opts.package or opts.test_package_air_ball): parser.error('--test-package-body requires its own --package replay')
    if opts.with_anatomical_touch and not (opts.test_package_body and opts.package and opts.system_renderer): parser.error('--with-anatomical-touch requires --test-package-body --package --system-renderer')
    if opts.with_anatomical_live_path and not opts.with_anatomical_touch:parser.error('--with-anatomical-live-path requires the existing anatomical touch gate')
    if opts.with_anatomical_cheek_path and (not opts.with_anatomical_live_path or opts.expect_foot_anatomical or opts.with_anatomical_passive_path or opts.with_anatomical_passive_diagnostic or opts.with_anatomical_passive_browser_input):parser.error('--with-anatomical-cheek-path requires exclusive existing live anatomy gate')
    if opts.with_anatomical_reading_page and (not opts.with_anatomical_live_path or opts.with_anatomical_cheek_path or opts.expect_foot_anatomical or opts.with_anatomical_passive_path or opts.with_anatomical_passive_diagnostic or opts.with_anatomical_passive_browser_input):parser.error('--with-anatomical-reading-page requires exclusive existing live anatomy gate')
    if opts.expect_foot_anatomical and not opts.with_anatomical_live_path:parser.error('--expect-foot-anatomical requires --with-anatomical-live-path')
    if opts.with_anatomical_passive_path and (not opts.with_anatomical_live_path or opts.expect_foot_anatomical):parser.error('--with-anatomical-passive-path requires live anatomy and is separate from the foot gate')
    if opts.with_q_affection and not (opts.with_anatomical_passive_path and opts.with_anatomical_passive_browser_input and not opts.with_anatomical_passive_diagnostic and opts.system_renderer):parser.error('--with-q-affection requires the exact native passive browser semantic lane, no diagnostic')
    if opts.with_q_courtesy and not (opts.with_anatomical_passive_path and opts.with_anatomical_passive_browser_input and not opts.with_anatomical_passive_diagnostic and not opts.with_q_affection and opts.system_renderer):parser.error('--with-q-courtesy requires the exclusive native passive browser semantic lane')
    if opts.with_anatomical_passive_diagnostic and not opts.with_anatomical_passive_path:parser.error('--with-anatomical-passive-diagnostic requires the passive path')
    if opts.with_anatomical_passive_browser_input and not opts.with_anatomical_passive_path:parser.error('--with-anatomical-passive-browser-input requires the passive path')
    if opts.with_held_drag_response and (not opts.test_package_editor or not opts.system_renderer or opts.gesture_support_rig or opts.with_own_hand_journey):parser.error('--with-held-drag-response requires its own system-renderer packaged editor replay')
    if opts.test_package_editor and (not opts.package or opts.test_package_air_ball or opts.test_package_body): parser.error('--test-package-editor requires its own --package replay')
    if opts.test_package_air_ball and not opts.package: parser.error('--test-package-air-ball requires --package')
    if opts.with_direct_hand_ball and (not opts.test_package_air_ball or not opts.system_renderer or opts.with_own_hand_journey or opts.gesture_support_rig or opts.air_ball):parser.error('--with-direct-hand-ball requires separate packaged system-renderer hand-toy replay')
    if opts.with_own_hand_journey and not (opts.air_ball or opts.test_package_air_ball): parser.error('--with-own-hand-journey requires --air-ball or --test-package-air-ball')
    if opts.gesture_support_rig and not opts.gestures: parser.error('--gesture-support-rig requires --gestures')
    if opts.surface_preview_model and not (opts.ledge_cadence and opts.system_renderer and opts.surface_trace and opts.surface_pipe and opts.surface_flow):parser.error('--surface-preview-model requires --ledge-cadence --system-renderer --surface-trace --surface-pipe --surface-flow')
    if opts.system_renderer and not (opts.test_package_idle_profile or opts.test_package_memory_edit or opts.memory_edit or opts.air_ball or opts.test_package_air_ball or opts.test_package_body or opts.test_package_editor or opts.test_package_desk or opts.test_package_resource or opts.test_package_texture_pixels or opts.gestures or opts.leaf_hold or opts.ledge_cadence): parser.error('--system-renderer requires a renderer or cadence verification mode')
    if opts.surface_flow and not opts.surface_pipe:parser.error('--surface-flow requires --surface-pipe')
    if opts.surface_pipe and not(opts.ledge_cadence and opts.surface_trace and opts.system_renderer): parser.error('--surface-pipe requires --ledge-cadence --surface-trace --system-renderer')
    if opts.surface_trace and not opts.ledge_cadence: parser.error('--surface-trace requires --ledge-cadence')
    if opts.touch_at and not opts.self_play: parser.error('--touch-at requires --self-play')
    flag="--verify-toy-play --with-ledge-support" if opts.support else "--verify-toy-play --with-contact-surface" if opts.contact else "--verify-toy-play --with-autonomous-wake" if opts.self_play else "--verify-toy-play" if opts.toys else "--verify-bubble-geometry"
    if opts.ledge_cadence: flag='--verify-toy-play --with-ledge-support --with-single-view-cadence'
    if opts.surface_flow: flag+=' --with-forearm-flow'
    if opts.surface_pipe: flag+=' --with-forearm-surface-pipe'+(' --surface-preview-model' if opts.surface_preview_model else ' --verify-model=r18_flow')
    if opts.surface_trace: flag+=' --with-rendered-surface-trace'
    if opts.actions: flag='--verify-actions'
    if opts.home_entry: flag='--verify-bubble-geometry --with-home-entry'
    if opts.memory_edit: flag='--verify-bubble-geometry --with-memory-edit'
    if opts.bubble_lean: flag='--verify-bubble-geometry --with-bubble-lean'
    if opts.short_recording: flag='--verify-bubble-geometry --with-short-recording'
    if opts.editor_routing: flag="--verify-toy-play --with-editor-routing"
    if opts.gestures: flag="--verify-toy-play --with-editor-routing --with-gesture-check"
    if opts.leaf_hold: flag="--verify-toy-play --with-editor-routing --with-leaf-hold"
    if opts.air_ball: flag="--verify-toy-play --with-editor-routing --with-air-ball"
    if opts.stomach_drop: flag="--verify-toy-play --with-editor-routing --with-stomach-drop"
    if opts.own_bubble_flow: flag+=' --verify-bubble-geometry --with-bubble-lean --with-conversation-forearm-flow'
    if opts.own_bubble_egress:flag+=' --with-conversation-forearm-egress'
    if opts.touch_at: flag+=f' --touch-at-{opts.touch_at}'
    exe=EXE
    if opts.package:
        exe=opts.package.resolve(strict=True)
        deliveries=(ROOT/'.local/deliveries').resolve()
        # One disposable research binary is reused for the actual WebView2 checks.
        # Never turn this harness into a launcher for an arbitrary program.
        private_exe=(ROOT/'.local/reviews/runtime/body-contact-preview/Aqua.exe').resolve()
        if exe.name.lower()!='aqua.exe' or (exe.parent.parent!=deliveries and exe!=private_exe) or (exe.parent.parent==deliveries and (exe.parent.name in ('current','rollback') or exe.parent.name.startswith('.'))):
            raise SystemExit('Choose the isolated research preview or a package of this checkout.')
        flag='--verify-actions'  # A non-input desktop has no Explorer notification tray.
        if exe.parent.name.endswith('-preview'): flag+=' --require-isolated-preview'
        if opts.test_package_air_ball:
            if not exe.parent.name.endswith('-preview'): raise SystemExit('Packaged floating toy requires the isolated preview.')
            flag+=' --with-air-ball'
        if opts.test_package_body:
            if not exe.parent.name.endswith('-preview'): raise SystemExit('Body replay requires the isolated preview.')
            flag+=' --with-reading-body-tap'
            if opts.with_anatomical_touch:flag+=' --with-anatomical-touch'
        if opts.test_package_memory_edit:
            if not exe.parent.name.endswith('-preview'):raise SystemExit('Memory edit requires isolated preview.')
            flag+=' --with-memory-edit'
        if opts.test_package_idle_profile:
            if not exe.parent.name.endswith('-preview'):raise SystemExit('Ordinary idle profile observer requires isolated preview.')
            flag+=' --with-idle-package-observer'
            if opts.test_package_idle_profile=='rollback':flag+=' --full-rate'
            if skin_idle:flag+=' --figure-finish=skin-contact'
        if opts.test_package_resource:
            if not exe.parent.name.endswith('-preview'):raise SystemExit('Resource check requires isolated preview.')
            flag+=' --with-resource-check'
            if opts.with_awake_sit:flag+=' --with-awake-sit'
            if opts.with_idle_30hz:flag+=' --with-idle-30hz'
            if opts.with_idle_lifecycle:flag+=' --with-idle-lifecycle'
            if opts.with_idle_activity:flag+=' --with-idle-activity'
            if opts.with_sampled_textures:flag+=' --with-sampled-textures'
            if opts.with_cranial_cost:flag+=' --with-cranial-cost'
        if opts.test_package_texture_pixels:
            if not exe.parent.name.endswith('-preview'):raise SystemExit('Texture pixel replay requires isolated preview.')
            flag+=' --with-texture-pixels'
        if opts.test_package_desk:
            if not exe.parent.name.endswith('-preview'):raise SystemExit('Desk requires isolated preview.')
            flag+=' --with-editor-routing --with-own-desk-check'
            if opts.classic_paint:flag+=' --classic-paint'
            if opts.figure_finish=='skin-contact':flag+=' --figure-finish=skin-contact'
            if opts.with_own_desk_chat:flag+=' --with-own-desk-chat'
            if opts.with_own_desk_reload:flag+=' --with-own-desk-reload'
            if opts.with_mature_own_desk:flag+=' --with-mature-desk-trial'
            if opts.with_combined_q_desk_trial:flag+=' --with-combined-q-desk-trial'
        if opts.test_package_editor:
            if not exe.parent.name.endswith('-preview'): raise SystemExit('Editor routing requires the isolated preview.')
            flag+=' --with-editor-routing'
    if opts.gesture_support_rig: flag+=' --with-established-gesture-support'
    if opts.with_held_drag_response: flag+=' --with-held-drag-response'
    if opts.with_own_hand_journey: flag+=' --with-own-hand-journey'
    if opts.with_direct_hand_ball: flag+=' --with-direct-hand-ball'
    if not exe.is_file():
        raise SystemExit('Build the desktop-tauri debug executable first.')
    name = f'AquaConsent-{os.getpid()}-{time.monotonic_ns()}'
    desktop = checked(create_desktop(name,None,None,0,0x83,None),'private desktop')  # no SWITCHDESKTOP access
    runtime = ROOT/'.local/reviews/runtime'
    runtime.mkdir(parents=True,exist_ok=True)
    profile = None;resource_job=None
    try:
        with own_surface_worker(ROOT,opts.surface_pipe,opts.surface_preview_model,require_sweep=opts.own_bubble_egress), tempfile.TemporaryDirectory(prefix='bubble-edge-check-',dir=runtime,ignore_cleanup_errors=True) as profile, open(os.devnull,'rb') as null:
            os.environ.update(AQUA_VERIFY_PRIVATE_DESKTOP=name, WEBVIEW2_USER_DATA_FOLDER=profile)
            if opts.with_walk_read_handoff:os.environ["AQUA_VERIFY_WALK_READ_HANDOFF"]="1"
            else:os.environ.pop("AQUA_VERIFY_WALK_READ_HANDOFF",None)
            if floor_pair:os.environ['AQUA_VERIFY_AWAKE_SIT_CADENCE']='1'
            else:os.environ.pop('AQUA_VERIFY_AWAKE_SIT_CADENCE',None)
            if opts.with_floor_sit:os.environ["AQUA_VERIFY_FLOOR_SIT"]="1"
            else:os.environ.pop("AQUA_VERIFY_FLOOR_SIT",None)
            if opts.with_anatomical_live_path:os.environ["AQUA_ANATOMICAL_LIVE_PATH"]="1"
            else:os.environ.pop("AQUA_ANATOMICAL_LIVE_PATH",None)
            if opts.with_anatomical_cheek_path:os.environ["AQUA_ANATOMICAL_CHEEK_PATH"]="1"
            else:os.environ.pop("AQUA_ANATOMICAL_CHEEK_PATH",None)
            if opts.with_anatomical_reading_page:os.environ["AQUA_VERIFY_MATURE_READING_PAGE"]="1"
            else:os.environ.pop("AQUA_VERIFY_MATURE_READING_PAGE",None)
            if opts.with_anatomical_passive_path:os.environ["AQUA_ANATOMICAL_PASSIVE_PATH"]="1"
            else:os.environ.pop("AQUA_ANATOMICAL_PASSIVE_PATH",None)
            if opts.with_q_courtesy:os.environ["AQUA_VERIFY_Q_COURTESY"]="1"
            else:os.environ.pop("AQUA_VERIFY_Q_COURTESY",None)
            if opts.with_q_affection:os.environ["AQUA_VERIFY_Q_AFFECTION"]="1"
            else:os.environ.pop("AQUA_VERIFY_Q_AFFECTION",None)
            if opts.with_anatomical_passive_diagnostic:os.environ["AQUA_ANATOMICAL_PASSIVE_DIAGNOSTIC"]="1"
            else:os.environ.pop("AQUA_ANATOMICAL_PASSIVE_DIAGNOSTIC",None)
            if opts.with_anatomical_passive_browser_input:os.environ["AQUA_ANATOMICAL_PASSIVE_BROWSER"]="1"
            else:os.environ.pop("AQUA_ANATOMICAL_PASSIVE_BROWSER",None)
            if opts.system_renderer: os.environ.pop('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS',None)
            else: os.environ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']='--use-angle=swiftshader --enable-unsafe-swiftshader'
            if opts.short_recording: os.environ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']+=' --autoplay-policy=no-user-gesture-required'
            r,w = os.pipe()
            os.set_inheritable(w,True)
            os.set_inheritable(null.fileno(),True)
            output = msvcrt.get_osfhandle(w)
            startup = Startup(cb=C.sizeof(Startup),desktop=name,flags=0x100|0x80,
                              stdin=msvcrt.get_osfhandle(null.fileno()),stdout=output,stderr=output)
            child = Process()
            if opts.test_package_resource or opts.test_package_idle_profile:
                from job_scope import ResourceJob,summarize_window
                resource_job=ResourceJob()
            try:
                checked(launch(str(exe),C.create_unicode_buffer(f'"{exe}" {flag}'),
                    None,None,True,0x08000000|(4 if resource_job else 0),None,str(ROOT),C.byref(startup),C.byref(child)), 'start private host')
                if resource_job:resource_job.adopt_suspended(child.process,child.thread)
            except BaseException:
                if resource_job and child.process:
                    terminate(child.process,1);close(child.process);close(child.thread)
                os.close(r)
                raise
            finally:
                os.close(w)
            close(child.thread)
            home_seen=threading.Event()
            memory_report=[]
            lean_seen=threading.Event()
            recording_seen=threading.Event()
            ledge_seen=threading.Event()
            cadence_report=[];pose_replay=[]
            resource_samples={};resource_lock=threading.Lock();resource_active=[None];resource_stop=threading.Event();resource_errors=[];resource_report=[];texture_report=[]
            def sample_resources():
                while not resource_stop.wait(1):
                    with resource_lock:
                        name=resource_active[0]
                        if name:
                            try:resource_samples[name].append(resource_job.snapshot())
                            except Exception as ex:resource_errors.append(str(ex));return
            sampler=threading.Thread(target=sample_resources,daemon=True)
            if resource_job:sampler.start()
            def report():
                with os.fdopen(r,'rb') as source:
                    for line in source:
                        text=line.decode('utf-8','replace').rstrip()
                        if resource_job and text.startswith('AQUA_RESOURCE_MARKER '):
                            mark=text.split(' ',1)[1]
                            try:
                                with resource_lock:
                                    op,name=mark.split('-',1)
                                    if name not in (('qoff','qon','mon','moff') if opts.with_cranial_cost else ('a','b','a2')):raise ValueError('invalid marker')
                                    # Existing native visible marker, reused exactly once
                                    # after the painted package's Q A/B/A has completed.
                                    if opts.expect_rear_hair_idle_trial and name=='a':
                                        if op=='begin' and resource_active[0] is None and set(resource_samples)=={'a','b','a2'}:name='mature'
                                        elif op=='end' and resource_active[0]=='mature':name='mature'
                                    if op=='begin' and resource_active[0] is None and name not in resource_samples:
                                        resource_samples[name]=[resource_job.snapshot()];resource_active[0]=name
                                    elif op=='end' and resource_active[0]==name:
                                        resource_samples[name].append(resource_job.snapshot());resource_active[0]=None
                                    else:raise ValueError('unexpected phase marker')
                            except Exception as ex:resource_errors.append(str(ex))
                        if opts.test_package_texture_pixels and text.startswith(('desktop verification true {','desktop verification false {')):
                            try:texture_report.append(json.loads(text.split(' ',3)[3]))
                            except ValueError:pass
                        if resource_job and (text.startswith('desktop verification true {') or (opts.with_idle_lifecycle or opts.with_idle_activity or opts.with_awake_sit or opts.with_cranial_cost or opts.test_package_idle_profile) and text.startswith('desktop verification false ')):
                            try:resource_report.append(json.loads(text.split(' ',3)[3]))
                            except ValueError as ex:
                                if opts.with_idle_lifecycle or opts.with_idle_activity or opts.with_awake_sit or opts.with_cranial_cost or opts.test_package_idle_profile:resource_report.append({'passed':False,'error':text.split(' ',3)[3],'rows':[]})
                                else:resource_errors.append(str(ex))
                        if (opts.memory_edit or opts.test_package_memory_edit) and text.startswith(('desktop verification true ','desktop verification false ')):
                            try:memory_report.append(json.loads(text.split(' ',3)[3]))
                            except ValueError:memory_report.append({'passed':False,'error':text})
                        if 'desktop verification true' in text and '"homeEntry":true' in text: home_seen.set()
                        if opts.bubble_lean and text.startswith('desktop verification true {'):
                            try:
                                v=json.loads(text.split(' ',3)[3])['leanGeometry'];top=v['top']
                                if len(top)==3 and all(isinstance(t,(int,float)) for t in top) and top[1]-top[0]>=16 and v['geometryOnly'] is True and v['physicalContact'] is False and v['explicitAttempts']==5 and v['consumed']==2 and v['activeFreshSamples']==3 and v['oldEndInert'] is True and v['unreachableDefault']==1 and all(v[k]==0 for k in ('automatic','repeated','afterMove','afterExpiry','afterStop')):lean_seen.set()
                            except (ValueError,KeyError,TypeError):pass
                        if opts.short_recording and text.startswith('desktop verification true {'):
                            try:
                                receipt=json.loads(text.split(' ',3)[3]);m=receipt['measurements']
                                if receipt['scope'].startswith('private real WebView2 synthetic MediaStream') and {tuple(v['viewport']) for v in m}=={(310,154),(380,480)} and len(m)==2 and all(1600<=v['samples']<=192000 and .04<v['rms']<.3 and 390<v['frequency']<490 for v in m) and receipt['timeout'] and receipt['cancel'] and receipt['tabChange'] and receipt['preSendTurns']==0 and not any(receipt[k] for k in ('networkBackend','physicalInput','physicalOutput')): recording_seen.set()
                            except (ValueError,KeyError,TypeError): pass
                        if opts.ledge_cadence and text.startswith(('desktop verification true {','desktop verification false {')):
                            try:
                                v=json.loads(text.split(' ',3)[3]);
                                if opts.surface_flow:
                                    tr=(v.get('forearmFlow') or {}).pop('poseTrace',None)
                                    if tr:pose_replay.append(tr)
                                    text=text.split(' {',1)[0]+' '+json.dumps(v,ensure_ascii=False,separators=(',',':'))
                                if opts.own_bubble_flow and v.get('scope')=='private native actual own conversation bubble' and v.get('geometrySource')=='explicitly selected chat HWND only' and v.get('surfaceModel')==PREVIEW_MODEL and v.get('adapter'):cadence_report.append(v)
                                elif not opts.own_bubble_flow and v.get('scope')=='private native single-view cadence only' and v.get('form')=='chibi' and v.get('geometrySource')=='owned HWND' and v.get('skinReceipt') is False and v['runtimeMs']>=6400 and v['paintProofPixels']>50 and v['nativeGeometryMs']['n']>=3 and isinstance(v.get('adapter'),str) and v['adapter'] and v['moved']==v['repeat']=='released' and v['destroyed'] is True: cadence_report.append(v)
                            except (ValueError,KeyError,TypeError): pass
                        if opts.support and text.startswith('desktop verification true {'):
                            try:
                                if verified_ledge_report(json.loads(text.split(' ', 3)[3])): ledge_seen.set()
                            except (ValueError, KeyError, TypeError): pass
                        if opts.expect_mature_floor_rest and resource_report and text.startswith(('desktop verification true {','desktop verification false {')):
                            # The complete typed receipt and palettes are retained in report.json.
                            floor_receipt=resource_report[-1];tail=floor_receipt.get('tailContinuity') or {}
                            print('Native floor capture:',floor_receipt.get('passed'),'tail:',tail.get('passed'),'reason:',str(tail.get('error') or floor_receipt.get('error') or '')[:250],flush=True)
                        else:
                            print(text,flush=True)
            reader=threading.Thread(target=report,daemon=True)
            reader.start()
            try:
                # Contact renders multi-angle occlusion/deformation controls on two full skins in software WebGL;
                # this is the whole diagnostic budget, not the allowed latency of an individual input.
                budget_ms=95000 if opts.with_walk_read_handoff else 400000 if opts.expect_dual_idle_profile else 320000 if opts.expect_rear_hair_idle_trial else 260000 if opts.with_cranial_cost else 300000 if opts.with_anatomical_touch else 480000 if opts.with_idle_lifecycle else 150000 if opts.with_idle_activity else 300000 if opts.test_package_texture_pixels else 260000 if opts.test_package_idle_profile else 220000 if opts.test_package_resource else 180000 if opts.surface_flow else 330000 if opts.with_own_hand_journey else 310000 if opts.self_play else 240000 if opts.contact or opts.leaf_hold or opts.gestures or opts.test_package_body or opts.test_package_editor or opts.test_package_desk else 90000
                if wait(child.process,budget_ms)!=0:
                    checked(terminate(child.process,124),'stop timed-out verification host')
                    wait(child.process,3000)
                    raise RuntimeError('private desktop verification timed out')
                result=D()
                checked(exitcode(child.process,C.byref(result)),'read verification exit status')
                reader.join(1)
                if resource_job and opts.with_cranial_cost:
                    resource_stop.set();sampler.join(2)
                    report=resource_report[0] if len(resource_report)==1 else {}
                    expected=['qoff','qon','mon','moff']
                    rows=report.get('windows',[])
                    job_windows={}
                    for name, samples in resource_samples.items():
                        try:job_windows[name]=summarize_window(samples)
                        except (ValueError,IndexError) as error:job_windows[name]={'error':str(error)}
                    good=(result.value==0 and report.get('passed') is True and report.get('cranialCost') is True
                          and [r['name'] for r in rows]==expected and set(job_windows)==set(expected) and not resource_errors and resource_active[0] is None)
                    for row in rows:
                        summary=job_windows.get(row['name'],{})
                        row['resource']=summary
                        good=good and ('wallSeconds' in summary and summary['activeProcesses'][0]>=2
                            and abs(summary['wallSeconds']-row['elapsedMs']/1000)<1
                            and abs(row['bodyElapsedMs']-row['elapsedMs'])<1000
                            and row['cranial']==row['name'].endswith('on')
                            and row['counts']['draws']>0 and row['counts']['nonIdlePolls']==0 and row['counts']['paired']==0)
                    if good:
                        for a,b in zip(rows[::2],rows[1::2]):
                            good=good and a['epoch']==b['epoch'] and a['form']==b['form'] and a['raster']==b['raster'] and a['textures']==b['textures']
                    report.update({'passed':bool(good),'hostPid':int(child.pid),'exitCode':result.value,'resourceErrors':resource_errors,'jobWindows':job_windows,'physicalInput':False,'screenFPS':None,
                      'cpuScope':'actual private process job (host + WebView2 descendants), 100% = one logical core, includes exited children',
                      'memoryScope':'member private commit and sums of member working set; private resident when EX2 supported',
                      'limitations':'Non-input Windows desktop; background DWM/WebView2 cadence can differ from foreground. Natural idle life clock remains live. No GPU power or Jetson measurements.'})
                    out=ROOT/'.local/reviews/body-region-touch/cranial-cost'
                    out.mkdir(parents=True,exist_ok=True)
                    (out/('native-resource.json' if good else 'native-resource-rejected.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    if not good:raise RuntimeError('Incomplete paired cranial ResourceJob witness; see '+str(out))
                elif resource_job and opts.with_awake_sit:
                    resource_stop.set();sampler.join(2)
                    report=resource_report[0] if len(resource_report)==1 else {}
                    report['jobWindows']={}
                    for name, samples in resource_samples.items():
                        try:report['jobWindows'][name]=summarize_window(samples)
                        except (ValueError,IndexError) as error:report['jobWindows'][name]={'error':str(error)}
                    rows=report.get('rows',[]);sheet=Path(profile)/'awake-sit-sheet.png'
                    good=result.value==0 and report.get('passed') is True and report.get('awakeSit') is True and [r['form'] for r in rows]==['chibi','mature'] and all(r['actualSit']==r['total'] and r['peaks']>=4 and r['open']/r['total']>.85 and r['touch']['accepted']==1 and r['wakeByBodyTap']['receipts']==1 and r['wakeByBodyTap']['posture']=='idle' and r['wakeByBodyTap']['blink']<.07 and (r['paired']>0 if floor_pair and idle_expected else r['paired']==0) for r in rows) and not resource_errors and resource_active[0] is None and set(report['jobWindows'])=={'a','a2'} and all('error' not in w for w in report['jobWindows'].values()) and sheet.is_file() and len(report.get('witnesses',[]))==16
                    if floor_pair:
                        build=json.loads((exe.parent/'.aqua-preview.json').read_text(encoding='utf-8-sig'))
                        report['candidateBuild']={'version':build['version'],'id':build['buildId']}
                        report['rateSetting']=opts.test_package_idle_profile
                        report['expectedMatureSha']=expected_mature_sha
                        good=good and report.get('floorCadence') is True and report.get('reductionExpected') is idle_expected
                        for row,marker in zip(rows,('a','a2')):
                            c=row.get('cadence') or {};j=report['jobWindows'].get(marker) or {};tap=row.get('touch') or {}
                            good=bool(good and c.get('sameModel') is True and c.get('epoch',0)>0 and c.get('allHeld') is True and c.get('breathRange',0)>.01
                                and abs(c.get('bodyElapsedMs',-10000)-row['elapsedMs'])<1000 and abs(1000*j.get('wallSeconds',-10)-row['elapsedMs'])<1000
                                and (j.get('activeProcesses') or [0])[0]>=2 and tap.get('firstSubmitMs') is not None and tap.get('firstAcceptedSubmitMs') is not None
                                and (not idle_expected or (tap.get('startedReduced') is True and tap.get('resumed') is True and tap.get('busyDrawPaired') is False)))
                    if opts.expect_mature_floor_rest:
                        # Python reads what the real application selected and drew. It grants no profile.
                        m=next((r for r in rows if r.get('form')=='mature'),{})
                        binding=m.get('matureFloorRest') or {}
                        ws={w.get('label'):w.get('floor') or {} for w in report.get('witnesses',[]) if w.get('form')=='mature'}
                        occupied=('sit open','sit blink','sit reopen','wake sit','touch return')
                        actual_floor=all(ws.get(k,{}).get('marked') is True and ws[k].get('anchors') is True and ws[k].get('submitted',{}).get('seat')==0 for k in occupied)
                        nap,read,stand=(ws.get(k,{}) for k in ('nap','read','stand'))
                        handoffs=nap.get('marked') is True and nap.get('held') is True and nap.get('anchors') is True and nap.get('submitted')=={'seat':0,'book':0} and read.get('marked') is False and read.get('submitted',{}).get('seat')==0 and read.get('submitted',{}).get('book',0)>0 and stand.get('marked') is False and stand.get('submitted')=={'seat':0,'book':0}
                        tail_sheet=Path(profile)/'mature-floor-tail.png'
                        if not floor_pair:
                            try:
                                from mature_floor_tail_report import review_tail_palettes
                                report['tailContinuityOffline']=review_tail_palettes(exe.parent/'models'/'mature.glb',report.get('tailContinuity') or {},expected_model=expected_mature_sha)
                            except (ValueError,KeyError,TypeError,ImportError,OSError) as error:
                                report['tailContinuityOffline']={'passed':False,'error':str(error)}
                            good=good and report['tailContinuityOffline'].get('passed') is True and tail_sheet.is_file() and tail_sheet.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
                        good=good and binding.get('bound') is True and binding.get('modelSha256')==expected_mature_sha and binding.get('chartSha256')=='7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59' and binding.get('maxUploadedVertexCount',0)>0 and actual_floor and handoffs
                    report.update({'passed':good,'hostPid':int(child.pid),'exitCode':result.value,'resourceErrors':resource_errors,'physicalInput':False,'screenFPS':None})
                    out=runtime/f'awake-sit-{int(child.pid)}';out.mkdir(exist_ok=False)
                    if sheet.is_file():shutil.copyfile(sheet,out/sheet.name)
                    if opts.expect_mature_floor_rest and tail_sheet.is_file():shutil.copyfile(tail_sheet,out/tail_sheet.name)
                    (out/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    if not good:raise RuntimeError('Incomplete awake sit witness; see '+str(out))
                elif resource_job and opts.with_walk_read_handoff:
                    resource_stop.set();sampler.join(2)
                    report=resource_report[0] if len(resource_report)==1 else {}
                    held=report.get('held') or {};request=report.get('request') or {};rest=report.get('restored') or {}
                    edge=held.get('releaseEdge') or {};dt=edge.get('dt',0);wrist=edge.get('wristsMm',[])
                    good=(result.value==0 and report.get('passed') is True and report.get('walkReadHandoff') is True
                        and 0<dt<=50 and edge.get('remaining',1)<.03 and len(wrist)==2 and max(wrist)<=5+.45*dt
                        and .30<=request.get('fraction',-1)<=.75 and request.get('s',{}).get('owner') is True and request.get('s',{}).get('layout',0)>.50
                        and held.get('steps',0)>0 and held.get('draws',0)>0 and held.get('heldDraws',0)>=4 and held.get('midSamples',0)>=3
                        and len(held.get('movingMid',[]))==2 and min(held['movingMid'])>=2 and held.get('fullBook',{}).get('book')==11
                        and held.get('fullBook',{}).get('owner') is False and held.get('fullBook',{}).get('feet') is True
                        and rest.get('pose',{}).get('book')==0 and rest.get('pose',{}).get('owner') is False and rest.get('pose',{}).get('feet') is True and rest.get('admission',{}).get('pointer') is False
                        and rest.get('life')=='idle' and rest.get('grant',0)>rest.get('previousGrant',0) and rest.get('restDrift',1)<=.004
                        and (rest.get('admission',{}).get('pointerAt') or -1)>=rest.get('restAt',float('inf')) and not resource_errors and not resource_samples)
                    report.update({'passed':bool(good),'hostPid':int(child.pid),'exitCode':result.value,'resourceErrors':resource_errors,'physicalInput':False,'screenFPS':None})
                    path=runtime/('desktop-walk-read-handoff.json' if good else 'desktop-walk-read-handoff-rejected.json')
                    path.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    if not good:raise RuntimeError('Incomplete native walk-to-book witness; see '+str(path))
                elif resource_job and opts.with_idle_activity:
                    resource_stop.set();sampler.join(2)
                    report=resource_report[0] if len(resource_report)==1 else {}
                    names={r.get('name') for r in report.get('rows',[])}
                    required={'idle initially qualified','read keeps full cadence','held visible book across full cadence',
                              'stand restores cadence','owner map ground travel at full cadence','fresh quiet after measured ground arrival'}
                    read=report.get('activeRead') or {}
                    book_before=read.get('bookBefore') or {};book_after=read.get('bookAfter') or {}
                    read_ok=read.get('draws',0)>0 and read.get('bodySteps',0)>0 and read.get('paired')==0 and book_before.get('aboveSupport',0)>0 and book_after.get('aboveSupport',0)>0 and book_before.get('soles',{}).get('valid') is True and book_after.get('soles',{}).get('valid') is True and book_after.get('bodyTimestamp',0)>book_before.get('bodyTimestamp',0)
                    travel=report.get('activeTravel') or {};arrival=travel.get('arrival') or {};restored=travel.get('restoredAdmission') or {}
                    at=arrival.get('at',[]);target=travel.get('target',[])
                    travel_ok=(len(at)==len(target)==2 and target[1]==1 and sum((a-b)**2 for a,b in zip(at,target))<.025**2
                               and travel.get('maxDisplacement',0)>.1 and travel.get('groundMotionSamples',0)>0 and travel.get('awayMotionSamples',0)>=2
                               and travel.get('draws',0)>0 and travel.get('bodySteps',0)>0 and travel.get('paired')==0
                               and restored.get('pointer') is False and (restored.get('quietAt') or -1)>=travel.get('requiredAfterMs',float('inf'))
                               and (restored.get('pointerAt') or -1)>=travel.get('requiredAfterMs',float('inf')))
                    good=result.value==0 and report.get('passed') is True and report.get('idleActivity') is True and names==required and not resource_errors and not resource_samples and read_ok and travel_ok
                    report.update({'passed':good,'hostPid':int(child.pid),'exitCode':result.value})
                    (runtime/('desktop-idle-activity.json' if good else 'desktop-idle-activity-rejected.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    if not good:raise RuntimeError('Incomplete private idle activity proof')
                elif resource_job and opts.with_idle_lifecycle:
                    resource_stop.set();sampler.join(2)
                    report=resource_report[0] if len(resource_report)==1 else {}
                    rows=report.get('rows',[])
                    names={r.get('name') for r in rows}
                    required={'idle initially qualified','expired away sample','fresh away after lost sample','unknown pointer','known-away restores cadence','real chat opened','Escape destroyed own bubble','reopened chat','X destroyed own bubble','rapid close reopen','close after reopen restores cadence','tray restore with hidden bubble','tray retained hidden bubble','retained bubble closed','read keeps full cadence','stand restores cadence','Mature never reduced','Q restores after form switch'}
                    edge=report.get('edgeConsent') or {};read=report.get('activeRead') or {}
                    sessions=edge.get('sessions',[])
                    edge_ok=len(sessions)==3 and sessions[0]<sessions[1]<sessions[2] and 299000<=edge.get('expiryMs',0)<=315000 and edge.get('expiryDraws',0)>0 and edge.get('expiryBodySteps',0)>0 and edge.get('expiryPaired')==0 and all(edge.get(k) is True for k in ('oldSampleRejectedAfterStop','oldSampleRejectedAfterExpiry','destroyedGrantRevoked','freshPostCloseEvidence')) and all(edge.get(k,{}).get('draws',0)>0 and edge.get(k,{}).get('bodySteps',0)>0 and edge.get(k,{}).get('paired')==0 for k in ('granted','stopped','expired','unknown'))
                    read_ok=read.get('draws',0)>0 and read.get('bodySteps',0)>0 and read.get('paired')==0
                    good=result.value==0 and report.get('passed') is True and report.get('idleLifecycle') is True and names==required and not resource_errors and not resource_samples and edge_ok and read_ok
                    report.update({'passed':good,'hostPid':int(child.pid),'exitCode':result.value})
                    (runtime/('desktop-idle-lifecycle.json' if good else 'desktop-idle-lifecycle-rejected.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    if not good:raise RuntimeError('Incomplete private idle lifecycle proof')
                elif resource_job:
                    resource_stop.set();sampler.join(2)
                    expected_windows=['a','b','a2']+(['mature'] if opts.expect_rear_hair_idle_trial else [])
                    if result.value or len(resource_report)!=1 or resource_errors or set(resource_samples)!=set(expected_windows) or resource_active[0] is not None:
                        # Separate diagnostic file: retain completed native marker windows without promoting a failed application check.
                        partial={}
                        for k,rows in resource_samples.items():
                            try:partial[k]=summarize_window(rows)
                            except (ValueError,IndexError) as err:partial[k]={'samples':len(rows),'reason':str(err)}
                        rejected_name=(f'{idle_file}-rejected.json' if opts.test_package_idle_profile else 'desktop-idle-sampled-textures-rejected.json' if opts.with_sampled_textures else 'desktop-idle-30hz-rejected.json' if opts.with_idle_30hz else 'desktop-idle-rejected.json')
                        (runtime/rejected_name).write_text(json.dumps({'passed':False,'exitCode':result.value,'phase':resource_active[0],'errors':resource_errors,'jobWindows':partial,'reported':resource_report if opts.test_package_idle_profile else []},indent=2),encoding='utf-8')
                        raise RuntimeError('Incomplete private idle resource proof: '+str(resource_errors))
                    report=resource_report[0];windows=report['windows']
                    if [x['name'] for x in windows]!=expected_windows or report['form']!='chibi':raise RuntimeError('Wrong actual resource windows')
                    for w in windows:
                        body_elapsed=w.get('bodyElapsedMs')
                        if not isinstance(body_elapsed,(float,int)) or body_elapsed<0 or (abs(body_elapsed-w['elapsedMs'])>1000 if w['visible'] else body_elapsed!=0):raise RuntimeError('Measured body clock differs from its 31s visible interval by over 1s, or advanced while hidden')
                        samples=resource_samples[w['name']];summary=summarize_window(samples)
                        if abs(summary['wallSeconds']-w['elapsedMs']/1000)>1:raise RuntimeError('Host and sampler phase durations differ')
                        if summary['activeProcesses'][0]<2:raise RuntimeError('WebView child tree absent from job')
                        w['resource']=summary;w['samples']=samples
                    report['hostPid']=int(child.pid)
                    report['cpuScope']='job user + kernel CPU; 100% = one logical core; includes departed children';report['memoryScope']='sum private commit of actual job members; summed working sets may double-count shared pages; EX2 private working sets count only private resident pages when supported';report['physicalInput']=False;report['screenFPS']=None
                    report['limitations']='Non-input Windows desktop; DWM/WebView background cadence can differ from foreground. No GPU whole-device metrics or Jetson inference.'
                    if bool(report.get('resourceIdle30'))!=opts.with_idle_30hz or bool(report.get('resourceSampledTextures'))!=opts.with_sampled_textures:raise RuntimeError('wrong isolated resource option')
                    u=report.get('textureUploadInfo') or {}
                    if opts.test_package_idle_profile:
                        # These are ordinary sampled textures, not the old resource-all trial.
                        ui=report.get('uiObserver') or {}
                        touch=report.get('idleTouch') or {}
                        good=(report.get('idlePackageObserver') is True and report.get('ordinaryIdleProfile') is idle_expected
                            and ui.get('policyEnabled') is idle_expected and ui.get('modelBound') is idle_expected
                            and report.get('idleProfile')==((HEEL_IDLE_PROFILE if opts.expect_mature_heel_support else 'qm-quiet-30hz-mature-rounded' if opts.expect_rounded_dual_idle_profile else 'qm-quiet-30hz' if opts.expect_dual_idle_profile else 'q-quiet-30hz') if idle_expected else None)
                            and u.get('policy')=='sampled' and u.get('failedUploads')==0 and u.get('completedUploads')==u.get('uniqueUploads')
                            and u.get('selectedSlots')==u.get('sampledSlots') and u.get('selectedSlots',0)>0
                            and touch.get('receipts')==1 and touch.get('accepted')==1 and touch.get('feedback',0)>0
                            and all(ui.get(k,{}).get('draws',0)>0 and ui.get(k,{}).get('steps',0)>0 and ui.get(k,{}).get('paired')==0 for k in (('chat','read') if opts.expect_dual_idle_profile and idle_expected else ('chat','read','mature'))))
                        if opts.expect_dual_idle_profile and idle_expected:
                            m=ui.get('mature') or {};touch_m=ui.get('matureTouch') or {};travel=ui.get('matureTravel') or {}
                            arrival=travel.get('arrival') or {};at=arrival.get('at',[]);target=travel.get('target',[])
                            fresh=travel.get('restoredAdmission') or {};after=travel.get('requiredAfterMs',float('inf'))
                            good=good and (m.get('draws',0)>0 and m.get('paired',0)>0 and m.get('skips',0)>0
                                and m.get('open',0)>0 and m.get('closed',0)>0 and m.get('breathRange',0)>.35 and m.get('mixed')==0
                                and abs(m.get('bodyElapsedMs',0)-m.get('elapsedMs',10000))<1000
                                and all(ui.get(k,{}).get('draws',0)>0 and ui.get(k,{}).get('paired')==0 for k in ('matureExpired','matureChat'))
                                and touch_m.get('accepted')==1 and touch_m.get('receipts')==1 and touch_m.get('feedback',0)>0
                                and touch_m.get('first',{}).get('wasReduced') is True
                                and all(0<=touch_m.get(k,{}).get('rafOffset',999)<=1 for k in ('first','press','reflect','native'))
                                and len(at)==len(target)==2 and sum((a-b)**2 for a,b in zip(at,target))<.025**2
                                and travel.get('maxDisplacement',0)>.1 and travel.get('awayMotionSamples',0)>=2 and travel.get('paired')==0
                                and fresh.get('pointer') is False and (fresh.get('pointerAt') or -1)>=after and (fresh.get('quietAt') or -1)>=after)
                        elif opts.expect_dual_idle_profile:
                            good=good and not any(k in ui for k in ('matureTravel','matureExpired','matureChat'))
                        if opts.expect_rear_hair_idle_trial:
                            m=ui.get('mature') or {}
                            good=good and (m.get('draws',0)>0 and m.get('steps',0)>0 and m.get('open',0)>0 and m.get('closed',0)>0
                                and m.get('mixed')==0 and m.get('breathRange',0)>.35 and abs(m.get('bodyElapsedMs',0)-m.get('elapsedMs',31000))<1000)
                        if opts.expect_dual_idle_profile:
                            q=[w.get('poseEvidence') or {} for w in windows if w['name'] in ('a','a2')]
                            m=windows[-1].get('poseEvidence') or {}
                            poses=q+[m]
                            good=good and all(p.get('draws',0)>0 and p.get('profileDraws')==p.get('draws') and p.get('mixed')==0
                                and p.get('bindingCount',0)==len(p.get('bindingNodes',[]))>0
                                and 0<=p.get('minRecords',-1)<=p.get('maxRecords',0)<=p.get('bindingCount',0)
                                and p.get('maxRecords',0)>0 and p.get('breathRange',0)>.35 and p.get('open',0)>0 and p.get('closed',0)>0 for p in poses)
                            good=good and all(p.get('form')=='chibi' and p.get('epoch')==q[0].get('epoch') and p.get('bindingNodes')==q[0].get('bindingNodes') for p in q) and m.get('form')=='mature' and m.get('epoch',0)>q[0].get('epoch',0)
                            for touch_receipt in (touch,ui.get('matureTouch') or {}):
                                first=touch_receipt.get('firstSubmitMs');accepted=touch_receipt.get('firstAcceptedSubmitMs')
                                good=good and touch_receipt.get('receipts')==1 and touch_receipt.get('accepted')==1 and touch_receipt.get('feedback',0)>0 and isinstance(first,(int,float)) and isinstance(accepted,(int,float)) and 0<=first<=250 and first<=accepted<=2000
                            # The two run reports contain the exact binding names
                            # and observed dynamic record ranges for comparison;
                            # this observer must not enable them to satisfy proof.
                        if idle_expected:
                            good=good and all(ui.get(k,{}).get('draws',0)>0 and ui.get(k,{}).get('paired')==0 for k in ('expired','bad')) and ui.get('recovered',{}).get('pointerAt',0)>0 and ui.get('returnQ',{}).get('pointer') is False
                        else:
                            good=good and all(w.get('paired')==0 and w.get('skips')==0 for w in windows) and ui.get('returnQ',{}).get('draws',0)>0
                        if opts.expect_rear_hair_idle_trial:
                            from rear_hair_review import receipt as rear_receipt, M, M_ROUNDED
                            try:
                                check=report['rearHairChecks']
                                expected_labels=['initial','a-begin','a-end','b-begin','b-end','a2-begin','a2-end','mature','returnQ']
                                if report.get('rearHairQuietIdleTrial') is not True or [x['label'] for x in check]!=expected_labels:raise RuntimeError('Incomplete combined paint windows')
                                actual=[rear_receipt(x['receipt'],'mature' if x['label']=='mature' else 'chibi','painted',mature_sha=expected_mature_sha if opts.expect_rounded_dual_idle_profile else M) for x in check]
                                initial=actual[0]['modelEpoch']
                                good=good and all(r['modelEpoch']==initial for r in actual[:7]) and initial<actual[-2]['modelEpoch']<actual[-1]['modelEpoch']
                            except (KeyError,TypeError,RuntimeError,IndexError) as err:
                                report['rearHairTrialError']=str(err);good=False
                        elif report.get('rearHairQuietIdleTrial'):good=False
                        if skin_idle:
                            try: finish_good=verify_skin_finish(report,windows,expected_mature_sha,runtime,idle_file);good=good and finish_good
                            except (KeyError,TypeError,ValueError,RuntimeError,OSError) as err:report['finishWitnessError']=str(err);good=False
                        report['passed']=bool(good);report['expectedProfile']=opts.test_package_idle_profile
                        if not good:
                            (runtime/f'{idle_file}-rejected.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                            raise RuntimeError('ordinary idle profile/UI receipt mismatch')
                    elif u.get('policy')!=('sampled' if opts.with_sampled_textures else 'all') or u.get('failedUploads')!=0 or u.get('completedUploads')!=u.get('uniqueUploads') or u.get('textureSlots')!=116 or u.get('sampledSlots')!=58 or u.get('selectedSlots')!=(58 if opts.with_sampled_textures else 116) or u.get('uniqueUploads')!=(58 if opts.with_sampled_textures else 116):raise RuntimeError('invalid actual resource texture receipt')
                    if opts.with_idle_30hz or idle_expected:
                        touch=report.get('idleTouch') or {}
                        if touch.get('receipts')!=1 or touch.get('accepted')!=1 or touch.get('feedback',0)<1 or touch.get('first',{}).get('reason')!='pointer-near' or touch.get('first',{}).get('wasReduced') is not True or any(touch.get(k,{}).get('rafOffset',999)>1 for k in ('first','press','reflect','native')) or any(w['paired']<=0 or not w['paired']<=w['steps']<=2*w['paired'] for w in windows if w['visible'] and (w['name']!='mature' or opts.expect_dual_idle_profile and idle_expected)):raise RuntimeError('missing real paired cadence or immediate body feedback')
                    (runtime/(f'{idle_file}.json' if opts.test_package_idle_profile else 'desktop-idle-sampled-textures.json' if opts.with_sampled_textures else 'desktop-idle-30hz-resources.json' if opts.with_idle_30hz else 'desktop-idle-resources.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                if opts.test_package_texture_pixels:
                    if len(texture_report)!=1:raise RuntimeError('Missing actual texture pixel report')
                    report=texture_report[0];report['hostPid']=int(child.pid)
                    dst=runtime/'desktop-texture-policy-pixels.json';dst.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
                    good=[f for f in report.get('forms',[]) if f.get('exactCounts') is True and len(f.get('pairs',[]))==4 and all(p['diff']['changed']==0 and p['diff']['maxDelta']==0 for p in f['pairs']) and f['uploads']['sampled']['uniqueUploads']<f['uploads']['all']['uniqueUploads']]
                    if result.value or report.get('passed') is not True or {f['form'] for f in good}!={'chibi','mature'}:raise RuntimeError('Texture policy pixel/receipt mismatch; actual negative report retained')
                if opts.short_recording and result.value==0 and not recording_seen.is_set():
                    raise RuntimeError('Private synthetic recording fixture did not complete.')
                if opts.ledge_cadence and (result.value==0 or (opts.surface_flow and cadence_report)):
                    if len(cadence_report)!=1: raise RuntimeError('Missing native cadence report and rendered original skin.')
                    dst=ROOT/'.local/reviews/runtime/ledge-support'
                    if opts.surface_preview_model:dst=dst/'preview'
                    if opts.own_bubble_flow:dst=dst/('conversation-egress' if opts.own_bubble_egress else 'conversation')
                    dst.mkdir(parents=True,exist_ok=True)
                    if opts.surface_pipe:
                        expected_model=PREVIEW_MODEL if opts.surface_preview_model else 'original-r18-flow'
                        if cadence_report[0].get('surfaceModel')!=expected_model:raise RuntimeError('Cadence report used the wrong certified Q source.')
                    if opts.surface_trace:
                        surf=cadence_report[0].get('drawnSurface') or {}
                        if not(surf.get('trackedPrimitives')==33 and surf.get('changedPrimitives',0)>0 and surf.get('surfaceLayers')==3 and surf.get('rejectedSupersededPose') and surf.get('subKeyCacheHeld')): raise RuntimeError('No live drawn morph and cache proof')
                    if opts.surface_pipe:
                        stage=cadence_report[0].get('candidateIsolation') or {}
                        if not(stage.get('visibleDifference')==0 and stage.get('positiveDifference',0)>50 and stage.get('restored')):raise RuntimeError('Undrawn pending endpoint was not isolated')
                        p=cadence_report[0].get('surfacePipe') or {}
                        if not opts.own_bubble_flow and not(p.get('surfaceModel')==expected_model and p.get('packets')==40 and p.get('matchingRenderedFrames')==40 and p.get('clear',0)>0 and p.get('badPrism') and p.get('extraShaderUnknown') and p.get('duplicateUnknown') and p.get('obsoleteRejected') and p.get('shifted')=='released' and p.get('contact') is False):raise RuntimeError('Missing live rendered skin/owned edge worker receipt')
                    if opts.surface_flow:
                        flow=cadence_report[0].get('forearmFlow') or {}
                        scope='actual conversation bubble Q dynamic flow' if opts.own_bubble_flow else 'native owned Q dynamic flow'
                        if flow.get('scope')!=scope or flow.get('surfaceModel')!=expected_model:raise RuntimeError('Missing two-phase report for the selected certified model')
                    name=('native-single-view-system' if opts.system_renderer else 'native-single-view')+('-flow.json' if opts.surface_flow else '-pipe.json' if opts.surface_pipe else '-surface.json' if opts.surface_trace else '.json')
                    if opts.own_bubble_flow:name='actual-conversation-egress.json' if opts.own_bubble_egress else 'actual-conversation-flow.json'
                    (dst/name).write_text(json.dumps(cadence_report[0],ensure_ascii=False,indent=2),encoding='utf-8')
                    if opts.surface_flow:
                        if not flow.get('passed') or result.value:raise RuntimeError('Native owned-ledge flow did not pass: '+str(flow.get('cause')))
                        if opts.own_bubble_egress:
                            held,aborted=flow['runs'];
                            if not(flow.get('openWindowEgress') and held.get('openDuringRetreat') and held.get('closedAfterIdle') and held.get('sweptFrames')==held.get('clearanceFrames')==held.get('afterReleaseFrames') and held.get('sweptFrames',0)>0 and held.get('clearanceScope')=='present' and aborted.get('clearanceScope')=='absent' and held.get('closed',{}).get('destroyed') and aborted.get('closed',{}).get('destroyed')):raise RuntimeError('Missing independently verified open-conversation sweep or closed interrupted control')
                        elif opts.own_bubble_flow:
                            held,aborted=flow['runs']
                            witness=flow.get('pixelWitness',{}); panels=witness.get('panels',[])
                            if [p.get('key') for p in panels]!=['center-before','center-held','center-after','center-settled','higher-before-close','higher-after-close'] or [p.get('edge') for p in panels]!=['edge','edge','absent','absent','edge','absent'] or [p.get('contact') for p in panels]!=[False,True,False,False,False,False]:raise RuntimeError('Missing matching actual-frame witness')
                            sheet=dst/'Aqua-bubble-forearm-witness.png'
                            if not sheet.is_file() or sheet.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n':raise RuntimeError('Missing native bubble forearm witness sheet')
                            if not(all(s['realExplicitSelection'] and s['naturalPlacement']=='unreachable' and s['closed']['destroyed'] and s['closed']['absent'] and not s['closed']['contact'] for s in (held,aborted)) and held['contact'] and held['moved']['phase']=='released' and held['moved']['edgeChanged'] and not held['moved']['contact'] and not aborted['contact'] and not aborted['interruptedAt']['far'] and aborted['interruption']=='close while reaching'):raise RuntimeError('Incomplete actual chat selection, native destruction or interrupted reach')
                        if len(pose_replay)!=1:raise RuntimeError('Missing accepted visible pose trace')
                        tr=pose_replay[0];rr=tr.get('runs',[])
                        if tr.get('form')!='chibi' or tr.get('surfaceModel')!=expected_model or len(rr)!=2 or [r.get('label') for r in rr]!=['center','higher-interrupted']:raise RuntimeError('Unexpected native replay')
                        for clip,sc in zip(rr,flow['runs']):
                            fs=clip['frames'];ids=[(f['ms'],f['frameId']) for f in fs]
                            if not (0<len(fs)<=1100 and len(fs)==sc['applied'] and all(a[0]<b[0] and a[1]<b[1] for a,b in zip(ids,ids[1:])) and all(f['present'] for f in fs if f['contact']) and any(f['contact'] for f in fs)==sc['contact'] and (fs[-1]['present']==bool(opts.own_bubble_egress and sc['label']=='center')) and fs[-1]['stage']=='idle'):raise RuntimeError('Visible trace disagrees with the observed receipts')
                        tr['receipt']=flow  # Keep the matching accepted receipt even if the next attempt stops early.
                        (dst/'accepted-poses.json').write_text(json.dumps(tr,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
                if opts.support and result.value == 0 and not ledge_seen.is_set():
                    raise RuntimeError('The two-form native sole and forearm target check did not run.')
                if opts.bubble_lean and result.value==0 and not lean_seen.is_set():
                    raise RuntimeError('Actual own-bubble lean geometry fixture did not complete.')
                if opts.memory_edit or opts.test_package_memory_edit:
                    report=memory_report[0] if len(memory_report)==1 else {'error':'missing/duplicate native result'}
                    keys=('createdAtSame','actualDestroyBeforeReopen','actualDestroyAfterReopen','cardReopened','draftSame','cancelled','ime','historySame')
                    valid=result.value==0 and report.get('memoryEdit') is True and report.get('passed') is True and report.get('cardCount')==1 and all(report.get(k) is True for k in keys)
                    receipts=report.get('budgetReceipts', [])
                    budget_ok=(report.get('budgetCardCount')==30 and report.get('budgetHistoryCount')==8 and
                               report.get('budgetArchivePreserved') is True and report.get('budgetDraftCleared') is True and
                               [r.get('count') for r in receipts]==[3,0,1,1] and
                               all(r.get('rendered') is True and 0<=r.get('memoryEstimate',-1)<=1024 and
                                   0<r.get('totalEstimate',0)<=4096 for r in receipts))
                    valid=valid and budget_ok
                    report.update({'passed':valid,'exitCode':result.value})
                    stem='memory-edit-native-packaged' if opts.test_package_memory_edit else 'memory-edit-native'
                    (runtime/(stem+('.json' if valid else '-rejected.json'))).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
                    if not valid:raise RuntimeError('Incomplete native memory edit/reopen: '+str(report.get('error')))
                if opts.home_entry and result.value==0 and not home_seen.is_set():
                    raise RuntimeError('private home entry was not exercised')
                if opts.test_package_desk:
                    slip=Path(profile)/'own-desk-result.json';receipt=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else None
                    if result.value or not receipt or receipt.get('passed') is not True:raise RuntimeError('Packaged own desk did not pass: '+str((receipt or {}).get('report','missing')))
                    if opts.with_mature_own_desk:
                        report=json.loads(receipt['report']);r=report['matureTrial'];complete,interrupted=r['phases'];draws=r['draws']
                        if not (r['side']=='R' and complete['ticket']>0 and interrupted['ticket']>complete['ticket'] and interrupted['modelEpoch']==complete['modelEpoch'] and interrupted['held'] is False and interrupted['wristTravelFraction']>=.25 and interrupted['wristTravelMm']>=.25*interrupted['forearmLengthMm'] and interrupted['touchReceipts']==1 and r['qMenuAvailable'] and r['finalRetired'] and report['windowUnchanged'] and report['chatUnchanged'] and not report['physicalOsInput'] and not report['fullMeshCertified']):raise RuntimeError('Missing private Mature ticket/interrupt/return evidence')
                        if complete['metrics']['heldSamples']<30 or any(row['metrics'][k]>1 for row in r['phases'] for k in ('feetDriftMm','footSkinDriftMm','nonWorkingArmDriftMm','heldWorkingArmDriftMm','heldOtherArmDriftMm','heldFootSkinDriftMm')) or len(draws)!=6 or [v['deskAttached'] for v in draws]!=[False,True,False,True,False,False] or any(v['foreground']<=0 for v in draws):raise RuntimeError('Missing actual Mature support/visible interruption evidence')
                        movie=verify_desk_video(profile,report)
                        dst=runtime/'own-desk'/'packaged-mature-trial';dst.mkdir(parents=True,exist_ok=True);shutil.copyfile(movie,dst/'Aqua-Mature-Own-Desk.mp4')
                        for name,magic in (('Aqua-own-desk-witness.png',b'\x89PNG\r\n\x1a\n'),('Aqua-own-desk-menu.bmp',b'BM')):
                            image=Path(profile)/name
                            if not image.is_file() or image.read_bytes()[:len(magic)]!=magic:raise RuntimeError('Missing actual trial canvas/menu evidence')
                            shutil.copyfile(image,dst/name)
                        (dst/'actual-native.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    elif opts.with_own_desk_reload:
                        report=json.loads(receipt['report']);r=report['reload'];old=r['old'];reclaim=r['reclaim'];draws=r['draws']
                        if not (r['actualNavigation']=='reload' and r['documentTimeOrigin']!=old['documentTimeOrigin'] and r['newModelEpoch']>old['modelEpoch'] and r['newTicket']>old['ticket'] and r['oldRetired'] and r['finalRetired'] and reclaim['oldTicket']==old['ticket'] and reclaim['oldModelEpoch']==old['modelEpoch'] and reclaim['newModelEpoch']==r['newModelEpoch'] and reclaim['attached'] is False and reclaim['accepted'] is True and not report['physicalOsInput']):raise RuntimeError('Missing exact native reload/retirement evidence')
                        if len(draws)!=3 or [v['deskAttached'] for v in draws]!=[False,True,False] or any(v['foreground']<=0 for v in draws):raise RuntimeError('Missing true post-reload bare/held/retired render evidence')
                        dst=runtime/'own-desk'/'packaged-reload';dst.mkdir(parents=True,exist_ok=True)
                        for name in ('Aqua-own-desk-sequence.png','Aqua-own-desk-witness.png'):
                            image=Path(profile)/name
                            if not image.is_file() or image.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n':raise RuntimeError('Missing real reload canvas capture')
                            shutil.copyfile(image,dst/name)
                        (dst/'actual-native.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    else:
                        report=json.loads(receipt['report']);rows=report['rows'];cases={r['case'] for r in rows};held=[r for r in rows if r['phase']=='held']
                        if not({'explicit remove','visible body touch','normal drag dispatch (no OS drag)','open chat','switch to Mature'}<=cases and len(held)==5 and all(r['visibleDesk'] and r['contactSampled'] and r['heldFrames']>=10 and r['feetDriftMm']<=1 for r in held) and report['windowUnchanged'] and report['chatUnchanged'] and not report['physicalOsInput'] and not report['fullMeshCertified']):raise RuntimeError('Missing actual desk acceptance/restart evidence')
                        if not opts.with_own_desk_chat:
                            receipts=report.get('sampledSwitches') or []
                            if opts.expect_rear_hair:
                                from rear_hair_review import verify_desk_switches, M, M_ROUNDED
                                verify_desk_switches(receipts,opts.expect_rear_hair,mature_sha=expected_mature_sha if opts.expect_rounded_desk_model else M)
                            expected={'chibi':((118,58) if opts.with_combined_q_desk_trial or opts.expect_combined_q_desk_package else (116,58)),'mature':(48,24)}
                            if {r.get('form') for r in receipts}!=set(expected) or any(r['policy']!='sampled' or r['failedUploads']!=0 or (r['textureSlots'],r['completedUploads'])!=expected[r['form']] or r['selectedSlots']!=r['uniqueUploads'] or r['uniqueUploads']!=r['completedUploads'] for r in receipts):raise RuntimeError('Desk form switch did not finish the sampled desktop material path for each actual model')
                        if opts.with_own_desk_chat:
                            flow=report.get('chatFlow') or {}
                            if flow.get('typedTurns')!=4 or flow.get('extraMessages')!=0 or flow.get('lateReturned')!=3 or not flow.get('newTicket',0)>flow.get('firstTicket',0)>0:raise RuntimeError('Missing native chat ticket and revoke chain')
                        if opts.with_combined_q_desk_trial or opts.expect_combined_q_desk_package:
                            a=report.get('combinedAdmission') or {};i=a.get('initial') or {};f=a.get('firstHeld') or {};m=a.get('mature') or {}
                            if not (a.get('source')==('trial' if opts.with_combined_q_desk_trial else 'package') and i.get('profile')=='q_combined_dual_arm' and i.get('model_epoch',0)>0 and f.get('phase')=='held' and f.get('id',0)>0 and f.get('model_epoch')==i['model_epoch'] and m.get('model_epoch',0)>i['model_epoch'] and 'profile' in m and m['profile'] is None):raise RuntimeError('Missing own native committed combined-Q profile, held ticket or Mature exclusion')
                        sheet=Path(profile)/'Aqua-own-desk-witness.png';menu=Path(profile)/'Aqua-own-desk-menu.bmp'
                        if not sheet.is_file() or sheet.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n' or not menu.is_file() or menu.read_bytes()[:2]!=b'BM':raise RuntimeError('Missing owned-window visual evidence')
                        seq=Path(profile)/'Aqua-own-desk-sequence.png';frames=report.get('sequenceFrames',[])
                        if not seq.is_file() or seq.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n' or not 5<=len(frames)<=6 or not {'idle','approach','held','egress'}<={f['phase'] for f in frames} or frames[-1]['phase']!='idle' or any(a['frameId']>=b['frameId'] or a['ms']>b['ms'] for a,b in zip(frames,frames[1:])):raise RuntimeError('Missing real first-action canvas sequence')
                        movie=verify_desk_video(profile,report)
                        dst=(Path(profile)/'verified-desk') if opts.transient_desk_evidence else runtime/'own-desk'/('packaged-combined-q' if opts.expect_combined_q_desk_package else 'packaged-combined-q-trial' if opts.with_combined_q_desk_trial else 'packaged-chat' if opts.with_own_desk_chat else 'packaged');dst.mkdir(parents=True,exist_ok=True);shutil.copyfile(movie,dst/movie.name);shutil.copyfile(sheet,dst/sheet.name);shutil.copyfile(menu,dst/menu.name);shutil.copyfile(seq,dst/seq.name)
                        sd=report.get('sideDiagnostic',{});side=Path(profile)/'Aqua-own-desk-side.png'
                        if sd.get('passed') is not True:raise RuntimeError('Missing same-pose side review: '+str(sd.get('reason','unknown')))
                        if not side.is_file() or side.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n' or len(sd.get('panels',[]))!=3 or any(not q['matchingPoseAndMorphs'] or q['sourceFrameId'] not in {f['frameId'] for f in frames} for q in sd['panels']):raise RuntimeError('Side diagnostic does not match actual front frame sources')
                        shutil.copyfile(side,dst/side.name)
                        (dst/'actual-native.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                        if opts.transient_desk_evidence:
                            summary={'scope':'same actual packaged desktop NPR material and own desk; private non-input WebView2','sampledSwitches':report['sampledSwitches'],'cases':sorted(cases),'held':[{k:row[k] for k in ('case','heldFrames','feetDriftMm','contactSampled')} for row in held],'windowUnchanged':report['windowUnchanged'],'chatUnchanged':report['chatUnchanged'],'sideDiagnosticPassed':sd['passed'],'recordedFrames':len(report['videoFrames']),'physicalOsInput':False}
                            (runtime/('desktop-combined-q-package-interaction.json' if opts.expect_combined_q_desk_package else 'desktop-texture-policy-interaction.json')).write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
                if opts.test_package_editor:
                    slip=Path(profile)/'editor-route-result.json'
                    receipt=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else None
                    if result.value or not receipt or receipt.get('passed') is not True:
                        raise RuntimeError('Packaged editor-route verification failed: '+str((receipt or {}).get('report','no own-window receipt'))[:1200])
                    if opts.with_held_drag_response:
                        verify_held_drag(json.loads(receipt['report']), Path(profile), runtime)
                        return result.value
                    report=json.loads(receipt['report']);verify_packaged_editor_report(report)
                    (runtime/'desktop-editor-routing.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
                    print('Verified both packaged forms: native opaque/blank/failure/timeout/late/recovery routing and 12 scale anchors.',flush=True)
                if opts.with_q_courtesy:
                    verify_q_courtesy(ROOT, profile, int(result.value), exe)
                elif opts.with_q_affection:
                    slip=Path(profile)/'anatomical-live-result.json'
                    saved=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else {}
                    try:report=json.loads(saved.get('report','null'))
                    except (TypeError,ValueError):report={'error':saved.get('report')}
                    if not isinstance(report,dict):report={'error':'No structured Q affection receipt'}
                    report['nativeExitCode']=int(result.value);report['nativePassed']=saved.get('passed',False)
                    dst=ROOT/'.local/reviews/contact-phrase/q-affection';dst.mkdir(parents=True,exist_ok=True)
                    witness=dst/'native-affection.json';image=Path(profile)/'Aqua-anatomical-live-chibi.png'
                    rows=report.get('results',[]);capture=report.get('capture') or {}
                    good=(result.value==0 and saved.get('passed') is True and report.get('qAffection') is True and report.get('inputMode')=='native-webview2-local-move' and report.get('buttonEvents')==0 and not report.get('issues')
                        and len(rows)==3 and {(r.get('affection',{}).get('side'),r.get('posture')) for r in rows}=={('L','idle'),('R','idle'),('L','read')}
                        and all(r.get('passed') and r.get('ledger') and r.get('rootMm',999)<=2 and r.get('counts',{}).get('passive')==1 and r.get('affection',{}).get('feet') and r.get('affection',{}).get('soles') and r['affection']['count']==(0 if r['posture']=='read' else 1) and (r['posture']=='read' or r['affection'].get('policy',{}).get('id')=='regional_contact' and isinstance(r['affection']['policy'].get('generation'),int)) for r in rows)
                        and image.is_file() and len(capture.get('frames',[]))>=12)
                    if image.is_file():shutil.copyfile(image,dst/'native-affection-frames.png')
                    report['passed']=bool(good);witness.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    if not good:raise RuntimeError('Actual Q affection / reading witness incomplete: '+str(witness))
                    print('Verified actual local native Q rub, one bounded phrase, read support and captured recovery.',flush=True)
                elif opts.with_anatomical_passive_diagnostic:
                    slip=Path(profile)/'anatomical-live-result.json'
                    saved=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else {}
                    try:report=json.loads(saved.get('report','null'))
                    except (TypeError,ValueError):report={'error':saved.get('report')}
                    if not isinstance(report,dict):report={'error':'No structured passive diagnostic'}
                    report['nativeExitCode']=int(result.value);report['nativePassed']=saved.get('passed',False)
                    dst=ROOT/'.local/reviews/body-region-touch/passive/native'
                    dst.mkdir(parents=True,exist_ok=True)
                    witness=dst/('browser-diagnostic.json' if opts.with_anatomical_passive_browser_input else 'diagnostic.json')
                    witness.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    expected='native-webview2-local-move' if opts.with_anatomical_passive_browser_input else 'native-owned-child'
                    if result.value or not saved.get('passed') or not report.get('diagnosticOnly') or report.get('inputMode')!=expected:raise RuntimeError('Passive diagnostic incomplete; evidence retained: '+str(witness))
                    print('Captured independent passive origin/probe/eligibility diagnostics (not semantic acceptance).',flush=True)
                elif opts.with_anatomical_passive_path:
                    slip=Path(profile)/'anatomical-live-result.json'
                    saved=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else {}
                    try:report=json.loads(saved.get('report','null'))
                    except (TypeError,ValueError):report={'error':saved.get('report')}
                    if not isinstance(report,dict):report={'error':'No structured passive live witness'}
                    report['nativeExitCode']=int(result.value);report['nativePassed']=saved.get('passed',False)
                    forms=('chibi','mature');rows=report.get('results',[])
                    images=[Path(profile)/f'Aqua-anatomical-live-{f}.png' for f in forms]
                    cases={'stationary-no-entry','blank-and-one-way','one-dwell','actual-stroke-bout','blocked-and-cancelled','reading-stroke-bout'}
                    expected='native-webview2-local-move' if opts.with_anatomical_passive_browser_input else 'native-owned-child'
                    win32=report.get('win32Controls',[])
                    verified=(result.value==0 and saved.get('passed') is True and report.get('inputMode')==expected
                        and (not opts.with_anatomical_passive_browser_input or len(win32)==2 and {x['form'] for x in win32}==set(forms) and all(x['passed'] and x['departures']>=2 and x['actualTrustedMoves']==2 and x['passiveAmount']==0 for x in win32))
                        and report.get('buttonEvents')==0 and not report.get('issues') and len(rows)==12
                        and {(x['form'],x['name']) for x in rows}=={(f,c) for f in forms for c in cases}
                        and all(x['passed'] and x['ledger'] and x['bookUnchanged'] for x in rows)
                        and all(i.is_file() and i.read_bytes()[:8]==bytes.fromhex('89504e470d0a1a0a') for i in images))
                    dst=ROOT/'.local/reviews/body-region-touch/passive/native'
                    if opts.with_anatomical_passive_browser_input:dst=dst/'browser'
                    if not verified:dst=dst/'rejected'
                    dst.mkdir(parents=True,exist_ok=True)
                    (dst/'actual-live.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    for sheet in images:
                        if sheet.is_file() and sheet.read_bytes()[:8]==bytes.fromhex('89504e470d0a1a0a'):shutil.copyfile(sheet,dst/sheet.name)
                    if not verified:raise RuntimeError('Native passive live gate failed; witness retained: '+str(dst/'actual-live.json'))
                    print('Verified both forms ordinary no-button passive attention, rub, permission and recovery.',flush=True)
                elif opts.with_anatomical_cheek_path:
                    verify_cheek(ROOT, profile, int(result.value))
                elif opts.with_anatomical_reading_page:
                    verify_reading_page(ROOT, profile, int(result.value),expected_profile=HEEL_WALK_PROFILE if opts.expect_mature_heel_support else "r18-contact-phase-mature-rounded")
                elif opts.with_anatomical_live_path:
                    slip=Path(profile)/'anatomical-live-result.json'
                    saved=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else {}
                    try:report=json.loads(saved.get('report','null'))
                    except (TypeError,ValueError):report={'error':saved.get('report')}
                    if not isinstance(report,dict):report={'error':'Ordinary anatomical RAF returned no structured report'}
                    report['nativeExitCode']=int(result.value);report['nativePassed']=saved.get('passed',False)
                    forms=('chibi','mature'); rows=report.get('cases',[]); head=report.get('headCases',[])
                    images=[Path(profile)/f'Aqua-anatomical-live-{f}.png' for f in forms]
                    verified=(result.value==0 and saved.get('passed') is True and report.get('inputMode')=='native-owned-child'
                        and not report.get('issues') and len(rows)==4 and report.get('draws',0)>0
                        and {(x['form'],x['posture']) for x in rows}=={(f,p) for f in forms for p in ('idle','read')}
                        and all(x['raw']['trusted'] and x['counts']['accepted']==1 and not x['fail'] and len(x['stages'])==4 for x in rows)
                        and len(head)==4 and {(x['form'],x['region']) for x in head}=={(f,p) for f in forms for p in ('face','fin')}
                        and all(x['trusted'] and not x['fail'] and x['ledger'] and x['bookUnchanged'] and
                            all(x['reading'].values()) and x['counts']['accepted']==1 and x['counts']['receipts']==1 and
                            not x['unexpectedCursorLook'] and x['side'] in ('L','R') and
                            x['firstDrawMs'] is not None and 0<=x['firstDrawMs']<=150 and x['firstDrawMs']<x['fullDrawMs'] for x in head)
                        and all(i.is_file() and i.read_bytes()[:8]==bytes.fromhex('89504e470d0a1a0a') for i in images))
                    if opts.expect_foot_anatomical:
                        feet=report.get('footCases',[])
                        marker=json.loads((exe.parent/'models'/'walking-profile.json').read_text(encoding='utf-8-sig'))
                        reads=[x for x in rows if x['posture']=='read']
                        verified=verified and report.get('verifiedReadProfile')==marker['profile'] and len(reads)==2 and all(
                            all(s.get('readingAnchor') is True for s in [x['calibration']['start'],x['calibration']['end'],*x['stages']]) for x in reads)
                        verified=verified and len(feet)==4 and {(x['form'],x['side']) for x in feet}=={(f,s) for f in forms for s in ('L','R')} and all(
                            x['trusted'] and x['ledger'] and not x['fail'] and x['counts']['accepted']==1 and x['counts']['receipts']==1 and
                            x['contactsStable'] and x['footPeakMm']>3 and x['oppositeMm']<=.5 and x['maxRoot']<=2 and x['timing']['ok'] for x in feet)
                    # Keep the original torso/sleeve witness and the last verified cranial
                    # result when a new run cannot establish the same measurement.
                    dst=ROOT/('.local/reviews/body-region-touch/foot/native' if opts.expect_foot_anatomical else '.local/reviews/body-region-touch/live/cranial-release')
                    if not verified:dst=dst/'rejected'
                    dst.mkdir(parents=True,exist_ok=True)
                    (dst/'actual-live.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    for sheet in images:
                        if sheet.is_file() and sheet.read_bytes()[:8]==bytes.fromhex('89504e470d0a1a0a'):shutil.copyfile(sheet,dst/sheet.name)
                    if not verified:raise RuntimeError('Ordinary anatomical RAF did not pass; actual evidence retained: '+str(dst/'actual-live.json'))
                    print('Verified four torso/sleeve and four early regional head responses'+(' and four actual sided foot responses' if opts.expect_foot_anatomical else '')+' in ordinary RAF.',flush=True)
                elif opts.with_anatomical_touch:
                    slip=Path(profile)/'anatomical-touch-result.json'
                    saved=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else None
                    dst=ROOT/'.local/reviews/body-region-touch/native';dst.mkdir(parents=True,exist_ok=True)
                    if saved is None:raise RuntimeError('Anatomical replay returned no receipt')
                    try:report=json.loads(saved['report'])
                    except (TypeError,ValueError):report={'error':saved.get('report')}
                    report['nativeExitCode']=int(result.value);report['nativePassed']=saved['passed']
                    (dst/'actual-native.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
                    for form in ('chibi','mature'):
                        sheet=Path(profile)/f'Aqua-anatomical-{form}.png'
                        if sheet.is_file() and sheet.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n':shutil.copyfile(sheet,dst/sheet.name)
                    if result.value or saved.get('passed') is not True or report.get('inputMode')!='native-owned-child' or report.get('issues'):
                        raise RuntimeError('Anatomical verification not complete; actual failure/coverage retained: '+str(dst/'actual-native.json'))
                    rows=report['rows']
                    for form in ('chibi','mature'):
                        selected=[r for r in rows if r.get('form')==form and r.get('posture')=='idle' and r.get('detail')]
                        names={r['name'] for r in selected}
                        mandatory={'ear-L','ear-R','face','hair','torso','arm-L','arm-R','foot-L','foot-R','leaf-L','leaf-R'}
                        assert mandatory<=names<=mandatory|{'hair-side'} and len(selected)==len(names),form
                        assert all(r['input']=={'down':True,'up':True} and r['counts']['accepted']==1 and not r['fail'] for r in selected),form
                        assert any(r.get('form')==form and r.get('name')=='reading sleeve/hand' and r['reading'] and not r['fail'] for r in rows),form
                        for name in ('blank','occluding book prop','short repeat native cooldown','right-ear then face mouse move','guarded repeated accepted'):
                            assert any(r.get('form')==form and r.get('name')==name and r.get('ok') for r in rows),(form,name)
                        assert (dst/f'Aqua-anatomical-{form}.png').is_file(),form
                    assert len(report['receipts'])==2 and all(x['rows']>0 and x['dpr']>0 for x in report['receipts'])
                    print('Verified actual isolated native child messages, trusted DOM events, depth-picked anatomical contacts and reaction controls.',flush=True)
                elif opts.test_package_body:
                    slip=Path(profile)/'body-touch-result.json'
                    receipt=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else None
                    if result.value or not receipt or receipt.get('passed') is not True:
                        raise RuntimeError('Packaged touch replay failed: '+str((receipt or {}).get('report','no verified receipt')))
                    body=json.loads(receipt['report'])['body']; rows=body['rows']
                    for form in ('chibi','mature'):
                        taps=[r for r in rows if r.get('form')==form and r.get('posture')=='read']
                        assert {r['side'] for r in taps}=={-1,1} and all(r['earlyHeadDeg']>2 and r['earlyFirstMs']<r['receiptMs'] and r['pulses']==r['received']==1 and r['handMm']<3 for r in taps),form
                    assert any(r.get('case')=='double' and r['chat']==1 and r['receipt']==0 and r['previewCleared'] for r in rows)
                    assert any(r.get('case')=='changed life' and r['receipt']==0 and r['previewCleared'] for r in rows)
                    sheet=Path(profile)/'Aqua-reading-touch-response.png'
                    if not sheet.is_file() or sheet.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n': raise RuntimeError('Missing paired native reading image')
                    dst=runtime/'body-directed-attention'/'packaged';dst.mkdir(parents=True,exist_ok=True)
                    shutil.copyfile(sheet,dst/sheet.name)
                    (dst/'actual-native.json').write_text(json.dumps(body,ensure_ascii=False,indent=2),encoding='utf-8')
                    print('Verified early two-sided native reading response and single/double/revision receipts in both packaged rigs.',flush=True)
                if opts.test_package_air_ball:
                    slip=Path(profile)/'air-ball-result.json'
                    receipt=json.loads(slip.read_text(encoding='utf-8')) if slip.is_file() else None
                    if result.value or not receipt or receipt.get('passed') is not True:
                        raise RuntimeError('Packaged hand-toy interaction failed: '+str((receipt or {}).get('report','no verified receipt')))
                    witness=json.loads(receipt['report'])
                    if opts.with_direct_hand_ball:
                        verify_ball_pointer(witness, runtime)
                        return result.value
                    marker=exe.parent/'models'/'walking-profile.json' if opts.package else None
                    marker_data=json.loads(marker.read_text(encoding='utf-8-sig')) if marker and marker.is_file() else {}
                    rounded_tail=marker_data.get('matureSha256')=={'r18-contact-phase-mature-rounded':M_ROUNDED,HEEL_WALK_PROFILE:M_HEEL}.get(marker_data.get('profile')) and marker_data.get('profile') in ('r18-contact-phase-mature-rounded',HEEL_WALK_PROFILE)
                    for form in ('chibi','mature'):
                        entries={r['case']:r for r in witness['rows'] if r.get('form')==form}
                        expected={'actual rendered touch','opposite visible hand','owner nudge','chat cancellation','expired display frame'}
                        if opts.with_own_hand_journey:
                            expected.add('spontaneous hand play after real walk')
                            own=entries['spontaneous hand play after real walk']
                            assert own['source']=='offline' and own['arrival']['outcome']=='arrived' and own['actualWindowTravel']>.04 and own['ownLease']>own['ownerLease'] and own['chatTurnsAdded']==0 and own['contact']['distance']<=own['contact']['radius']<own['contact']['previous'],form
                        assert set(entries)==expected,form
                        if opts.with_own_hand_journey:
                            for case in ('actual rendered touch','opposite visible hand','spontaneous hand play after real walk'):
                                a=entries[case].get('attention')
                                tail=(a or {}).get('tailRest') or {}
                                tail_ok=form!='mature' or not rounded_tail or tail.get('ok') is True and (tail.get('held') is True or case=='spontaneous hand play after real walk' and tail.get('handoff') is True)
                                if not a or not tail_ok or not all(a.get(k) for k in ('contactBound','directionObserved','followObserved','recovered','supportKept')):
                                    dst=runtime/'hand-play-initiative';dst.mkdir(parents=True,exist_ok=True)
                                    (dst/'air-ball-attention-rejected.json').write_text(json.dumps(witness,ensure_ascii=False,indent=2),encoding='utf-8')
                                    raise AssertionError((form,case,a))
                            assert any(entries[k]['attention']['firstHeadBeforeReach'] for k in ('actual rendered touch','opposite visible hand')),form
                            assert all(entries[k].get('attentionCleared') is True for k in ('owner nudge','chat cancellation','expired display frame')),form
                        hits=[entries[k]['evidence'] for k in ('actual rendered touch','opposite visible hand')]
                        assert {h['side'] for h in hits}=={'L','R'} and all(h['visiblePixels']>0 and h['distance']<=h['radius']<h['previous'] for h in hits),form
                    sheet=Path(profile)/'air-ball-witness.png'
                    if not sheet.is_file() or not sheet.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n': raise RuntimeError('Missing packaged witness sheet')
                    if opts.with_own_hand_journey:
                        gaze_sheet=Path(profile)/'air-ball-attention-witness.png'
                        if not gaze_sheet.is_file() or gaze_sheet.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n':raise RuntimeError('Missing actual native hand-ball attention sheet')
                        dst=runtime/'hand-play-initiative';dst.mkdir(parents=True,exist_ok=True)
                        shutil.copyfile(gaze_sheet,dst/'Aqua-air-ball-attention-native.png')
                        (dst/'air-ball-attention-native.json').write_text(json.dumps(witness,ensure_ascii=False,indent=2),encoding='utf-8')
                    shutil.copyfile(sheet,runtime/'air-ball-packaged.png')
                    (runtime/'air-ball-packaged.json').write_text(json.dumps(witness,ensure_ascii=False,indent=2),encoding='utf-8')
                    print('Verified both packaged rigs, four distinct hand crossings, nudge/chat/expiry; same-run contact sheets saved.',flush=True)
                return result.value
            finally:
                if resource_job:resource_stop.set();sampler.join(2);resource_job.__exit__(None,None,None);resource_job=None
                close(child.process)
    finally:
        if resource_job:resource_job.__exit__(None,None,None)
        checked(close_desktop(desktop),'close private desktop')
        # WebView2 utility processes sometimes release the scratch profile after the host.
        if profile is not None:
            scratch=Path(profile).resolve()
            if scratch.parent!=runtime.resolve() or not scratch.name.startswith('bubble-edge-check-'):
                raise RuntimeError('unexpected test profile path; not deleting it')
            for _ in range(28):
                if not scratch.exists(): break
                try: shutil.rmtree(scratch)
                except OSError: time.sleep(.25)
            if scratch.exists(): print('Temporary WebView2 profile is still in use:',scratch.name)


if __name__=='__main__':
    raise SystemExit(main())
