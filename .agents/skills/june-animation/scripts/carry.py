"""carry.py: the finished stills' own detail, carried along the movement: each drawing is the still bent to where the model has her,
and the model's own picture only where that does not fit (a new hand, a turned page). Everything premultiplied."""
import cv2,numpy as np
from scipy import ndimage
def flow(a,b):
    """Where each spot of picture A is in picture B."""
    d=cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); d.setFinestScale(0); d.setVariationalRefinementIterations(8)
    g=lambda x: cv2.cvtColor(np.clip(x,0,255).astype(np.uint8),cv2.COLOR_RGB2GRAY); return d.calc(g(a),g(b),None)
def bend(big,f,z):
    h,w=big.shape[:2]; F=cv2.resize(f,(w,h),interpolation=cv2.INTER_CUBIC)*z; y,x=np.mgrid[0:h,0:w].astype(np.float32); return cv2.remap(big,x+F[...,0],y+F[...,1],cv2.INTER_LANCZOS4,borderMode=cv2.BORDER_CONSTANT)
def hair(c):
    """Her brown hair and the amber light on it, in an rgb picture; not her skin, her blouse or her headset."""
    r,g,b=c[...,0],c[...,1],c[...,2]; return ((r-b>14)&(r<150)&(g<r*.82)&(b<90)&(g-b>-4))|((r-b>85)&(g-b>32)&(b<125))
def rim(best,f,e,F,fits,z,wall):
    """BEST with the hair at her outline from the still E, and where that is. The model paints thin loops of lit hair as blocks, so nothing there matches closely enough to
    follow: the still goes along with what does match further in (flow F where FITS), and wins wherever the two are alike from a little further off."""
    h,w=best.shape[:2]; sh,sw=f.shape[:2]; blur=lambda x,s: cv2.GaussianBlur(x.astype(np.float32),(0,0),s); down=lambda x: cv2.resize(x,(sw,sh),interpolation=cv2.INTER_AREA)
    c=((fits>.9)&(ndimage.minimum_filter(down(best[...,3]),25)>250)).astype(np.float32); q=blur(c,14); G=blur(F*c[...,None],14)/np.maximum(q,1e-5)[...,None]; W=bend(e,G,z); wa=down(W[...,3]); s=down(W); rgb=s[...,:3]*255/np.maximum(s[...,3:],1)
    edge=ndimage.minimum_filter(wa,35)<120; brown=blur(hair(rgb)&(wa>120),5)/np.maximum(blur(wa>120,5),1e-3); far=np.abs(blur(s[...,:3]+wall*(1-s[...,3:]/255),6)-blur(f,6)).max(-1)
    m=(edge&(brown>.72)&(ndimage.maximum_filter(wa,13)>120)&(q>.004)).astype(np.float32); m=blur(ndimage.binary_opening(m>0,iterations=2),2.5)*np.clip((44-far)/14,0,1); m=cv2.resize(m.astype(np.float32),(w,h),interpolation=cv2.INTER_LINEAR)[...,None]
    return best*(1-m)+W*m,m[...,0]
def carried(frames,own,ends,z,wall):
    """FRAMES (rgb on WALL, small), OWN the same cut out and enlarged (premultiplied rgba at Z), ENDS the two stills premultiplied at Z. For each one: rgba, how much is from the stills, and where that is her hair's own edge."""
    h,w=own[0].shape[:2]; sh,sw=frames[0].shape[:2]; on=lambda x: x[...,:3]+wall*(1-x[...,3:]/255); small=lambda x: cv2.resize(on(x),(sw,sh),interpolation=cv2.INTER_AREA); keys=[small(e) for e in ends]; out=[]
    for i,(f,o) in enumerate(zip(frames,own)):
        best=o.copy(); used=np.zeros((h,w,1),np.float32); n=len(frames)-1
        for k,e in sorted(((0,ends[0]),(1,ends[1])),key=lambda t: -abs((i if t[0]==0 else n-i))):
            F=flow(f,keys[k]); W=bend(e,F,z); d=np.abs(cv2.GaussianBlur(cv2.resize(on(W),(sw,sh),interpolation=cv2.INTER_AREA),(0,0),1.2)-cv2.GaussianBlur(f,(0,0),1.2)).max(-1); d=cv2.GaussianBlur(ndimage.maximum_filter(d,5),(0,0),2.5)
            # Along her outline the still's own clean edge is the better one unless something else is plainly there.
            wa=cv2.resize(W[...,3],(sw,sh),interpolation=cv2.INTER_AREA); oa=cv2.resize(o[...,3],(sw,sh),interpolation=cv2.INTER_AREA); near=lambda x: ndimage.maximum_filter(x,9)-ndimage.minimum_filter(x,9)>90
            lim=34+46*cv2.GaussianBlur((near(wa)&near(oa)&(ndimage.maximum_filter(np.minimum(wa,oa),9)>120)).astype(np.float32),(0,0),1.5)
            m=np.clip((lim-d)/16,0,1).astype(np.float32); m=cv2.resize(m,(w,h),interpolation=cv2.INTER_LINEAR)
            # A still bent over on itself has gaps; where the model has her solid, none of them may show.
            gap=(W[...,3]<235)&(ndimage.minimum_filter(o[...,3],9)>250); m=(m*(1-cv2.GaussianBlur(ndimage.maximum_filter(gap,9).astype(np.float32),(0,0),1.5)))[...,None]; best=best*(1-m)+W*m; used=np.maximum(used,m)
            if k==(0 if i<=n-i else 1): lead=(e,F,cv2.resize(m[...,0],(sw,sh),interpolation=cv2.INTER_AREA))
        b,kept=rim(best,f,*lead,z,wall); out.append((np.clip(b,0,255),float(used.mean()),kept))
    return out
