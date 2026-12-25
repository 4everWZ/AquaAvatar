//! Pure physical content/placement contract, separate from form presentation.
#[derive(serde::Deserialize)]
struct Base {width:f64,height:f64}
#[derive(serde::Deserialize)]
struct Scale {min:f64,max:f64}
#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase")]
struct Content {margin_dip:f64,center_reserve_dip:f64}
#[derive(serde::Deserialize)]
struct Layout {schema:u8,base:Base,scale:Scale,content:Content}
static LAYOUT:std::sync::LazyLock<Layout>=std::sync::LazyLock::new(||{
    let x:Layout=serde_json::from_str(include_str!("../../../../assets/desktop-layout.json")).expect("valid desktop layout");
    assert_eq!(x.schema,1);x
});
pub(crate) fn viewport_scale(client_height:u32,dpi:f64)->f64{
    100.*f64::from(client_height)/(LAYOUT.base.height*dpi)
}
pub(crate) fn scale_bounds(
    origin: [i32; 2],
    area: [u32; 2],
    foot: [i32; 2],
    dpi: f64,
    percent: f64,
) -> Result<([i32; 2], [u32; 2], f64), String> {
    if !(LAYOUT.scale.min..=LAYOUT.scale.max).contains(&percent) || !dpi.is_finite() || dpi <= 0. || area.contains(&0) {
        return Err("缩放范围无效。".into());
    }
    let unit = (dpi * percent / 100.)
        .min(area[0] as f64 / LAYOUT.base.width)
        .min(area[1] as f64 / LAYOUT.base.height);
    let size = [(LAYOUT.base.width * unit).round() as u32, (LAYOUT.base.height * unit).round() as u32];
    let mut pos = [foot[0] - size[0] as i32 / 2, foot[1] - size[1] as i32];
    for axis in 0..2 {
        pos[axis] = pos[axis].clamp(
            origin[axis],
            origin[axis] + (area[axis] - size[axis]) as i32,
        );
    }
    Ok((pos, size, unit * 100. / dpi))
}

#[derive(Clone,Copy,serde::Deserialize)]
pub struct EditorVisual {pub(crate) low:[f64;2],pub(crate) high:[f64;2],pub(crate) anchor:[f64;2]}
impl EditorVisual {
    pub(crate) fn valid(self)->bool {(0..2).all(|i| self.low[i].is_finite()&&self.high[i].is_finite()&&self.anchor[i].is_finite()&&
        0.<=self.low[i]&&self.low[i]<self.high[i]&&self.high[i]<=1.&&
        // Physical support and the visible body envelope need not overlap.
        (0.0..=1.0).contains(&self.anchor[i]))}
    pub(crate) fn screen_anchor(self,origin:[i32;2],size:[u32;2])->[f64;2] {
        [0,1].map(|i|origin[i] as f64+size[i] as f64*self.anchor[i])
    }
}
use super::workspace::WorkArea;

fn edge(area: WorkArea, axis: usize) -> i64 {
    i64::from(area.origin[axis]) + i64::from(area.size[axis])
}

// The operating-system shell stays full-size. Explicit layout owns a stable
// visual envelope, not opaque pixels from another app or a per-frame bounding box.
// Leave the edit grips, centered 304-DIP panel, and another 22 DIP per side
// inside the physical work area. This reserves normal small movement, not every
// possible future silhouette. Limiting to the centered region keeps HWND
// monitor ownership meaningful even if a momentary pose leans to one side.
pub(crate) fn content_margins(visual:EditorVisual,size:[u32;2],dpi:f64)->[u32;2] {
    if !visual.valid()||!dpi.is_finite()||dpi<=0.||size.contains(&0){return [0,0];}
    let w=f64::from(size[0]);
    let center_half=(LAYOUT.content.center_reserve_dip*0.5*dpi).min(w/2.);
    let lo=(visual.low[0]*w-LAYOUT.content.margin_dip*dpi).min(w/2.-center_half).max(0.);
    let hi=(visual.high[0]*w+LAYOUT.content.margin_dip*dpi).max(w/2.+center_half).min(w);
    [lo.floor() as u32,(w-hi).floor() as u32]
}

// Only truly outer display edges can donate space. A taskbar, internal seam,
// irregular layout or missing monitor evidence does not become transparent
// travel space. Physical Y, and hence the existing support plane, never change.
pub(crate) fn extend_horizontal(work:WorkArea,displays:&[WorkArea],margin:[u32;2])->WorkArea {
    if displays.is_empty()||displays.iter().any(|a|a.size.contains(&0)){return work;}
    let l=displays.iter().map(|a|i64::from(a.origin[0])).min().unwrap();
    let r=displays.iter().map(|a|edge(*a,0)).max().unwrap();
    let left=if l==i64::from(work.origin[0]){margin[0]}else{0};
    let right=if r==edge(work,0){margin[1]}else{0};
    let Some(x)=i32::try_from(i64::from(work.origin[0])-i64::from(left)).ok() else {return work;};
    let Some(w)=work.size[0].checked_add(left).and_then(|v|v.checked_add(right)) else {return work;};
    if i64::from(x)+i64::from(w)>i64::from(i32::MAX)+1{return work;}
    WorkArea{origin:[x,work.origin[1]],size:[w,work.size[1]]}
}

