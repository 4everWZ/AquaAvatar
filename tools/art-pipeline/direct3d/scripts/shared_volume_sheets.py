"""Assemble the actual Blender review renders for quick paired inspection; never alter the model."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import argparse
ROOT=Path(__file__).resolve().parents[4]/'.local/reviews/volume-graft'
BASE=(234,240,243)
def font(n):
    try:return ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf',n)
    except OSError:return ImageFont.load_default()
def tile(path,size):
    with Image.open(path) as im:x=im.convert('RGBA')
    x.thumbnail(size,Image.Resampling.LANCZOS);canvas=Image.new('RGB',size,BASE);canvas.paste(x,((size[0]-x.width)//2,(size[1]-x.height)//2),x)
    return canvas
def contact():
    specs=[('guide-character','Full body'),('old-oblique','Source rig'),('guide-oblique','Working geometry'),('guide-profile','True 3D profile'),('guide-one-lobe','One fluke, +19 deg')]
    w,h=203,178;page=Image.new('RGB',(5*w,2*(h+23)+35),'#fcfdfe');d=ImageDraw.Draw(page)
    for j,form in enumerate(['chibi','mature']):
        y=30+j*(h+23)
        for i,(key,label) in enumerate(specs):
            page.paste(tile(ROOT/form/(key+'.png'),(w-3,h)),(i*w,y));d.text((i*w+6,y+h+1),form.title()+' / '+label,fill='#192c3c',font=font(13))
    d.text((6,4),'Aqua | same source rig, matte shared-volume working graft',fill='#152b3e',font=font(18));page.save(ROOT/'body-contact.png')
    frames=[]
    for a in range(0,360,15):
        frame=Image.new('RGB',(650,298),'#f8fafc');dd=ImageDraw.Draw(frame)
        for idx,form in enumerate(['chibi','mature']):
            frame.paste(tile(ROOT/form/'turntable'/f'guide-angle-{a:03}.png',(323,270)),(idx*325,0))
            dd.text((idx*325+8,273),f'{form.title()}  |  {a:03} deg',fill='#153344',font=font(15))
        frames.append(frame)
    frames[0].save(ROOT/'caudal-turntable.webp',save_all=True,append_images=frames[1:],duration=130,loop=0,quality=84,method=4)
def waist(form,stage='waist'):
    base=ROOT/form/({'socket':'waist-fit','outer':'outer-flex','lining':'lining-fit'}.get(stage,''));x=base/'waist';w,h=300,238;out=Image.new('RGB',(3*w,3*(h+21)+54),'#fbfcfd');d=ImageDraw.Draw(out)
    d.text((6,3),f'{form.title()} | exported skin, tracked waist; same camera in each row',fill='#193345',font=font(17))
    for j,name in enumerate(('neutral','seated','midlift')):
        for i,stage in enumerate(('dressed','overskirt-hidden','section')):
            y=26+j*(h+21);out.paste(tile(x/f'{name}-{stage}.png',(w-2,h)),(i*w,y))
            d.text((i*w+5,y+h+2),f'{name}  /  {stage}',fill='#193345',font=font(14))
    d.text((7,out.height-25),'Section: teal = tail; ivory = bloomers; orange = hole trim; purple = lining / petticoats; navy = overskirt.',fill='#193345',font=font(15))
    out.save(x/'waist-contact.png')
if __name__=='__main__':
    arg=argparse.ArgumentParser();arg.add_argument('kind',choices=['surface','waist','socket','outer','lining']);a=arg.parse_args()
    if a.kind=='surface':contact()
    else:
        for f in ['chibi','mature']:waist(f,a.kind)
