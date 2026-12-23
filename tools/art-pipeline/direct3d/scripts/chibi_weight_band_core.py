"""Source-native Chibi garment weight transition, independent of pose clock."""
import numpy as np

SHOULDERS={"R":(10.,101.),"L":(252.,344.)}

def c1_flat_gradient(x):
    """Monotone fraction with C1 quadratic shoulders and bounded central gradient."""
    x=np.clip(x,0,1);e=.15
    return np.where(x<e,x*x/(2*e*(1-e)),np.where(x>1-e,1-(1-x)*(1-x)/(2*e*(1-e)),(x-e/2)/(1-e)))

def side_fraction(column,side):
    lo,hi=SHOULDERS[side]
    q=float(c1_flat_gradient((column-lo)/(hi-lo)))
    return 1-q if side=="L" else q
