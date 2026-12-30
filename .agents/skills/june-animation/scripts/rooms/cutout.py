"""cutout.py: the still things for the window out of their plain ground: cut/ID.png, a little less loud than they were painted."""
import sys; from pathlib import Path; import numpy as np,cv2; from PIL import Image
def muted(rgb,k=.84): g=rgb@np.array([.3,.59,.11]); return (g[...,None]+(rgb-g[...,None])*k)*np.array([.97,.965,.95])
def cut(i,s,flip=False):
    a=np.asarray(Image.open(next(Path("run",f"obj-{i}-{s}").glob("node-11-*.png"))).convert("RGB")).astype(np.float32); bg=np.median(np.concatenate([a[:6].reshape(-1,3),a[:,:6].reshape(-1,3),a[:,-6:].reshape(-1,3)]),0); h,w=a.shape[:2]
    if i=="snowball": al=np.clip((a.min(2)-bg.min()-12)/(245-bg.min()-12),0,1); a=np.full_like(a,250.)-np.clip((235-a),0,60)*.3
    else:
        d=np.abs(a-bg).max(2); near=(d<13).astype(np.uint8); f=near.copy(); m=np.zeros((h+2,w+2),np.uint8)
        for x in range(0,w,8):
            for y in (0,h-1):
                if f[y,x]==1: cv2.floodFill(f,m,(x,y),2)
        for y in range(0,h,8):
            for x in (0,w-1):
                if f[y,x]==1: cv2.floodFill(f,m,(x,y),2)
        # Ground shut in between strings is ground too.
        n,lab,st,_=cv2.connectedComponentsWithStats((near==1).astype(np.uint8)*(f!=2)); out=f==2
        for q in range(1,n):
            if st[q,4]>60 and np.abs(a[lab==q].mean(0)-bg).max()<4: out|=lab==q
        al=cv2.GaussianBlur(cv2.erode((~out).astype(np.uint8)*255,np.ones((2,2))),(0,0),.8).astype(np.float32)/255; a=np.where(al[...,None]>.05,(a-bg*(1-al[...,None]))/np.maximum(al[...,None],.05),a)
    o=Image.fromarray(np.uint8(np.dstack([muted(a.clip(0,255)),al*255]).clip(0,255)+.5),"RGBA"); o=o.crop(o.getchannel("A").point(lambda v:255 if v>10 else 0).getbbox()); o=o.transpose(Image.FLIP_LEFT_RIGHT) if flip else o; Path("cut").mkdir(exist_ok=True); o.save(f"cut/{i}.png"); print(i,o.size)
if __name__=="__main__":
    for z in sys.argv[1:]: i,s=z.split("="); cut(i,s.rstrip("f"),s.endswith("f"))
