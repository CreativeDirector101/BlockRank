"""BlockRank report renderer. Inputs are receipts from the owner-only scan."""
import csv, datetime, hashlib, io, json, math, os, re, sys, tempfile
from pathlib import Path
from urllib.parse import unquote
from zoneinfo import ZoneInfo
from PIL import Image, ImageDraw, ImageFont
from functools import lru_cache
from dashboard import dashboard
from portfolio import portfolio
from grid_render import grid_layout,grid_scale,grid_compare
from report_pdf import make_pdf
from insights import insights
from rank_history import rank_history
from street_map import paint_streets

ORDER = 'NW N NE W Shop E SW S SE'.split()
NAMES = dict(zip(ORDER,'Northwest North Northeast West Storefront East Southwest South Southeast'.split()))
INK,TEAL,GREY,BG,WHITE='#112F2D','#006449','#45625F','#F7F8F3','#FFFFFF'
GREEN,GOLD,RED,SILVER='#007B51','#F4C654','#A94121','#657674'
def clean(v,limit=200):
    return ' '.join(str(v if v!=None else '').split())[:limit]
def tiny(v,n=32):
    return v if len(v)<=n else v[:n-1].strip()+'…'
def fmt_time(q):
    dt=datetime.datetime.fromisoformat(q['sampled_at'].replace('Z','+00:00'))
    if not dt.tzinfo: raise ValueError('timestamp')
    state=re.search(r',\s*([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*(?:, USA)?$',q['listing']['address'])
    region=state[1] if state else ''
    tz='UTC'
    for zone,states in [('America/New_York','NY NJ MA VT NH RI PA DE MD DC CT ME OH GA VA SC NC WV'),('America/Chicago','IL WI IA MN MO AL AR MS LA OK'),('America/Denver','CO UT NM WY MT'),('America/Los_Angeles','CA WA NV'),('Pacific/Honolulu','HI')]:
        if region in states.split(): tz=zone
    try: dt=dt.astimezone(ZoneInfo(tz))
    except KeyError: dt=dt.astimezone(datetime.timezone.utc)
    return dt.strftime('%b %-d, %Y · %-I:%M %p %Z')
def prep(q):
    if q.get('state') not in ('complete','partial') or not q.get('queries_completed'):raise ValueError('no verified results')
    if not q['listing']['business'].strip() or not q['keyword'].strip():raise ValueError('identity')
    pts=grid_layout(q,NAMES)
    label=clean(q.get("report_brand"),40)
    q['_brand']=label or 'BlockRank' 
    for k,p in pts.items():
        r=p['rank']
        if r is not None:
            if type(r)!=int or not 1<=r<=20 or p['value']!='#'+str(r):raise ValueError('rank')
        elif p['value'] not in ('?','>5','>20'):raise ValueError('bound')
        if p['value']=='>5' and p['returned']<5 or p['value']=='>20' and p['returned']<20: raise ValueError('missing evidence')
        if 'rows' in p:
            rows=p['rows']
            if len(rows)!=p['returned'] or p['leaders']!=[r[:2] for r in rows[:3]]:raise ValueError('leader mismatch')
            if next((v[0] for v in rows if v[2]==q['listing']['place_id']),None)!=r:raise ValueError('identity mismatch')
            if p['value'].startswith('>') and not set(range(1,int(p['value'][1:])+1))<={x[0] for x in rows}:raise ValueError('gap')
    for n in (3,5):
        found=sum((p['rank'] or 99)<=n for p in pts.values())
        eligible=sum(p['value']!='?' or (n==3 and {i for i,_ in p['leaders']}=={1,2,3}) for p in pts.values())
        q['top'+str(n)]=[found,eligible]
    q['stamp']=fmt_time(q)
    center=pts['Shop']
    other=[p for k,p in pts.items() if k!='Shop' and p['value']!='?']
    other.sort(key=lambda p:(p['pos'] not in ('W','E','N','S'),p['rank'] is None,p['value']==center['value'],abs(4-(p['rank'] or 100)),q['_layout'][p['pos']]['distance']))
    main={'?':'Storefront rank unclear','>5':'Outside the top 5 at the shop','>20':'Outside the top 20 at the shop'}.get(center['value'],center['value']+' at the shop')
    compare,leader='',''
    if other:
        t=other[0]
        pos=grid_compare(q,t['pos'])
        compare={'>5':'Outside the top 5','>20':'Outside the top 20'}.get(t['value'],t['value'])+' '+pos
        name=next((x[1] for x in t['leaders'] if x[0]==1),None)
        if name and t['rank']!=1:leader=tiny(clean(name),31)+' leads there.'
    q['headline']=main+'. '+compare+('.' if compare else '')
    value=q.get('cost_usd')
    q['cost']=('Saved result' if q.get('saved') else ('%g¢ Monid data'%(value*100) if type(value) in (int,float) and math.isfinite(value) and 0<=value<=.05 else 'Cost unconfirmed'))
    a,b=q['top5'];note=(str(len(pts)-b)+' unclear' if b<len(pts) else 'all checked')
    q['blurb']=leader+(' ' if leader else '')+f'Top 5 at {a} of {b} measurable pins, {note}.' if b else 'No verified top-five result.'
    q['caption']=('Apple Maps · ' if q['platform']=='apple' else '')+tiny(clean(q['listing']['business']),50)+' · “'+tiny(clean(q['keyword']),34)+'”\n'+q['headline']+' '+leader+'\n'+q['stamp']+' · '+q['cost']
    return pts

