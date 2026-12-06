"""Compile a buildable socket schedule from the original 232-wire logic definition.

The 830-point breadboard profile uses center-split four rails. DIP notch left.
Dimensions are nominal, in mm. Jumper paths are model centerlines above the sockets.
"""
import argparse
import collections
import itertools
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PITCH = 2.54
RAIL_COLS = [3 + 6*g + n for g in range(10) for n in range(5)]
ROWS = dict(zip(["top+","top-",*list("abcdefghij"),"bot+","bot-"],
                [round(PITCH*n,3) for n in (-9.5,-8.5,-5.5,-4.5,-3.5,-2.5,-1.5,
                                              1.5,2.5,3.5,4.5,5.5,8.5,9.5)]))
PROFILE = dict(cols=63,pitchMm=PITCH,rowZ=ROWS,railCols=RAIL_COLS,
               boardWidthMm=165,boardDepthMm=55,railSplitAfterCol=31,
               wireOuterDiameterMm=1.2,insertionMm=5,externalTrimMm=5,units="mm")
BOARDS = {f"{side}{i+1}":dict(id=f"{side}{i+1}",x=round(x*PITCH,2),z=round(z*PITCH,2))
          for side,x in (("L",-35.5),("R",35.5)) for i,z in enumerate((-39,-13,13,39))}
EXTERNAL = {name:dict(id=name,label=label,x=round(-78.5*PITCH,2),z=round(z*PITCH,2))
            for name,label,z in [("UNO_5V","Arduino Uno 5V",-48.5),("UNO_GND","Arduino Uno GND",-47.5),
                                ("UNO_D8","Arduino Uno D8 · 4 Hz",-46.5)]}


def hole(b,r,c):
    return dict(board=b,row=r,col=c)


def endpoint_name(e):
    if isinstance(e,list):
        return f"{e[0]} pin {e[1]}"
    return e


def coord(e):
    if "external" in e:
        p=EXTERNAL[e["external"]]
        return (p["x"],p["z"])
    b=BOARDS[e["board"]]
    return (round(b["x"]+(e["col"]-32)*PITCH,3), round(b["z"]+ROWS[e["row"]],3))


def length(pts):
    return sum(math.dist(a,b) for a,b in itertools.pairwise(pts))


