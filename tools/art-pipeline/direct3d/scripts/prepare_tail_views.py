"""Extract only the three unlaced external tail diagrams, excluding the neighboring anatomy/pose panels."""
from pathlib import Path
import json,argparse
import numpy as np
from PIL import Image,ImageDraw
from scipy import ndimage as nd
p=argparse.ArgumentParser();p.add_argument('--sheet',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
a.out.mkdir(parents=True,exist_ok=True);im=Image.open(a.sheet).convert('RGB')
if im.size!=(1448,1086):raise SystemExit('Unknown artwork dimensions; verify landmarks.')
A=np.asarray(im);sz=1024;bh=153;y0=760
# name, bounds (exclusive right/bottom), local-axis root center. All panels share native scale; floor/captions excluded.
panels={'front':('dorsal',(8,766,148,908),75),'left':('lateral',(151,766,242,908),201),'back':('ventral',(242,766,366,908),303)}
receipt={'source':'mature-anatomy-sheet / Isolated Tail Specimen (External Views)','original_size':im.size,'canvas':bh,'common_y0':y0,'apparent_views':'artist-projected dorsal, lateral and ventral; not calibrated cameras','convention':'root up (+Y), flukes down; dorsal=local +Z/front, ventral=-Z/back, lateral=local +X/left by dark dorsal surface on image-left, light underside on image-right. No definitive anatomical handedness or invented hidden view.','inputs':{}}
contact=Image.new('RGB',(3*340,362),(130,130,134))
for i,(name,(label,box,xc)) in enumerate(panels.items()):
 x1,y1,x2,y2=box;tile=A[y1:y2,x1:x2].astype(np.int16)
 blue=(tile[:,:,2]-tile[:,:,0]>6)&(tile.min(2)<248)
 dark=(tile.min(2)<172)&(tile.max(2)-tile.min(2)>4)
 core=blue|dark
 if name=='back':
  X=np.arange(x1,x2)[None,:];Y=np.arange(y1,y2)[:,None]
  # Adjacent panel's vertical border runs along x=364 above the fluke. It is not the specimen.
  core &= (X<=np.interp(Y[:,0], [766,840,859,873,883,892,899,908],[334,335,329,345,357,362,365,365])[:,None])
 lab,n=nd.label(nd.binary_dilation(core,iterations=1));sizes=np.bincount(lab.flat);sizes[0]=0
 connected=(lab==np.argmax(sizes));mask=nd.binary_fill_holes(connected)&((blue|dark)|nd.binary_fill_holes(core))
 # Include the opaque pale interior only inside the closed figure, not the white board.
 mask=nd.binary_fill_holes(nd.binary_closing(mask,iterations=1))
 inside=nd.binary_erosion(mask,iterations=2);allowed=nd.binary_dilation(mask,iterations=1)
 _,near=nd.distance_transform_edt(~inside,return_indices=True)
 observed=tile.astype(np.float32);opaque=observed[tuple(near)]
 # White-sheet anti-aliasing: estimate coverage only in the 1–2 pixel boundary from its nearest interior colour.
 # Unmix the known background, then composite once; do not send bright invisible edge RGB to LoadImage.
 delta=255.-opaque;alpha=np.clip(((255.-observed)*delta).sum(2)/np.maximum(1.,(delta*delta).sum(2)),0,1)
 alpha[inside]=1.;alpha[~allowed]=0.
 fg=np.clip((observed-(1-alpha[:,:,None])*255.)/np.maximum(.001,alpha[:,:,None]),0,255)
 fulla=np.zeros(A.shape[:2],np.uint8);fulla[y1:y2,x1:x2]=np.round(alpha*255).astype(np.uint8)
 work=np.zeros_like(A);work[y1:y2,x1:x2]=fg.astype(np.uint8)
 rgba=Image.fromarray(work);rgba.putalpha(Image.fromarray(fulla))
 fbox=(xc-bh//2,y0,xc-bh//2+bh,y0+bh);tile=rgba.crop(fbox).resize((sz,sz),Image.Resampling.LANCZOS)
 raw=Image.new('RGBA',tile.size,(0,0,0,0));raw.alpha_composite(tile)
 raw.save(a.out/(name+'_mat.png'))
 black=Image.new('RGB',tile.size,(0,0,0));black.paste(tile,mask=tile.getchannel('A'));black.save(a.out/(name+'.png'))
 gray=Image.new('RGB',tile.size,(128,128,128));gray.paste(tile,mask=tile.getchannel('A'));gray.save(a.out/(name+'_gray.png'))
 contact.paste(gray.resize((340,340),Image.Resampling.LANCZOS),(i*340,0));ImageDraw.Draw(contact).text((i*340+7,343),label+' / local '+name,fill='white')
 yy,xx=np.where(fulla>127);receipt['inputs'][name]={'label':label,'bbox_crop':box,'condition_frame':fbox,'visible_figure_bounds_px':[int(xx.min()),int(yy.min()),int(xx.max()),int(yy.max())]}
contact.save(a.out/'source-triptych.jpg',quality=90);(a.out/'viewbook.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt['inputs']))