@lru_cache(128)
def font(size,bold):
    for path in ['/usr/share/fonts/truetype/dejavu/DejaVuSans'+('-Bold' if bold else '')+'.ttf','/usr/share/fonts/truetype/liberation2/LiberationSans-'+('Bold' if bold else 'Regular')+'.ttf']:
        if os.path.isfile(path):return ImageFont.truetype(path,size)
    return ImageFont.load_default(size=size)

def draw(q,pts,pdf):
    img=Image.new('RGB',(1260,2238),BG)
    d=ImageDraw.Draw(img)
    def box(x,y,w,h,c,r=0):
        d.rounded_rectangle((3*x,3*y,3*(x+w),3*(y+h)),r*3,fill=c)
    def dot(a,b,r,c):d.ellipse(((a-r)*3,(b-r)*3,(a+r)*3,(b+r)*3),fill=c)
    def line(a,b,c,e,col='#D8E3DD',width=1):d.line((3*a,3*b,3*c,3*e),fill=col,width=max(1,round(width*3)))
    def text(x,y,s,n=12,b=False,col=INK,anchor='l',w=None):
        s=clean(s); z=int(n*3);face=font(z,b)
        if w:
            while z>min(31,int(n*3)) and d.textlength(s,font=face)>w*3:
                z-=1;face=font(z,b)
            while len(s)>1 and d.textlength(s,font=face)>w*3:s=s[:-2]+'…'
        d.text((x*3,y*3),s,fill=col,font=face,anchor=anchor+'s')
    for i,h in enumerate([8,13,19]):box(21+i*6.5,35-h,4.8,h,TEAL,1)
    text(45,35,q['_brand'],18,True,w=130)
    text(399,33,('Saved · ' if q.get('saved') else '')+q['stamp'],10.5,True,GREY,'r',240)
    line(20,49,400,49)
    text(20,88,q['listing']['business'],30,True,w=240)
    box(271,63,129,30,INK,15);text(335,83,'“'+q['keyword']+'”',13,True,WHITE,'m',109)
    text(21,111,q['listing']['address'],12,False,GREY,w=375)
    text(20,143,'Tap a pin for local results' if pdf else q['_provider'],11.5,True,TEAL)
    text(400,143,q['_spacing'],11,False,GREY,'r')
    box(20,155,380,343,'#E6EFEC',14)
    # Local features come only from returned coordinates, with north up.
    credit=''
    dots={}
    if all(p.get('coords') for p in pts.values()):
        lat,lon,sx,sy=grid_scale(q,pts)
        credit=paint_streets(img,{'Shop':pts['Shop'],'N':{'coords':[lat+113/sy,lon]},
                                 'E':{'coords':[lat,lon+113/sx]}})
        for p in pts.values():
            for a in p.get('rows',[]):
                if len(a)<5 or a[3] is None or a[4] is None or a[2] in dots:continue
                x=210+((a[4]-lon+180)%360-180)*sx;y=321-(a[3]-lat)*sy
                if 32<x<388 and 168<y<483:dots[a[2]]=(x,y)
    q['basemap']='Census TIGERweb' if credit else 'grid'
    for x,y in dots.values():dot(x,y,2.6,'#86A79E')
    n=q['size'];unit=64 if n==5 else 113;edge=n//2*unit
    for i in range(n):
        s=210-edge+i*unit
        for t in range(0,edge*2-1,6):
            line(s,321-edge+t,s,323-edge+t,'#89AFA8',.8)
            line(210-edge+t,s+111,212-edge+t,s+111,'#89AFA8',.8)
    text(380,190,'N',10,True,TEAL,'m')
    d.polygon([(1140,493),(1122,537),(1140,530),(1158,537)],fill=INK)
    for k,cell in q['_layout'].items():
        p=pts[k];r=p['rank'];v=p['value']
        hue=(GREEN if r<=3 else GOLD if r<=5 else RED) if r else (SILVER if v=='?' else RED)
        x,y=cell['x'],cell['y']
        rad=46 if n==1 else (18 if k=='Shop' else 16) if n==5 else (26 if k=='Shop' else 22)
        dot(x,y+2,rad+4,'#C5D6CF');dot(x,y,rad+3,WHITE);dot(x,y,rad,hue)
        z=32 if n==1 else 14 if n==5 else 19 if k=='Shop' else 17.5
        text(x,y+z*.35,v,z,True,INK if hue==GOLD else WHITE,'m',2*rad-2)
        name=cell['label'];w=d.textlength(name,font=font(32,True))/3+12
        if n==5 and k=='Shop':name='Shop';w=44
        h=15 if n==5 else 18
        box(x-w/2,y+rad+5,w,h,WHITE,8)
        text(x,y+rad+h+1,name,10.5,True,INK,'m')
    if n==1:
        text(210,223,'Search at the storefront',14,True,INK,'m')
        winner=next((t for i,t in pts['Shop']['leaders'] if i==1),'')
        if winner:
            box(46,424,328,36,WHITE,11)
            text(210,446,'#1   '+winner,13,True,TEAL,'m',305)
    for a,col,s in [(27,GREEN,'Top 3'),(105,GOLD,'#4–5'),(182,RED,'Outside top 5'),(312,SILVER,'Unclear')]:
        dot(a,517,5,col);text(a+10,521,s,11,True)
    source='Dots show sampled listings. '+(credit or 'North is up.')
    text(20,544,source,10.3,False,GREY,w=378)
    if not pdf:
        # A 3:4 image keeps the business name and result inside the Messages preview.
        panel=img.crop((0,155*3,1260,499*3))
        legend=img.crop((0,500*3,1260,531*3))
        img=Image.new('RGB',(1260,1680),BG)
        d=ImageDraw.Draw(img)
        for i,h in enumerate([7,11,16]):box(21+i*5.5,29-h,4,h,TEAL,1)
        text(42,29,q['_brand'],16,True,w=114)
        text(399,28,('Saved · ' if q.get('saved') else '')+q['stamp'],10.5,True,GREY,'r',255)
        text(20,62,q['listing']['business'],26,True,w=244)
        box(272,39,128,28,INK,14)
        text(336,58,'“'+q['keyword']+'”',12.5,True,WHITE,'m',108)
        text(21,82,q['listing']['address'],11.4,False,GREY,w=378)
        img.paste(panel,(0,94*3))
        img.paste(legend,(0,439*3))
        box(20,472,380,58,INK,11)
        text(33,495,q['headline'],15.5,True,WHITE,w=354)
        hit,den=q['top5']
        brief=f'Top 5 at {hit} of {den} measurable points' if den else 'Top 5 unclear'
        if den<len(pts):brief+=f' · {len(pts)-den} unclear'
        text(33,516,brief,11.4,False,'#DDFAEF',w=256)
        text(388,516,'Reply “Plan”',11.6,True,'#BBF2CF','r',90)
        text(20,549,q['_provider']+' · '+q['_spacing']+' · '+('US Census TIGERweb' if credit else 'Grid view'),10,False,GREY,w=312)
        text(400,549,q['cost'].replace(' data',''),10.5,True,TEAL,'r',84)
        return img
    for x,title,desc in [(20,'Action plan','Three next steps'),(214,'Scan history','Track your changes')]:
        box(x,563,186,92,INK,13)
        text(x+15,594,title+'  ›',15,True,'#BBF2CF',w=156)
        text(x+15,620,desc,12.4,False,WHITE,w=158)
    a,b=q['top3']
    text(20,685,f'Top 3 at {a} of {b} measurable pins' if b else 'Top 3 coverage unclear',11.7,True,w=231)
    text(400,685,'Compare shops  ›',11.5,True,TEAL,'r')
    line(20,708,400,708)
    text(20,731,q['_provider']+'   ·   '+q['cost'],10,False,GREY,w=315)
    text(400,731,f"01 / {q['_pages']:02}",10,True,GREY,'r')
    return img

