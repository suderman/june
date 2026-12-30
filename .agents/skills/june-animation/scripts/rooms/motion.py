"""motion.py SEED ID=STILL_SEED...: a thing for the window moving, from its still (run/obj-ID-SEED) and back to it, each frame cut out of the plain ground; run/mov-ID-SEED/."""
import sys,time; from pathlib import Path; import numpy as np; from PIL import Image
sys.path.insert(0,str(Path(__file__).parent)); from draw import art
S="Anime cel animation, clean line art, flat plain background, locked camera. "
# Words, the canvas, and how much of it the thing takes.
M={
"magpie":("A small round black and white magpie faces the viewer. It tilts its head far to one side, looks, then pecks straight forward at the viewer twice with its beak, blinks, and settles again. Its feet stay in place.",(640,640),.74),
"squirrel":("A chubby squirrel faces the viewer holding an acorn. It nibbles the acorn very fast with both paws, stops, stares at the viewer with wide eyes, twitches its tail, and nibbles again. It stays in place.",(640,640),.8),
"cat":("An orange cat faces the viewer with both front paws pressed on an invisible pane of glass. It drags one paw down the glass, then the other, opens its mouth in a meow, blinks, and puts both paws up again.",(640,640),.84),
"owl":("A round fluffy owl faces the viewer. It slowly tilts its whole head sideways until it is almost upside down, blinks its huge eyes one after the other, ruffles its feathers, and turns its head back upright. Its feet stay in place.",(640,640),.8),
"goose":("A Canada goose flies in place seen from the side, its big wings beating up and down in full strong strokes, its neck stretched forward, its beak opening and closing.",(832,640),.72),
"saucer":("A small retro flying saucer hovers in place. The round lights round its rim blink one after the other in a circle, the glass dome glows bright, the saucer wobbles a little from side to side.",(768,512),.72),
"moon":("A round yellow moon with a sleeping face and a long blue nightcap. It opens one eye, looks at the viewer, yawns with a wide open mouth, the tip of the nightcap swinging, and falls asleep again.",(640,640),.74),
"sun":("A round golden sun with a grinning face and black sunglasses, its short rays waving. The sunglasses slide down its nose, it looks over them and winks at the viewer, and the sunglasses slide up again.",(640,640),.74),
"airship":("A small hot-air balloon with a wicker basket floats in place, swaying very gently, its little burner flame flaring up once under the balloon.",(576,720),.86),
"mug":("A white coffee mug hangs in place from a small colourful parachute, swinging from side to side, a little coffee slopping over its edge.",(576,720),.86),
"snowman":("A small snowman faces the viewer. It lifts its black top hat with one twig arm, bows a little, puts the hat back on its head, and its carrot nose wobbles. It stays in place.",(640,640),.8),
"deer":("A young deer faces the viewer, chewing slowly from side to side. One ear flicks, then the other, it blinks, leans its nose closer to the viewer and sniffs, and leans back. It keeps chewing.",(640,640),.84),
"raccoon":("A chubby raccoon faces the viewer holding a cookie. It takes a quick bite, freezes, looks to the left and to the right, slowly hides the cookie behind its back, then brings it out again.",(640,640),.8),
"hare":("A white jackrabbit faces the viewer. It has exactly two ears, which stay up the whole time. Its nose twitches fast, it tilts its head to one side, blinks slowly, rises a little on its hind legs to look closer, and sits down again.",(640,640),.8),
"penguin":("A small penguin holding a map faces the viewer. It looks down at the map, turns the map upside down, looks up at the viewer, scratches its head with one flipper, and holds the map again. It stays in place.",(640,640),.8),
"duck":("A yellow rubber duck bath toy is squeezed flat and wide by nothing, then springs back up tall and round, wobbles from side to side, and stands still. It stays in place.",(640,640),.74),
"whale":("A small blue whale swims in place seen from the side, its tail beating slowly up and down, its flipper waving, its eye blinking once.",(832,640),.8),
"ghost":("A small white bedsheet ghost floats in place facing the viewer, its hem rippling like cloth. It throws up its two little arms to scare the viewer, holds them, and lets them sink again.",(640,640),.74),
"butterfly":("A butterfly seen from above flaps its wings, folding them up together and spreading them flat again, several times. It stays in place.",(640,640),.78),
"squeegee":None,"balloons":None,"plane":None,"snowball":None}
def key(i,s):
    _,(w,h),k=M[i]; im=Image.open(next(Path("run",f"obj-{i}-{s}").glob("node-11-*.png"))).convert("RGB"); a=np.asarray(im).astype(int); edge=np.concatenate([a[:6].reshape(-1,3),a[-6:].reshape(-1,3),a[:,:6].reshape(-1,3),a[:,-6:].reshape(-1,3)]); bg=np.median(edge,0)
    m=np.abs(a-bg).max(2)>26; ys,xs=np.where(m); x0,x1=np.percentile(xs,[.1,99.9]); y0,y1=np.percentile(ys,[.1,99.9]); f=min(w*k/(x1-x0),h*k/(y1-y0)); o=Image.new("RGB",(w,h),tuple(int(c) for c in bg)); q=im.resize((round(im.width*f),round(im.height*f)),Image.LANCZOS); at=(round(w/2-(x0+x1)/2*f),round(h/2-(y0+y1)/2*f))
    # Its own ground is not quite flat: feather it into the canvas.
    e=np.minimum.reduce([np.arange(q.width)[None].repeat(q.height,0),np.arange(q.width)[::-1][None].repeat(q.height,0),np.arange(q.height)[:,None].repeat(q.width,1),np.arange(q.height)[::-1][:,None].repeat(q.width,1)]); o.paste(q,at,Image.fromarray(np.uint8(np.clip(e/24,0,1)*255))); return o
if __name__=="__main__":
    seed=sys.argv[1]
    for z in sys.argv[2:]:
        i,s=z.split("="); l=f"mov-{i}-{seed}"
        if Path("stop").exists(): break
        if list(Path("run",l).glob("node-17-*.png")): continue
        k=key(i,s); p=f"keys/{l}.png"; k.save(p); up=art("upload","run",p)[1][-1]; t=time.time()
        c,o=art("submit","run",l,"--pipeline","inbetween","--group","mov-"+i,"--set",f"seed={seed}","--set",f"first={up}","--set",f"last={up}","--set",f"width={k.width}","--set",f"height={k.height}","--set","length=33","--set",f"positive={S+M[i][0]}")
        print(l,k.size,"ok" if c==0 else "FAIL "+" ".join(o)[-300:],f"{time.time()-t:.0f} s",flush=True)
