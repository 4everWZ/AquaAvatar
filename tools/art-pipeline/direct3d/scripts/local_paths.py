"""Common paths for private inputs, generated meshes, caches and external programs."""
from pathlib import Path
import os
CODE=Path(__file__).resolve().parents[1]
REPO=Path(__file__).resolve().parents[4]
WORK=Path(os.environ.get('AQUA_3D_WORKSPACE', REPO/'.local/direct3d')).expanduser().resolve()
if WORK==REPO or (WORK.is_relative_to(REPO) and WORK.relative_to(REPO).parts[0]!='.local'):
    raise ValueError("Use a private workspace outside the checkout or under the repo's .local directory.")
COMFY=Path(os.environ.get('AQUA_COMFY_DIR',WORK/'vendor/ComfyUI')).expanduser().resolve()
def qadir(): return WORK/'lib'