def csvbytes(q):
    out=io.StringIO()
    w=csv.writer(out)
    def cell(t):
        if not isinstance(t,str):return t
        t=clean(t,800)
        return "'"+t if t.startswith(('=','+','-','@','＝','＋','－','＠')) else t
    w.writerow(['Observed UTC','Keyword','Point','Search latitude','Search longitude','Target rank or bound','Position','Listing','Address','Category','Rating','Review count','Apple Place ID' if q['platform']=='apple' else 'Google Place ID','Listing latitude','Listing longitude'])
    for p in q['points']:
        prefix=[p.get('observed') or q['sampled_at'],q['keyword'],q['_layout'][p['pos']]['name'],*p.get('coords',[None,None]),p['value']]
        for row in p.get('rows',p['leaders']):
            i,t,pid,lat,lon,rating,votes,address,cat=(row+[None]*9)[:9]
            w.writerow([cell(v) for v in prefix+[i,t,address,cat,rating,votes,pid,lat,lon]])
    return out.getvalue().encode('utf-8-sig')

def describe(q,folder=None):
    pts=prep(q)
    q['insights']=insights(q)
    q['history']=rank_history(q,folder)
    if folder is not None:portfolio(q,'record',folder=folder)
    return pts

def render(q,kind,folder=None):
    pts=describe(q,folder)
    if kind=='csv':return csvbytes(q)
    if kind=='html':return dashboard(q)
    if kind not in ('png','pdf'):raise ValueError('format')
    data=io.BytesIO()
    img=draw(q,pts,kind=='pdf')
    if kind=='pdf':
        img.save(data,'JPEG',quality=93,subsampling=0)
        return make_pdf(data.getvalue(),q)
    img.save(data,'PNG')
    return data.getvalue()