pub(crate) fn anchored_position(work:WorkArea,size:[u32;2],screen_anchor:[f64;2],visual:EditorVisual)->Result<[i32;2],String>{
    if !visual.valid()||screen_anchor.iter().any(|v|!v.is_finite()) {return Err("角色可见边界不可用。".into());}
    let mut xy=[0;2];
    for i in 0..2{
        let high=i64::from(work.origin[i])+i64::from(work.size[i])-i64::from(size[i]);
        if high<i64::from(work.origin[i]){return Err("工作区太小。".into());}
        xy[i]=(screen_anchor[i]-f64::from(size[i])*visual.anchor[i]).round().clamp(f64::from(work.origin[i]),high as f64) as i32;
    }
    Ok(xy)
}

#[cfg(test)]
mod content_tests{
    use super::*;
    #[test]
    fn confirmed_content_anchor_remains_stable_at_another_dpi(){
        let v=EditorVisual{low:[0.29,0.065],high:[0.88,0.91],anchor:[0.5,0.84]};
        let old=v.screen_anchor([-1300,200],[640,520]);
        let work=WorkArea{origin:[-1920,-50],size:[1920,1080]};
        let (_,size,_)=scale_bounds(work.origin,work.size,work.origin,1.5,100.).unwrap();
        let range=extend_horizontal(work,&[work],content_margins(v,size,1.5));
        let pos=anchored_position(range,size,old,v).unwrap();
        for (a,b) in old.iter().zip(v.screen_anchor(pos,size)){assert!((a-b).abs()<=0.5);}
        assert!(anchored_position(range,size,old,EditorVisual{anchor:[f64::NAN,0.],..v}).is_err());
    }
    #[test]
    fn projected_support_can_be_beyond_the_picking_boundary(){
        let v=EditorVisual{low:[0.29,0.065],high:[0.88,0.80],anchor:[0.5,0.84]};
        let old=v.screen_anchor([-1300,100],[960,780]);
        let work=WorkArea{origin:[-1920,-50],size:[1920,1080]};
        let size=[816,663];
        assert!(v.valid());
        let p=anchored_position(work,size,old,v).unwrap();
        for (a,b) in old.iter().zip(v.screen_anchor(p,size)){assert!((a-b).abs()<=0.5);}
        assert_eq!(content_margins(v,size,1.5),content_margins(EditorVisual{anchor:[0.5,0.7],..v},size,1.5));
        assert!(anchored_position(work,size,old,EditorVisual{anchor:[0.5,1.01],..v}).is_err());
    }
    #[test]
    fn stable_visible_content_approaches_real_outer_sides_without_taskbar_or_y_bleed(){
        let visual=EditorVisual{low:[0.32,0.15],high:[0.68,0.84],anchor:[0.5,0.84]};
        let full=WorkArea{origin:[-2560,0],size:[2560,1600]};
        let work=WorkArea{origin:[-2560,0],size:[2560,1528]};
        let size=[1066,866];let margins=content_margins(visual,size,1.5);
        assert_eq!(margins,[275,275]);
        let a=extend_horizontal(work,&[full],margins);
        assert_eq!(a,WorkArea{origin:[-2835,0],size:[3110,1528]});
        let p=anchored_position(a,size,[-9999.,9999.],visual).unwrap();
        assert_eq!(p,[-2835,662]);
        let body_x=p[0] as f64+visual.low[0]*size[0] as f64;
        assert!((body_x-work.origin[0] as f64-66.).abs()<1.);
        let right=anchored_position(a,size,[9999.,-9999.],visual).unwrap();
        assert_eq!(right,[ -791,0]);
        let left_taskbar=WorkArea{origin:[-2500,0],size:[2500,1528]};
        assert_eq!(extend_horizontal(left_taskbar,&[full],margins).origin,left_taskbar.origin);
        let other=WorkArea{origin:[0,0],size:[1920,1080]};
        let edge=extend_horizontal(work,&[full,other],margins);
        assert_eq!(edge.size,[2835,1528]); // no right overflow into next monitor
        assert_eq!(extend_horizontal(work,&[],margins),work);
        assert_eq!(content_margins(visual,[400,520],1.5),[0,0]); // panel needs all width
    }
}
