"""Witness the selected Mature cheek and rising hand in the ordinary WebView compositor.

This is an observer for a known viewport/model, not the program's pick buffer.
It reads only the supplied screenshot of the isolated test and never drives a joint.
"""
import json, math, statistics, sys
from PIL import Image

def read_foreground(image, aim=False):
    with Image.open(image) as im:
        im=im.convert("RGBA")
        w,h=im.size
        px=im.load()
        def skin(x,y):
            r,g,b,a=px[x,y]
            return a>235 and r>180 and r-g>13 and g-b>3
        # Several rows below the irises stay on the face when it reacts or blinks.
        # Deliberately touch the visible flesh inside the moving hair boundary.
        rows=[]
        for y in range(round(h*.183),round(h*.196)):
            xs=[x for x in range(round(w*.457),round(w*.542)) if skin(x,y)]
            if len(xs)<w*.022: continue
            left,right=xs[0],xs[-1]
            middle=(left+right)/2
            for x in range(math.floor(middle+.33*(right-left)),math.floor(middle+.22*(right-left))-1,-1):
                if all(skin(x+dx,y+dy) for dx in [-2,0,2] for dy in [-1,0,1]):
                    rows.append((x,y));break
        if aim and not rows: raise ValueError("No exposed cheek in the expected standing portrait")
        point=None
        if rows:
            middle_y=statistics.median(y for _,y in rows)
            point=min(rows,key=lambda xy: abs(xy[1]-middle_y))
        hand=sum(skin(x,y) for x in range(round(w*.521),round(w*.562)) for y in range(round(h*.151),round(h*.251)))
        return {"u":(point[0]+.5)/w if point else None,"v":(point[1]+.5)/h if point else None,"handPixels":hand,"pixels":w*h}

if __name__=="__main__":
    print(json.dumps(read_foreground(sys.argv[1], "--aim" in sys.argv[2:])))
