"""objects.py SEED [ID...]: paints each thing that can come to a window, alone on flat grey; run/obj-ID-SEED/."""
import sys,time; from pathlib import Path; sys.path.insert(0,str(Path(__file__).parent)); from draw import art
S="masterpiece, best quality, anime cel animation art, clean dark outlines, flat cel shading, soft colours, simple flat plain light grey background, nothing else in the picture, no humans. "
N="worst quality, low quality, blurry, text, watermark, signature, human, girl, person, multiple views, frame, border, shadow on the ground, photo, 3d, realistic"
O={
"squeegee":("A single window-cleaning squeegee, short wooden handle pointing straight down, wide rubber blade across the top, upright, centered, full object in view.",768,768),
"balloons":("A bunch of three glossy party balloons, red, yellow and blue, their strings gathered together straight down into one point at the bottom, centered, full object in view.",768,1024),
"magpie":("A cute round black and white magpie bird standing, seen from the front, looking straight at the viewer with its head tilted, whole bird in view, centered.",768,768),
"squirrel":("A cute chubby brown squirrel seen from the front, sitting upright, holding an acorn in both paws, cheeks stuffed, big fluffy tail, looking at the viewer, whole animal in view, centered.",768,768),
"cat":("A chubby orange tabby cat seen from the front, sitting upright with both front paws raised and pressed flat forward toward the viewer, pink paw pads showing, big round eyes, whole cat in view, centered.",768,768),
"plane":("A single folded white paper plane flying to the right, seen from the side, slightly from below, whole plane in view, centered.",768,512),
"airship":("A small hot-air balloon with red and cream stripes and a little wicker basket, seen from the side, whole balloon in view, centered.",768,1024),
"saucer":("A small cute retro flying saucer with a glass dome and round coloured lights around the rim, seen from the side, hovering, whole saucer in view, centered.",768,512),
"owl":("A fluffy round brown owl seen from the front, perched, huge round yellow eyes wide open, looking straight at the viewer, whole bird in view, centered.",768,768),
"snowball":("A splattered snowball burst flat on glass, white snow splat with small flying clumps around it, seen from the front, centered, on a flat plain mid blue background.",768,768),
"moon":("A round pale yellow full moon with a sleepy smiling cartoon face, eyes closed, wearing a long blue nightcap, centered, whole moon in view.",768,768),
"sun":("A round golden sun with a grinning cartoon face wearing big black sunglasses, short wavy rays, centered, whole sun in view.",768,768),
"goose":("A Canada goose in flight seen from the side, flying to the right, wings raised, neck stretched forward, beak open honking, whole bird in view, centered.",1024,768),
"mug":("A single white coffee mug floating in the air tied to a small colourful parachute above it, whole object in view, centered.",768,1024),
"snowman":("A cute small snowman seen from the front, black top hat, carrot nose, two coal eyes, red scarf, twig arms, looking at the viewer, whole snowman in view, centered, on a flat plain mid blue background.",768,768),
"deer":("The head and shoulders of a cute young deer seen from the front, big dark eyes, two very small antlers, ears out to the sides, chewing a leaf, looking straight at the viewer, centered, small in the picture with wide empty margins all round.",768,768),
"raccoon":("A cute chubby raccoon seen from the front, sitting upright, holding a big round cookie in both paws, black mask, striped tail, looking at the viewer as if caught, whole animal in view, centered.",768,768),
"hare":("A cute fluffy white jackrabbit seen from the front, sitting upright, very long ears standing up, looking straight at the viewer, whole animal in view, centered, on a flat plain mid blue background.",768,768),
"penguin":("A cute small penguin seen from the front, holding an open folded map in its flippers, a little brown suitcase beside it, puzzled look, whole bird in view, centered.",768,768),
"duck":("A big glossy yellow rubber duck bath toy seen from the front, orange beak, round black eyes, whole toy in view, centered.",768,768),
"whale":("A cute small blue whale swimming to the right seen from the side, pale belly, tail raised, whole whale in view, centered.",1024,768),
"ghost":("A cute small white bedsheet ghost seen from the front, two round black eyes, no mouth, floating, whole ghost in view, centered, on a flat plain mid blue background.",768,768),
"butterfly":("A single orange and black butterfly with its wings spread wide open, seen from above and slightly from the front, whole butterfly in view, small in the picture with wide empty margins all round, centered.",768,768),
}
if __name__=="__main__":
    seed=sys.argv[1]
    for i in sys.argv[2:] or O:
        l=f"obj-{i}-{seed}"; w,p,q=O[i]
        if Path("stop").exists(): break
        if list(Path("run",l).glob("node-11-*.png")): continue
        t=time.time(); c,o=art("submit","run",l,"--pipeline","object","--group","obj-"+i,"--set",f"seed={seed}","--set",f"positive={S+w}","--set",f"negative={N}","--set",f"width={p}","--set",f"height={q}")
        print(l,"ok" if c==0 else "FAIL "+" ".join(o)[-300:],f"{time.time()-t:.0f} s",flush=True)
