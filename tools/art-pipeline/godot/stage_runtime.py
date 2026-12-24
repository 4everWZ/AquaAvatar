"""Stage source closure from exact actually deployed revision, not the active branch."""
import argparse,subprocess,re,posixpath,sys
from pathlib import Path
P=Path(__file__).resolve().parent
p=argparse.ArgumentParser();p.add_argument('--repo',type=Path,required=True);p.add_argument('--commit',default='679fb89');a=p.parse_args()
def stage(rel,seen):
 if rel in seen:return
 seen.add(rel);data=subprocess.check_output(['git','show',a.commit+':'+rel],cwd=a.repo);out=P/'runtime'/rel
 out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(data)
 if rel.endswith('.mjs'):
  for target in re.findall(r'''(?:from\s*|import\s*)["'](\.[^"']+\.(?:mjs|json))["']''',data.decode('utf-8-sig')):
   stage(posixpath.normpath(posixpath.join(posixpath.dirname(rel),target)),seen)
seen=set()
for rel in ['packages/motion-engine/index.mjs','packages/aqua-avatar-runtime/src/preview_gl.mjs','packages/aqua-avatar-runtime/src/pose_rotations.mjs','packages/aqua-avatar-runtime/src/sole_rocker_binding.mjs','packages/motion-engine/stride_progression.mjs','packages/aqua-avatar-runtime/src/contact_phase_prior.mjs','packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs','packages/aqua-avatar-runtime/src/q_rear_hair_paint.mjs']:stage(rel,seen)
print('Staged exact shipped source closure',len(seen))
