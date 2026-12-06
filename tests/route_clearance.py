"""Minimum center-line clearance between straight 3D jumper segments (mm)."""
import collections
import itertools
import math


def dot(a,b):
    return sum(x*y for x,y in zip(a,b))


def sub(a,b):
    return tuple(x-y for x,y in zip(a,b))


def segment_distance_sq(p,q,r,s):
    """Convex quadratic on a unit square: check four edges and an interior critical point."""
    u,v,w=sub(q,p),sub(s,r),sub(p,r)
    uu,vv,uv,uw,vw=dot(u,u),dot(v,v),dot(u,v),dot(u,w),dot(v,w)
    def clamp(t):
        return max(0,min(1,t))
    cases=[(0,clamp(vw/vv)),(1,clamp((vw+uv)/vv)),
           (clamp(-uw/uu),0),(clamp((uv-uw)/uu),1)]
    den=uu*vv-uv*uv
    if den > 1e-8:
        a,b=(uv*vw-vv*uw)/den,(uu*vw-uv*uw)/den
        if 0<a<1 and 0<b<1:
            cases.append((a,b))
    return min(sum((w[i]+a*u[i]-b*v[i])**2 for i in range(3)) for a,b in cases)


def check_geometry(d):
    margin=d["profile"]["wireOuterDiameterMm"]
    occupied=collections.defaultdict(list)
    near=[]
    # Spatial binning for candidate generation only. The final distance is analytic.
    for wire in d["wires"]:
        for a,b in itertools.pairwise(wire["points"]):
            box=tuple((min(q)-margin/2,max(q)+margin/2) for q in zip(a,b))
            bins=list(itertools.product(*(range(math.floor(lo/15),math.floor(hi/15)+1) for lo,hi in box)))
            seen=set()
            for key in bins:
                for entry in occupied[key]:
                    owner,c,e,oldbox=entry
                    if owner==wire["id"] or id(entry) in seen:
                        continue
                    seen.add(id(entry))
                    if any(lo1>hi2 or lo2>hi1 for (lo1,hi1),(lo2,hi2) in zip(box,oldbox)):
                        continue
                    ds=segment_distance_sq(a,b,c,e)
                    if ds<(margin-1e-6)**2:
                        near.append((owner,wire["id"],round(math.sqrt(ds),3)))
            current=(wire["id"],a,b,box)
            for key in bins:
                occupied[key].append(current)
    return near

def box_hits_segment(body,a,b,radius):
    """Conservative rectangular clearance expansion for the jacket or component lead."""
    t0,t1=0,1
    for center,size,v,w in zip(body["center"],body["size"],a,b):
        lo,hi=center-size/2-radius,center+size/2+radius
        if abs(w-v)<1e-7:
            if v<lo or v>hi:
                return False
        else:
            start,end=sorted(((lo-v)/(w-v),(hi-v)/(w-v)))
            t0,t1=max(t0,start),min(t1,end)
            if t0>t1:
                return False
    return True


def check_packages(d):
    bodies=[(i["id"],i["body"]) for i in d["ics"]+d["components"]]
    issues=[]
    for j,(name,x) in enumerate(bodies):
        for owner,y in bodies[j+1:]:
            if all(abs(a-b)<(u+v)/2 for a,b,u,v in zip(x["center"],y["center"],x["size"],y["size"])):
                issues.append((name,owner,"body overlaps body"))
    segs=[]
    for w in d["wires"]:
        segs.extend((w["id"],a,b,d["profile"]["wireOuterDiameterMm"]/2) for a,b in itertools.pairwise(w["points"]))
    for c in d["components"]:
        for e in c["terminals"]:
            for a,b in itertools.pairwise(e["points"]):
                segs.append((c["id"],a,b,.3))
    for owner,a,b,radius in segs:
        for name,body in bodies:
            if owner!=name and box_hits_segment(body,a,b,radius):
                issues.append((owner,name,"segment crosses body"))
    # Model formed component leads as 0.6 mm OD. Check against other leads and jumpers.
    for i,(owner,a,b,radius) in enumerate(segs):
        if isinstance(owner,int):
            continue
        for name,c,e,r in segs[:i]:
            if name==owner:
                continue
            if any(max(x,y)+r+radius<min(z,t) or max(z,t)+r+radius<min(x,y) for x,y,z,t in zip(a,b,c,e)):
                continue
            if segment_distance_sq(a,b,c,e)<(r+radius-1e-6)**2:
                issues.append((owner,name,"segment touches discrete lead"))
    return issues
