"""Source/candidate contact sheets with invariant crops: independent art QA for head identity and caudal silhouette."""
import argparse
from pathlib import Path
from PIL import Image,ImageDraw
p=argparse.ArgumentParser();p.add_argument('--reference',type=Path,required=True);p.add_argument('--review',type=Path,required=True);a=p.parse_args()
def load(p):
 im=Image.open(p).convert('RGBA');bg=Image.new('RGBA',im.size,(128,128,128,255));bg.alpha_composite(im);return bg.convert('RGB')
for label,box in {'face':(.28,.04,.72,.32),'tail':(.23,.42,.78,.96)}.items():
 angles=[(0,'front'),(45,'front_three_quarter'),(90,'left'),(135,'rear_three_quarter'),(180,'back')]
 tw,th=(230,168) if label=='face' else (205,201)
 ds=Image.new('RGB',(tw*len(angles),th*2+26),(53,53,57));d=ImageDraw.Draw(ds)
 for i,(az,name) in enumerate(angles):
  d.text((i*tw+5,th+5),f'{name} | {az} deg',fill='white')
  for row,im in enumerate([load(a.reference/(name+'.png')),load(a.review/f'az{az:03}.png')]):
   w,h=im.size;x0,y0,x1,y1=box;tile=im.crop((round(x0*w),round(y0*h),round(x1*w),round(y1*h)));tile.thumbnail((tw,th),Image.Resampling.LANCZOS)
   ds.paste(tile,(i*tw+(tw-tile.width)//2,row*(th+26)+(th-tile.height)//2))
 ds.save(a.review/(label+'-comparison.jpg'),quality=91)
