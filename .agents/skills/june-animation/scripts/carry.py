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
def carried(frames,own,ends,z,wall):
    """FRAMES (rgb on WALL, small), OWN the same cut out and enlarged (premultiplied rgba at Z), ENDS the two stills premultiplied at Z. One rgba each."""
    h,w=own[0].shape[:2]; sh,sw=frames[0].shape[:2]; on=lambda x: x[...,:3]+wall*(1-x[...,3:]/255); small=lambda x: cv2.resize(on(x),(sw,sh),interpolation=cv2.INTER_AREA); keys=[small(e) for e in ends]; out=[]
    for i,(f,o) in enumerate(zip(frames,own)):
        best=o.copy(); used=np.zeros((h,w,1),np.float32); n=len(frames)-1
        for k,e in sorted(((0,ends[0]),(1,ends[1])),key=lambda t: -abs((i if t[0]==0 else n-i))):
            W=bend(e,flow(f,keys[k]),z); d=np.abs(cv2.GaussianBlur(cv2.resize(on(W),(sw,sh),interpolation=cv2.INTER_AREA),(0,0),1.2)-cv2.GaussianBlur(f,(0,0),1.2)).max(-1); d=cv2.GaussianBlur(ndimage.maximum_filter(d,5),(0,0),2.5)
            # Along her outline the still's own clean edge is the better one unless something else is plainly there.
            wa=cv2.resize(W[...,3],(sw,sh),interpolation=cv2.INTER_AREA); oa=cv2.resize(o[...,3],(sw,sh),interpolation=cv2.INTER_AREA); near=lambda x: ndimage.maximum_filter(x,9)-ndimage.minimum_filter(x,9)>90
            lim=34+46*cv2.GaussianBlur((near(wa)&near(oa)&(ndimage.maximum_filter(np.minimum(wa,oa),9)>120)).astype(np.float32),(0,0),1.5)
            m=np.clip((lim-d)/16,0,1).astype(np.float32); m=cv2.resize(m,(w,h),interpolation=cv2.INTER_LINEAR)
            # A still bent over on itself has gaps; where the model has her solid, none of them may show.
            gap=(W[...,3]<235)&(ndimage.minimum_filter(o[...,3],9)>250); m=(m*(1-cv2.GaussianBlur(ndimage.maximum_filter(gap,9).astype(np.float32),(0,0),1.5)))[...,None]; best=best*(1-m)+W*m; used=np.maximum(used,m)
        out.append((np.clip(best,0,255),float(used.mean())))
    return out