class BoardModel:
    def __init__(self,src):
        self.ics={}
        self.used=set()
        self.components=[]
        self.wires=[]
        self.logical=[]
        for ic in src["ics"]:
            i=ic["id"]
            kind=ic["part"]
            fam="74HC"
            if i in ("R2-U1","R3-U2","R4-U3"):
                fam="74LS"
            if i in ("L3-U3","R1-U3"):
                fam="74HCT"
            full=fam+kind[2:]
            pins=16 if kind in ("74161","74138","74175") else 14
            ic.update(type=kind,part=full,fam=fam,pins=pins,reused=full in ("74HC04","74HC74","74LS32"))
            h={}
            for n in range(1,pins+1):
                row="f" if n<=pins//2 else "e"
                col=ic["col"]+(n-1 if row=="f" else pins-n)
                h[str(n)]=self.claim(hole(ic["board"],row,col))
            ic["pinHoles"]=h
            self.ics[i]=ic
        self.panel()
        for w in src["wires"]:
            self.signal(w)
        self.power()

    def claim(self,e):
        k=tuple(e[k] for k in ("board","row","col"))
        if k in self.used:
            raise ValueError(f"Occupied hole {k}")
        self.used.add(k)
        return e

    def tap(self,e):
        """Choose one free hole on the terminal strip of e, excluding DIP pins."""
        for r in ("abcd" if e["row"] in "abcde" else "jihg"):
            k=(e["board"],r,e["col"])
            if k not in self.used:
                return self.claim(hole(*k))
        raise ValueError(f"No terminal tap for {e}")

    def rail(self,board,row,col,half=None):
        cols=sorted(RAIL_COLS,key=lambda c:(abs(c-col),c))
        for c in cols:
            if half is not None and (c>=32)!=half:
                continue
            if (board,row,c) not in self.used:
                return self.claim(hole(board,row,c))
        raise ValueError(f"No rail tap: {board} {row} {col}")

    def add_wire(self,num,net,layer,color,a,b,la,lb,note):
        self.wires.append(dict(id=num,net=net,layer=layer,color=color,
                               **{"from":a,"to":b},fromLabel=la,toLabel=lb,note=note))

    def component(self,id,kind,value,terms,note):
        terminals=[]
        for lead,net,b,r,c in terms:
            terminals.append(dict(**self.claim(hole(b,r,c)),lead=lead,net=net))
        self.components.append(dict(id=id,kind=kind,value=value,terminals=terminals,note=note))

    def panel(self):
        for ic in self.ics.values():
            b=ic["board"]
            h=ic["pinHoles"]
            self.component("C-"+ic["id"],"capacitor","100 nF",
                           [("1","VCC",b,"d",h[str(ic["pins"])]["col"]),
                            ("2","GND",b,"g",h[str(ic["pins"]//2)]["col"])],
                           "Ceramic bypass. Form leads across this DIP, above the package, between the two supply pin strips.")
        self.component("C-BULK","capacitor","10 µF / ≥10 V",
                       [("+","VCC","L1","top+",7),("−","GND","L1","top-",7)],
                       "Polarized supply capacitor at the first 5 V feed. Positive lead to +5 V.")
        def panel(id,kind,value,ends,note):
            self.component(id,kind,value,[(lead,net,"L4",r,c) for lead,net,r,c in ends],note)
        panel("SW-MORSE","switch","N.O. / 2-pin",[("1","VCC","g",48),("2","MORSE_SW","g",50)],
              "Two-terminal normally open momentary key, formed for 5.08 mm spacing.")
        panel("R-PD","resistor","10 kΩ",[("1","MORSE_SW","i",50),("2","GND","i",46)],"Morse key pulldown.")
        self.component("R-RC","resistor","10 kΩ",[("1","MORSE_SW","L1","h",5),("2","MORSE_RAW","L1","h",9)],
                       "Series resistor on the receiving board, close to the Schmitt input.")
        self.component("C-RC","capacitor","100 nF",[("1","MORSE_RAW","L1","i",12),("2","GND","L1","i",10)],
                       "Input filter capacitor directly on the L1-U1 pin 1 terminal strip.")
        panel("SW-RESET","switch","N.O. / 2-pin",[("1","RST_N","g",54),("2","GND","g",56)],
              "Two-terminal normally open momentary reset, formed for 5.08 mm spacing.")
        panel("R-RESET","resistor","10 kΩ",[("1","VCC","i",58),("2","RST_N","i",54)],"Active-low reset pull-up.")
        for k,c in (("N",49),("C",57)):
            panel("LED-"+k,"led","High efficiency / 3 mm",[("A","VCC","d",c),("K","LED_"+k+"_R","d",c+1)],
                  "Anode A to +5 V. Cathode K (flat edge) to series resistor.")
            panel("R-LED-"+k,"resistor","1.5 kΩ",[("1","LED_"+k+"_R","c",c+1),("2","LED_"+k+"_K","c",c+5)],
                  "LED cathode to isolated sink inverter via the series resistor.")

    def signal(self,w):
        num=w["id"]
        if num in (99,100):
            w["to"]=["L4-U3",5 if num==99 else 9]
            w["note"]="Drive a spare 74HC04 inverter; isolate LED current from the state fan-out."
        if num in (215,216):
            k,pin=("N",6) if num==215 else ("C",8)
            w.update(net="LED_"+k+"_K",layer="panel",color="orange",
                     **{"from":["L4-U3",pin],"to":"EXT:LED_"+k+"_K"},
                     note="Repurposed original grounded-input tie: buffered LED sink to the series resistor.")
        self.logical.append(w)
        endpoints={}
        labels={}
        fixed={"EXT:RST_BTN":("L4","g",54,"SW-RESET / R-RESET"),"EXT:MORSE_BTN":("L1","h",9,"R-RC pin 2"),
               "EXT:LED_N_K":("L4","c",54,"R-LED-N pin 2"),"EXT:LED_C_K":("L4","c",62,"R-LED-C pin 2")}
        for side in ("from","to"):
            ep=w[side]
            labels[side]=endpoint_name(ep)
            if isinstance(ep,list):
                p=self.ics[ep[0]]["pinHoles"][str(ep[1])]
                endpoints[side]=self.tap(p)
            elif ep in fixed:
                b,r,c,labels[side]=fixed[ep]
                endpoints[side]=self.tap(hole(b,r,c))
            elif ep=="EXT:CLK_4HZ":
                endpoints[side]={"external":"UNO_D8"}
                labels[side]="Arduino Uno D8"
            elif ep.startswith("RAIL:"):
                other=w["from" if side=="to" else "to"]
                p=self.ics[other[0]]["pinHoles"][str(other[1])]
                row=("top" if p["row"]=="e" else "bot")+("+" if ep=="RAIL:VCC" else "-")
                endpoints[side]=self.rail(p["board"],row,p["col"])
        self.add_wire(num,w["net"],w["layer"],w["color"],endpoints["from"],endpoints["to"],
                      labels["from"],labels["to"],w["note"])

    def power(self):
        num=232
        def add(net,layer,a,b,la,lb,note):
            nonlocal num
            num+=1
            self.add_wire(num,net,layer,"red" if net=="VCC" else "black",a,b,la,lb,note)
        for b in BOARDS:
            for suffix,net in (("+","VCC"),("-","GND")):
                for end in ("top","bot"):
                    r=end+suffix
                    add(net,"bridge",self.rail(b,r,31,False),self.rail(b,r,32,True),
                        f"{b} {r} left",f"{b} {r} right","Bridge the center split in this rail.")
                add(net,"bridge",self.rail(b,"top"+suffix,3),self.rail(b,"bot"+suffix,3),
                    f"{b} top{suffix}",f"{b} bot{suffix}","Join upper and lower power buses.")
        for suffix,net,external in (("+","VCC","UNO_5V"),("-","GND","UNO_GND")):
            add(net,"feed",{"external":external},self.rail("L1","top"+suffix,3),
                EXTERNAL[external]["label"],"L1 input rail","Regulated 5 V supply and common ground from the Uno.")
            for src,dst in [("L1","L2"),("L2","L3"),("L3","L4"),("L1","R1"),("R1","R2"),("R2","R3"),("R3","R4")]:
                across=src[0]!=dst[0]
                a=self.rail(src,("top" if across else "bot")+suffix,61 if across else 7)
                b=self.rail(dst,"top"+suffix,3 if across else 7)
                add(net,"feed",a,b,f"{src} {net}",f"{dst} {net}","Power distribution jumper between boards.")
        for net,r,c,label in [("VCC","g",48,"SW-MORSE"),("GND","i",46,"R-PD"),("GND","i",10,"C-RC"),
                             ("GND","g",56,"SW-RESET"),("VCC","i",58,"R-RESET"),
                             ("VCC","d",49,"LED-N anode"),("VCC","d",57,"LED-C anode")]:
            side="top" if r in "abcde" else "bot"
            board="L1" if label=="C-RC" else "L4"
            a=self.rail(board,side+("+" if net=="VCC" else "-"),c)
            b=self.tap(hole(board,r,c))
            add(net,"panel",a,b,board+" "+net,label,"Power connection for the key, reset or indicator.")
        self.add_wire(num+1,"MORSE_SW","panel","orange",self.tap(hole("L4","g",50)),self.tap(hole("L1","h",5)),
                      "SW-MORSE pin 2 / R-PD","R-RC pin 1","Key signal to RC filter at the Schmitt receiver.")


def point_dist2(p,a,b):
    vx,vz=b[0]-a[0],b[1]-a[1]
    t=max(0,min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vz)/(vx*vx+vz*vz)))
    return (p[0]-a[0]-t*vx)**2+(p[1]-a[1]-t*vz)**2


def orient(a,b,p):
    return (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])


def close_planar(a,b,c,d,margin):
    if (max(a[0],b[0])+margin<min(c[0],d[0]) or max(c[0],d[0])+margin<min(a[0],b[0]) or
        max(a[1],b[1])+margin<min(c[1],d[1]) or max(c[1],d[1])+margin<min(a[1],b[1])):
        return False
    if orient(a,b,c)*orient(a,b,d)<0 and orient(c,d,a)*orient(c,d,b)<0:
        return True
    return min(point_dist2(p,x,y) for p,x,y in [(a,c,d),(b,c,d),(c,a,b),(d,a,b)]) < margin**2


def candidate_paths(a,b):
    """Use half-pitch offsets to leave every riser clear on the shared lattice."""
    dx=1 if a[0]<=b[0] else -1
    dz=1 if a[1]<=b[1] else -1
    def shift(p,sx,sz):
        return round(p[0]+sx*PITCH/2,3),round(p[1]+sz*PITCH/2,3)
    # Pair the same offset on aligned ends. Other combinations allow side changes.
    for fx,fz in [(dx,dz),(dx,-dz),(-dx,dz),(-dx,-dz)]:
        for tx,tz in [(-fx,-fz),(fx,fz),(-fx,fz),(fx,-fz)]:
            p,q=shift(a,fx,fz),shift(b,tx,tz)
            for elbow in ((p[0],q[1]),(q[0],p[1])):
                yield [k for k,_ in itertools.groupby((a,p,elbow,q,b))]


def route(wires):
    levels=[]
    # Fit each short connection at the lowest usable elevation first.
    for w in sorted(wires,key=lambda w:(math.dist(coord(w["from"]),coord(w["to"])),w["id"])):
        a,b=coord(w["from"]),coord(w["to"])
        paths=sorted(candidate_paths(a,b),key=length)
        paths=[list(itertools.pairwise(k)) for k in paths]
        levels.append([])
        placed=False
        for level,occupied in enumerate(levels):
            for segs in paths:
                if any(close_planar(p,q,r,s,PROFILE["wireOuterDiameterMm"]) for p,q in segs for r,s in occupied):
                    continue
                if any(close_planar(p,q,r,s,PROFILE["wireOuterDiameterMm"]) for j,(p,q) in enumerate(segs) for r,s in segs[j+2:]):
                    continue
                occupied.extend(segs)
                h=14+level*2
                pts=[(a[0],0,a[1]),(a[0],h,a[1])]
                pts.extend((q[0],h,q[1]) for _,q in segs)
                pts.append((b[0],0,b[1]))
                w.update(points=pts,lengthMm=round(length(pts),1),heightMm=h)
                allowance=sum(PROFILE["externalTrimMm"] if "external" in e else PROFILE["insertionMm"]
                              for e in (w["from"],w["to"]))
                w["cutLengthMm"]=round(w["lengthMm"]+allowance,1)
                placed=True
                break
            if placed:
                break
        if not placed:
            raise ValueError(f"No route found for wire {w['id']}")
        if not levels[-1]:
            levels.pop()


def package_geometry(m):
    """Nominal maximum body envelopes and formed leads for the specified footprints."""
    for ic in m.ics.values():
        b=BOARDS[ic["board"]]
        near=b["x"]+(ic["col"]-32)*PITCH
        pin_span=(ic["pins"]//2-1)*PITCH
        ic["body"]=dict(center=[round(near+pin_span/2,3),2.4,b["z"]],size=[round(pin_span+3.3,3),4.6,7.15])
    for c in m.components:
        a,b=map(coord,c["terminals"])
        x,z=(a[0]+b[0])/2,(a[1]+b[1])/2
        if c["id"].startswith(("C-L","C-R1","C-R2","C-R3","C-R4")):
            size=[5.0,4.6,2.8]
            base=6.5
        elif c["id"]=="C-BULK":
            size=[4.0,8.0,4.0]
            base=0.5
        elif c["kind"]=="switch":
            size=[6.0,4.0,3.5]
            base=0.8
        elif c["kind"]=="led":
            size=[3.0,5.0,3.0]
            base=1.4
        elif c["kind"]=="resistor":
            size=[6.3,2.3,2.3]
            base=1.2
        else:
            size=[4.6,4.6,2.8]
            base=1.0
        center=[round(x,3),round(base+size[1]/2,3),round(z,3)]
        c["body"]=dict(center=center,size=size)
        for term,(tx,tz) in zip(c["terminals"],(a,b)):
            # Axial resistors connect at both end faces; radial parts enter the underside.
            if c["kind"]=="resistor":
                sign=1 if tx>x else -1
                points=[(tx,0,tz),(tx,center[1],tz),(round(x+sign*size[0]/2,3),center[1],round(z,3))]
            else:
                travel=min(1.15,math.dist(a,b)/2)
                dist=math.dist((tx,tz),(x,z))
                exit_x=round(x+(tx-x)*travel/dist,3)
                exit_z=round(z+(tz-z)*travel/dist,3)
                points=[(tx,0,tz),(tx,base,tz),(exit_x,base,exit_z)]
            term["points"]=[q for q,_ in itertools.groupby(points)]


def build():
    m=BoardModel(json.loads((ROOT/"tools/source-netlist.json").read_text(encoding="utf-8")))
    package_geometry(m)
    route(m.wires)
    return dict(profile=PROFILE,boards=list(BOARDS.values()),ics=list(m.ics.values()),
                components=m.components,externalTerminals=list(EXTERNAL.values()),
                logicalWires=m.logical,wires=m.wires)


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check",action="store_true",help="check that the released JSON matches the generated model")
    args=ap.parse_args()
    out=ROOT/"breadboard-layout.json"
    result=build()
    # One record per line so individual physical connections remain diffable.
    rows=[]
    for key,val in result.items():
        dump=lambda x:json.dumps(x,ensure_ascii=False,separators=(",",":"))
        body=("[\n    "+",\n    ".join(dump(x) for x in val)+"\n  ]") if isinstance(val,list) else dump(val)
        rows.append(f'  "{key}": '+body)
    data=("{\n"+",\n".join(rows)+"\n}\n").encode()
    if args.check:
        if not out.exists() or out.read_bytes()!=data:
            raise SystemExit("breadboard-layout.json differs from generated data")
    else:
        out.write_bytes(data)
    print(f"{len(result['boards'])} boards, {len(result['ics'])} ICs, {len(result['components'])} components, "
          f"{len(result['wires'])} jumpers; {max(w['heightMm'] for w in result['wires'])} mm highest route")

if __name__=="__main__":
    main()
