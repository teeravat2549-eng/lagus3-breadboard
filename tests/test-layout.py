"""Audit the released board model using socket continuity, independent of UI rendering."""
import collections
import itertools
import json
import math
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


def strip(e):
    if "external" in e:
        return ("external", e["external"])
    board, row, col = (e[k] for k in ("board", "row", "col"))
    if len(row) > 1:
        return board, row, int(col >= 32)
    return board, "lower" if row in "fghij" else "upper", col


class LayoutTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = json.loads((ROOT / "breadboard-layout.json").read_text(encoding="utf8"))
        cls.ics = {i["id"]: i for i in cls.d["ics"]}
        cls.wires = {w["id"]: w for w in cls.d["wires"]}

    def pin(self, name, num):
        i = self.ics[name]
        half = i["pins"] // 2
        return dict(board=i["board"], row="f" if num <= half else "e",
                    col=i["col"] + (num-1 if num <= half else i["pins"]-num))

    def test_holes_and_ic_placement(self):
        p = self.d["profile"]
        boards = {b["id"] for b in self.d["boards"]}
        self.assertEqual(boards, {f"{s}{i}" for s in "LR" for i in range(1, 5)})
        self.assertEqual(10 * p["cols"] + 4 * len(p["railCols"]), 830)
        occupied = {}
        def claim(e, owner):
            if "external" in e:
                key = ("external", e["external"])
            else:
                b, r, c = (e[k] for k in ("board","row","col"))
                self.assertIn(b, boards)
                self.assertIn(r, p["rowZ"])
                self.assertIn(c, p["railCols"] if len(r)>1 else range(1,64))
                key = b, r, c
            self.assertNotIn(key, occupied, f"{owner} / {occupied.get(key)}")
            occupied[key] = owner
        self.assertEqual(len(self.ics), 24)
        for i in self.ics.values():
            for num in range(1, i["pins"]+1):
                claim(self.pin(i["id"], num), (i["id"],num))
        for c in self.d["components"]:
            for e in c["terminals"]:
                claim(e,c["id"])
        for w in self.d["wires"]:
            claim(w["from"],w["id"])
            claim(w["to"],w["id"])

    def test_socket_continuity(self):
        parent = {}
        def find(n):
            parent.setdefault(n,n)
            while parent[n] != n:
                n = parent[n]
            return n
        def node(e):
            return find(strip(e))
        for w in self.d["wires"]:
            parent[node(w["from"])] = node(w["to"])
        pins = {k:node({"external":v}) for k,v in [("VCC","UNO_5V"),("GND","UNO_GND"),("CLK_4HZ","UNO_D8")]}
        self.assertEqual(len(set(pins.values())),3)
        alias = {"TIE_VCC":"VCC","TIE_GND":"GND","LED_N":"S6","LED_C":"S7"}
        def check(net,n):
            k=alias.get(net,net)
            self.assertEqual(pins.setdefault(k,n),n,f"open {net}")
        for w in self.d["wires"]:
            check(w["net"],node(w["from"]))
        self.assertEqual(len(pins),len(set(pins.values())),"different nets tied")
        for w in self.d["logicalWires"]:
            for side in ("from","to"):
                ep=w[side]
                if isinstance(ep,list):
                    check(w["net"],node(self.pin(*ep)))
        for i in self.ics.values():
            check("VCC",node(self.pin(i["id"],i["pins"])))
            check("GND",node(self.pin(i["id"],i["pins"]//2)))
        for b in self.d["boards"]:
            for r,c in itertools.product(("top+","top-","bot+","bot-"), (3,61)):
                check("VCC" if r.endswith("+") else "GND",node(dict(board=b["id"],row=r,col=c)))
        for c in self.d["components"]:
            for e in c["terminals"]:
                check(e["net"],node(e))
        self.assertEqual(len(pins),len(set(pins.values())),"component terminal short")

    def test_inventory_and_passives(self):
        reused=collections.Counter(i["part"] for i in self.ics.values() if i["reused"])
        self.assertEqual(reused,{"74HC04":3,"74HC74":1,"74LS32":3})
        self.assertEqual({i["id"] for i in self.ics.values() if i["part"]=="74LS32"},{"R2-U1","R3-U2","R4-U3"})
        self.assertEqual(self.ics["R1-U3"]["part"],"74HCT08")
        self.assertEqual(self.ics["L3-U3"]["part"],"74HCT175")
        comps={c["id"]:c for c in self.d["components"]}
        for i in self.ics.values():
            cap=comps["C-"+i["id"]]
            self.assertEqual(cap["value"],"100 nF")
            self.assertEqual([strip(e) for e in cap["terminals"]],[strip(self.pin(i["id"],n)) for n in (i["pins"],i["pins"]//2)])
        expected={"SW-MORSE":("VCC","MORSE_SW"),"R-PD":("MORSE_SW","GND"),"R-RC":("MORSE_SW","MORSE_RAW"),"C-RC":("MORSE_RAW","GND"),
                  "SW-RESET":("RST_N","GND"),"R-RESET":("VCC","RST_N"),"C-BULK":("VCC","GND")}
        for key in "NC":
            expected[f"LED-{key}"]=("VCC",f"LED_{key}_R")
            expected[f"R-LED-{key}"]=(f"LED_{key}_R",f"LED_{key}_K")
        for name,nets in expected.items():
            self.assertEqual(tuple(e["net"] for e in comps[name]["terminals"]),nets)
        for key in "NC":
            self.assertEqual(comps["R-LED-"+key]["value"],"1.5 kΩ")

    def test_jumper_clearance(self):
        from route_clearance import check_geometry
        self.assertEqual(check_geometry(self.d),[])

    def test_package_clearance(self):
        from route_clearance import check_packages
        self.assertEqual(check_packages(self.d),[])

    def test_routes(self):
        self.assertEqual(len(self.wires),len(self.d["wires"]))
        self.assertEqual([w["id"] for w in self.d["logicalWires"]],list(range(1,233)))
        ext={e["id"]:e for e in self.d["externalTerminals"]}
        boards={b["id"]:b for b in self.d["boards"]}
        p=self.d["profile"]
        def coords(e):
            if "external" in e:
                s=ext[e["external"]]
                return [s["x"],0,s["z"]]
            b=boards[e["board"]]
            return [b["x"]+(e["col"]-32)*p["pitchMm"],0,b["z"]+p["rowZ"][e["row"]]]
        for w in self.wires.values():
            pts=w["points"]
            self.assertLess(math.dist(pts[0],coords(w["from"])),.001)
            self.assertLess(math.dist(pts[-1],coords(w["to"])),.001)
            allowance=sum(p["externalTrimMm"] if "external" in e else p["insertionMm"] for e in (w["from"],w["to"]))
            self.assertEqual(w["cutLengthMm"],round(w["lengthMm"]+allowance,1))
            self.assertAlmostEqual(w["lengthMm"],sum(math.dist(a,b) for a,b in itertools.pairwise(pts)),delta=.051)

if __name__ == "__main__":
    unittest.main(verbosity=2)