def publish(q,kind):
    if kind in ('keywords','profile','audit','portfolio','analytics'):
        describe(q,'.')
        return portfolio(q,kind)
    if kind in ('plan','trend','rivals'):
        describe(q,'.')
        plan=q['insights']
        if kind=='trend':answer=q['history']['answer']
        elif kind=='rivals':
            parts=[]
            for r in plan['leaders'][:4]:
                name=tiny(r['name'],36)
                parts.append(f"{name} · top 3 at {r['top3']}, first at {r['wins']}")
            answer="Nearby competitors by location count\n"+"\n".join(parts) if parts else 'No competitor listings were verified by ID.'
        else:answer=plan['answer']
        return dict(type=kind,answer=answer,stamp=q['stamp'],saved=bool(q.get('saved')),samples=len(q['history']['entries']))
    result=render(q,kind,'.')
    name='BlockRank-'+hashlib.sha256(result).hexdigest()[:14]+'.'+kind
    with tempfile.NamedTemporaryFile(dir='.',delete=False) as f:
        f.write(result)
    os.replace(f.name,name)
    return dict(path=name,bytes=len(result),caption=q['caption'],type=kind,
                top3=q['top3'],top5=q['top5'],saved=bool(q.get('saved')),
                basemap=q.get('basemap'),samples=len(q['history']['entries']),
                coverage='all returned listings' if all('rows' in p for p in q['points']) else 'saved leaders only')

def main(args):
    if args==['check']:
        print(json.dumps(dict(ready=True,formats=['png','pdf','csv','html','analytics'],analysis=['plan','rivals','trend','keywords','portfolio','profile','audit'])))
        return
    if len(args)!=2 or args[0] not in ('png','pdf','csv','html','analytics','plan','trend','rivals','keywords','portfolio','profile','audit'):raise ValueError('args')
    arg=args[1]
    if not re.fullmatch('[a-zA-Z0-9_.%~-]{1,125000}',arg):raise ValueError('invalid encoding')
    q=json.loads(unquote(arg,errors='strict'))
    print(json.dumps(publish(q,args[0]),ensure_ascii=False))

if __name__=='__main__':
    os.umask(0o077)
    try:main(sys.argv[1:])
    except Exception as error:
        print('Unable to verify or render the report ('+type(error).__name__+').',file=sys.stderr)
        sys.exit(2)
