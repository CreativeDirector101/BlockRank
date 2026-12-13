"""Optional public TIGERweb roads. Only a coarse rectangle leaves the renderer."""
import json, math, os, threading, time
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, build_opener
from PIL import Image, ImageDraw, ImageFont

_TIGER='https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation_LargeScale/MapServer/'

class _FixedHost(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def _tiger_cover(bounds):
    # Primary, secondary and local roads, with one shared wait budget even on a DNS stall.
    args=urlencode(dict(geometry=bounds,geometryType='esriGeometryEnvelope',
        inSR=4326,outSR=4326,spatialRel='esriSpatialRelIntersects',outFields='NAME',
        returnGeometry='true',geometryPrecision=6,maxAllowableOffset='0.000015',f='json'))
    layers={}
    def read_layer(i):
        try:
            url=_TIGER+str(i)+'/query?'+args
            with build_opener(_FixedHost()).open(url,timeout=3) as resp:
                data=resp.read(2000001)
                if len(data)>2000000:return
            layer=json.loads(data)
            if layer.get('exceededTransferLimit') or layer['spatialReference']['wkid']!=4326:return
            layers[i]=layer['features']
        except Exception:
            pass
    deadline=time.monotonic()+3.5
    jobs=[threading.Thread(target=read_layer,args=(i,),daemon=True) for i in (2,1,0)]
    for job in jobs:job.start()
    for job in jobs:job.join(max(0,deadline-time.monotonic()))
    return layers.copy()

def paint_streets(image,pts):
    """Add light roads beneath the pins. Any failure leaves the original canvas intact."""
    if os.getenv('BLOCKRANK_STREETS')!='1':return ''
    try:
        lat,lon=pts['Shop']['coords']
        dx,dy=pts['E']['coords'][1]-lon,pts['N']['coords'][0]-lat
        if not (17<=lat<=72 and -179<lon<-64 and .003<dx<.05 and .003<dy<.02):return ''
        bounds=(math.floor((lon-190*dx/113)*100),math.floor((lat-177*dy/113)*100),
                math.ceil((lon+190*dx/113)*100),math.ceil((lat+166*dy/113)*100))
        layers=_tiger_cover(','.join(f'{n/100:.2f}' for n in bounds))
        surface=Image.new('RGB',(1140,1029),'#E6EFEC')
        draw=ImageDraw.Draw(surface)
        def project(point):
            x,y=point[:2]
            if not (-180<=x<=180 and -90<=y<=90):raise ValueError('invalid road geometry')
            return round(570+339*(x-lon)/dx),round(498-339*(y-lat)/dy)
        segments,names={},{}
        for i in (2,1,0):
            for feature in layers.get(i,[]):
                name=' '.join(str(feature.get('attributes',{}).get('NAME') or '').split())[:32]
                for path in feature['geometry']['paths']:
                    points=list(map(project,path))
                    if len(points)<2:continue
                    for a,b in zip(points,points[1:]):
                        if max(a[0],b[0])<0 or min(a[0],b[0])>1140:continue
                        if max(a[1],b[1])<0 or min(a[1],b[1])>1029:continue
                        segments[a,b]=i
                        if name:
                            names.setdefault(name,[]).append((math.dist(a,b),a,b,i))
        if not segments:return ''
        for border in (True,False):
            for line,kind in segments.items():
                draw.line(line,'#D3E3DD' if border else '#FDFEFC',(14,11,5)[kind]+4*border)
        font=ImageFont.truetype('DejaVuSans.ttf',27)
        def score(k):
            return sum(min(160,length)*(3-i) for length,a,b,i in names[k])
        labels=[]
        for name in sorted(names,key=score,reverse=True):
            w=draw.textlength(name,font=font)/2+8
            if w>124:continue
            for _,a,b,i in sorted(names[name],reverse=True):
                x=(a[0]+b[0])/2
                y=(a[1]+b[1])/2
                if not (w+18<x<1122-w and 38<y<995):continue
                if x+w>992 and y<160:continue
                if any(abs(x-col)<w+142 and -128<y-row<179
                       for col in (231,570,909) for row in (159,498,837)):continue
                if any(math.hypot(x-u,y-v)<280 for u,v in labels):continue
                draw.text((x,y),name,anchor='mm',font=font,fill='#4F746D',
                          stroke_width=6,stroke_fill='#FDFEFC')
                labels.append((x,y))
                break
            if len(labels)==3:break
        mask=Image.new('L',surface.size)
        ImageDraw.Draw(mask).rounded_rectangle((0,0,1139,1028),42,fill=255)
        image.paste(surface,(60,465),mask)
        return 'Streets from U.S. Census Bureau TIGERweb'
    except Exception:
        return ''
