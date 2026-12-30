"""all.py LIST.json: every movement on the list, one at a time, rows of [from, to, seed] or [from, to, seed, words]; waits while the machine is short of memory. Stop it with a file named stop."""
import json,subprocess,sys,time,urllib.request
from pathlib import Path
from directions import ACT
from one import go
def free():
    m={l.split(":")[0]:int(l.split()[1])>>10 for l in open("/proc/meminfo")}; v=int(subprocess.run(["nvidia-smi","--query-gpu=memory.free","--format=csv,noheader,nounits"],capture_output=True,text=True).stdout.split()[0]); return m["MemAvailable"],v
def let_go():
    urllib.request.urlopen(urllib.request.Request("http://localhost:8188/free",json.dumps(dict(unload_models=True,free_memory=True)).encode(),{"Content-Type":"application/json"}),timeout=20)
def room():
    for i in range(400):
        if free()[0]>5000: return
        if i%20==0: print("short of memory, waiting",free(),flush=True); let_go()
        time.sleep(15)
def main(rows):
    for row in rows:
        a,b,seed=row[:3]
        if Path("stop").exists(): print("stopped"); return
        l=f"{a}--{b}-{seed}"
        if Path(f"run2/{l}/node-17-16.png").exists(): continue
        room(); t=time.time(); l,r=go(a,b,seed,row[3] if len(row)>3 else "She "+ACT[b]+".",33 if a==b else 17)
        if r not in("ok","had"): print("FAIL",l,r[-300:],flush=True); time.sleep(5); continue
        print(f"{l} drawn {time.time()-t:.0f} s free {free()}",flush=True)
if __name__=="__main__": main(json.loads(Path(sys.argv[1]).read_text()))
