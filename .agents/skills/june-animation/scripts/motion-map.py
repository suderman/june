"""motion-map.py POSE...: how much of each part of a still follows her head (red), sways as hair (green) and rises with a breath (blue), at an
eighth of its size, for the stage's shader; maps/POSE/motion.png. Copy it to cels/POSE/ in the library once it looks right."""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage
from keys import A,P
def motion(n):
    e=P[n]; W,H=e["size"]; im=Image.open(A/e["file"]).convert("RGBA"); im=im if im.size==(W,H) else im.resize((W,H),Image.Resampling.LANCZOS); a=np.asarray(im.reduce(8)); h,w=a.shape[:2]; f=e["face"]; fy,fh=f[1]*H/8,f[3]*H/8; yy=np.mgrid[0:h,0:w][0]
    ramp=lambda v,a,b:(lambda t:t*t*(3-2*t))(np.clip((v-a)/(b-a),0,1)); head=1-ramp(yy,fy+fh*.93,fy+fh*1.5); r,g,b=(a[...,i].astype(float) for i in range(3))
    # Her hair is a dark brown and its ink; her skirt and belt are dark too, so only look above her waist.
    dark=((r+g+b)<260)&(r>=b-6)&(a[...,3]>40); hair=dark*ramp(yy,fy+fh*.55,fy+fh*2)*(1-ramp(yy,fy+fh*2.2,fy+fh*2.5))
    # Past her outline too, so a lock carries its own edge with it.
    hair=np.clip(ndimage.gaussian_filter(hair.astype(np.float32),2.5)*1.35,0,1); breath=1-ramp(yy,fy+fh*1.7,fy+fh*3.1); d=Path("maps")/n; d.mkdir(parents=True,exist_ok=True)
    Image.fromarray((np.dstack([head,hair,breath])*255).round().astype(np.uint8),"RGB").save(d/"motion.png",optimize=True)
if __name__=="__main__":
    for n in sys.argv[1:]: motion(n); print(n)
