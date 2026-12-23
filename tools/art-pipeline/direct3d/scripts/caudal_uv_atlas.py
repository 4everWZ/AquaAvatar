"""Rasterize one material into actual authored UV triangles, including seam padding."""
import numpy as np

def raster(uv,f,attributes,size,reference,shade):
    # Group projected triangle extents so each NumPy batch has only useful pixels; evaluate the pigment on the surface rather than averaging stripes per vertex.
    uv=uv*size;lo=np.clip(np.floor(uv.min(1)).astype(int),0,size-1);hi=np.clip(np.floor(uv.max(1)).astype(int),0,size-1)
    ext=hi-lo+1;bin0=np.ceil(np.log2(ext)).astype(int);code=bin0[:,0]*32+bin0[:,1]
    rgb=np.zeros((size,size,3),np.uint8);used=np.zeros((size,size),bool)
    for key in np.unique(code):
        ids=np.flatnonzero(code==key);dx,dy=ext[ids].max(0);batch=max(1,min(3000,170000//(dx*dy)))
        offx=np.arange(dx)[None,:,None];offy=np.arange(dy)[None,None,:]
        for start in range(0,len(ids),batch):
            ii=ids[start:start+batch];a,b,c=uv[ii,0],uv[ii,1],uv[ii,2];x=lo[ii,0,None,None]+offx;y=lo[ii,1,None,None]+offy
            den=(b[:,1]-c[:,1])*(a[:,0]-c[:,0])+(c[:,0]-b[:,0])*(a[:,1]-c[:,1])
            safe=np.where(abs(den)>1e-8,den,1.);X=x+.5-c[:,0,None,None];Y=y+.5-c[:,1,None,None]
            w0=((b[:,1]-c[:,1])[:,None,None]*X+(c[:,0]-b[:,0])[:,None,None]*Y)/safe[:,None,None]
            w1=((c[:,1]-a[:,1])[:,None,None]*X+(a[:,0]-c[:,0])[:,None,None]*Y)/safe[:,None,None];w2=1-w0-w1
            mask=(w0>=-1e-5)&(w1>=-1e-5)&(w2>=-1e-5)&(abs(den[:,None,None])>1e-8)&(x<size)&(y<size)
            t,px,py=np.nonzero(mask)
            if not len(t):continue
            xs=lo[ii[t],0]+px;ys=lo[ii[t],1]+py;face=f[ii[t]];w=np.c_[w0[mask],w1[mask],w2[mask]]
            va=np.einsum('nk,nkc->nc',w,attributes[face]);rgb[ys,xs]=shade(va,reference);used[ys,xs]=True
    count=used.sum()
    for _ in range(7):
        nr=rgb.copy();nu=used.copy()
        for yy,xx in ((-1,0),(0,-1),(1,0),(0,1)):
            neigh=np.roll(used,(yy,xx),(0,1));taking=neigh&~nu
            if yy<0:taking[-1,:]=False
            if yy>0:taking[0,:]=False
            if xx<0:taking[:,-1]=False
            if xx>0:taking[:,0]=False
            nr[taking]=np.roll(rgb,(yy,xx),(0,1))[taking];nu|=taking
        used=nu;rgb=nr
    rgb[~used]=[33,68,150]
    if count<.12*size*size:raise ValueError('insufficient atlas coverage')
    return rgb,int(count)
