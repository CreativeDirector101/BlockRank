"""Phone report with three pins per detail page. No network, filesystem, executable actions or extra dependencies."""
from urllib.parse import quote
from textwrap import wrap
from zlib import compress


def make_pdf(cover: bytes, report: dict) -> bytes:
    """Embed the 1260 × 2238 RGB JPEG and draw searchable detail pages in points."""
    if not cover.startswith(b'\xff\xd8'):
        raise ValueError('JPEG cover required')
    layout=report['_layout']
    pos=list(layout)
    names=[v['name'] for v in layout.values()]
    count=report['_pages']
    summary=count-2
    kids=' '.join(f'{i+5} 0 R' for i in range(count))
    apple=report.get('platform')=='apple'
    pts = {p['pos']: p for p in report['points']}
    items = [pts[k] for k in pos]
    white, ink, teal, grey, mist = 'ffffff', '112f2d', '006449', '45625f', 'e1ebe5'
    objs = [b'<< /Type/Catalog /Pages 2 0 R >>',
            f'<< /Type/Pages /Count {count} /Kids [{kids}] >>'.encode()]
    for suffix in ('', '-Bold'):
        objs.append(f'<< /Type/Font /Subtype/Type1 /BaseFont/Helvetica{suffix} /Encoding/WinAnsiEncoding >>'.encode())
    objs.extend([None]*count)

    def stream(blob, meta='/Filter/FlateDecode'):
        objs.append(f'<<{meta} /Length {len(blob)}>>\nstream\n'.encode()+blob+b'\nendstream')
        return len(objs)

    stream(cover, '/Type/XObject /Subtype/Image /Width 1260 /Height 2238 /ColorSpace/DeviceRGB /BitsPerComponent 8 /Filter/DCTDecode')
    ops, links = ['q 420 0 0 746 0 0 cm /Cover Do Q'], []

    def link(x, y, w, h, page=1, coords=None):
        dest = f'/Dest [{page+4} 0 R /Fit]'
        if coords is not None:
            lat, lon = coords
            coord=f'{float(lat):.6f}%2C{float(lon):.6f}'
            url=('https://maps.apple.com/search?center='+coord+'&query='+quote(report['keyword'],safe='')
                 if apple else 'https://www.google.com/maps/search/?api=1&query='+coord)
            dest = f'/A << /S/URI /URI ({url}) >>'
        links.append(f'<< /Type/Annot /Subtype/Link /Border [0 0 0] /Rect [{x} {746-y-h} {x+w} {746-y}] {dest} >>')

    def done(n):
        ref = stream(compress(('\n'.join(ops)).encode('ascii')))
        objs[3+n] = (f'<< /Type/Page /Parent 2 0 R /MediaBox [0 0 420 746] /Contents {ref} 0 R '
                     f'/Resources << /Font << /F0 3 0 R /F1 4 0 R >> /XObject << /Cover {5+count} 0 R >> >> '
                     f'/Annots [{" ".join(links)}] >>').encode()
        links.clear()
        ops.clear()

    def rgb(col):
        return ' '.join(f'{c/255:.3f}' for c in bytes.fromhex(col))

    def box(x,y,w,h,color,r=0):
        col = rgb(color)
        path = f'{x+r} {746-y-h+r} {w-2*r} {h-2*r} re'
        ops.append(f'q {col} rg {col} RG 1 j {2*r} w {path} B Q')

    def text(x,y,s,size=12,bold=0,col=ink,w=377):
        # Hex strings keep arbitrary listing text out of the PDF operators.
        b = ' '.join(str(s).split()).encode('cp1252','replace')
        def width(c):
            if c in " .:;'iIl!|,": return .34
            if c in '0123456789abcdefghknopqsuvxyz': return .62
            if c in 'trfj-()/': return .45
            if c in 'ABCDEFGHJKLNOPQRSTUVXYZ': return .79
            return 1
        units = sum(map(width,map(chr,b)))
        size = max(10,min(size,w/max(1,units)))
        if size*units>w:
            cut = 0
            room = w/size-1.1
            for ch in b:
                room -= width(chr(ch))
                if room<0: break
                cut+=1
            b = b[:cut]+b'\x85'
        ops.append(f'BT /F{bold} {size:.2f} Tf {rgb(col)} rg {x} {746-y} Td <{b.hex()}> Tj ET')

    def header(title):
        box(0,0,420,746,'f6f8f4')
        for k in range(3): box(20+k*7,27-k*5,5,8+k*5,teal,2)
        text(46,35,report.get('_brand','BlockRank'),19,1,w=241)
        text(319,32,'‹  Back to map',11,1,teal)
        link(294,6,112,40)
        box(20,49,380,1,mist)
        text(20,88,title,25,1)
        text(20,111,report['listing']['business']+'   /   “'+report['keyword']+'”',13,0,grey)

    def footer(n):
        box(20,708,380,1,mist)
        text(20,730,('Saved  ·  ' if report.get('saved') else '')+report['stamp'],11,0,grey,322)
        text(357,730,f'{n:02} / {count:02}',10,1,grey)
        done(n)

    half={1:53,3:43,5:30}[report['size']]
    for i,cell in enumerate(layout.values()):
        link(cell['x']-half,cell['y']-half,half*2,half*2,2+i//3)
    link(20,658,380,47,summary)
    link(20,560,190,95,summary+1)
    link(210,560,190,95,summary+2)
    done(1)

    for row in range(summary-2):
        start=row*3
        if len(items)==9 and report['size']==3:
            title=['North of the shop','West to east','South of the shop'][row]
        elif len(items)==1:
            title='At the storefront'
        else:
            title='Locations '+str(start+1)+'–'+str(min(start+3,len(items)))+' of '+str(len(items))
        header(title)
        for i,p in enumerate(items[start:start+3]):
            index=start+i
            val, rank = p['value'], p['rank']
            hue = ('007b51' if rank<=3 else 'f4c654' if rank<=5 else 'a94121') if rank else ('657674' if val=='?' else 'a94121')
            y = 130+i*191
            box(20,y,380,178,white,13)
            box(34,y+12,42,35,hue,10)
            text(43,y+35,val,14,1,ink if hue=='f4c654' else white,32)
            text(87,y+26,names[index],17,1,ink,211)
            text(87,y+43,f"{p['returned']} results returned",11,0,grey)
            xy = p.get('coords')
            if xy and len(xy)==2 and all(type(z) in (int,float) and abs(z)<=cap for z,cap in zip(xy,(90,180))):
                text(317,y+32,'Open map  ›',11,1,teal)
                link(300,y+7,95,43,coords=xy)
            box(36,y+57,348,1,mist)
            leaders = [(k,t) for k,t in p['leaders'] if 1<=k<=3][:3]
            for j,(k,t) in enumerate(leaders):
                text(37,y+79+j*23,f'#{k}',12,1,teal)
                text(65,y+79+j*23,t,13,int(rank==k),ink,317)
            if not leaders: text(36,y+91,'No leading listings verified.',12,0,grey)
            note = ('Your listing ranked '+val+'.' if rank else
                    'Your listing was outside the top '+val[1:]+'.' if val in ('>5','>20') else
                    'Outside the top 3. The top 5 is inconclusive.' if {a for a,_ in leaders}=={1,2,3} else
                    'Too few results to establish your rank.')
            text(36,y+158,note,12,1,grey,348)
        if len(items)-start<3:
            y=130+191*(len(items)-start)
            box(20,y,380,143,mist,13)
            text(36,y+34,'Reading these results',17,1)
            text(36,y+63,'Each rank reflects this search at a specific point.',13)
            text(36,y+85,'A question mark means the rank could not be verified.',13)
            text(36,y+117,'Tap for competitor comparisons  ›',13,1,teal)
            link(20,y,380,143,summary)
        footer(row+2)

    info=report.get('insights',{})
    hist=report.get('history',{})
    mint='bbf2cf'

    def copy(x,y,s,length,lines,w=342,col=ink):
        rows=wrap(s,length)
        if len(rows)>lines: rows[lines-1]=rows[lines-1].rstrip()+'…'
        for i,row in enumerate(rows[:lines]):
            text(x,y+i*18,row,13,0,col,w)

    def nav(n):
        for i,k in enumerate(j for j in (summary,summary+1,summary+2) if j!=n):
            x=20+194*i
            box(x,654,186,38,teal if i else mist,9)
            text(x+17,678,['Competitors','Action plan','Scan history'][k-summary]+'   ›',13,1,white if i else teal)
            link(x,654,186,38,k)
        footer(n)

    header('Visibility and competitors')
    for i,n in enumerate((3,5)):
        a,b = report[f'top{n}']
        y = 132+69*i
        box(20,y,380,61,white,12)
        text(35,y+25,f'Top {n}',16,1)
        text(35,y+45,f'{a} of {b} measurable pins' if b else 'No measurable pins',12,0,grey)
        step=min(32,172//len(items))
        for k in range(len(items)):
            box(215+step*k,y+16,step-2,29,teal if k<a else 'bbd1ca' if k<b else 'eef1ed',min(4,(step-2)//2))
    text(20,284,'Green shows matches. Pale pins had too few results.',12,0,grey)
    rivals=info.get('leaders',[])[:7]
    text(20,323,'Who appears most often?',19,1)
    text(20,344,'Top 3 and first place count pins for each distinct listing.',12,0,grey)
    def row(y,xx,values,title=False):
        for i,(x,s) in enumerate(zip(xx,values)):
            text(x,y,s,10 if title else 12,int(not title and i<2),
                 grey if title else teal if i==1 else ink,(xx+[400])[i+1]-x-6)
    xx=[30,198,242,286,344]
    row(370,xx,['Competitor','Top 3','First','Stars','Reviews'],True)
    for i,r in enumerate(rivals):
        y=381+36*i
        box(20,y,380,32,white,6)
        reviews=r.get('reviews')
        row(y+21,xx,[r['name'],r['top3'],r['wins'],r.get('rating') or '–',
                    f'{reviews:,}' if reviews is not None else '–'])
    if not rivals: text(20,408,'No competitor listings verified.',13,0,grey)
    nav(summary)

    header('Your action plan')
    box(20,134,380,133,ink,14)
    focus=info.get('focus') or 'Where to start'
    text(37,164,focus,18,1,mint)
    comparison=info.get('comparison') or 'No position available for comparison.'
    copy(37,192,comparison.removeprefix(focus+' · '),49,4,col=white)
    text(20,303,'What to check next',19,1)
    steps=info.get('steps',[])
    for i,s in enumerate(steps[:3]):
        y=319+92*i
        box(20,y,380,84,white,11)
        box(34,y+17,31,31,mist,9)
        text(46,y+38,i+1,14,1,teal)
        copy(78,y+26,s,45,3,305)
    if not steps: text(20,350,'No recommendations available for this scan.',12,0,grey)
    copy(20,612,'Search results vary by time and place. Rankings alone cannot explain why one shop leads another.',61,2,377,grey)
    nav(summary+1)

    header('Scan history')
    scans=hist.get('entries') or [dict(stamp=report['stamp'],shop=pts['Shop']['value'],
                                      top3=report['top3'],top5=report['top5'])]
    box(20,132,380,165,ink,14)
    text(36,160,'Latest comparison' if len(scans)>1 else 'First observation',17,1,mint)
    copy(36,186,hist.get('answer') or 'No previous comparison available.',49,6,col=white)
    text(20,329,'Recent scans',18,1)
    xx=[30,225,282,342]
    row(354,xx,['Newest first','Shop','Top 3','Top 5'],True)
    for i,rec in enumerate(reversed(scans[-5:])):
        y=364+34*i
        box(20,y,380,30,white,6)
        ratios=[f'{a} / {b}' if b else '–' for a,b in (rec['top3'],rec['top5'])]
        row(y+20,xx,[rec['stamp'],rec['shop'],*ratios])
    if len(scans)>1:
        for i,k in enumerate(['improved','declined']):
            text(20,549+23*i,k.capitalize(),12,1,teal if i==0 else 'a94121')
            text(98,549+23*i,', '.join(hist.get(k,[])) or 'None confirmed',12,0,ink,300)
    else:
        text(20,448,'How to compare',17,1)
        copy(20,474,'Repeat the same search from the same points at a similar time. Compare the shop rank and how often it appears in the top three.',56,4,377)
    copy(20,611,'Each fraction shows matches out of measurable pins. Check the totals before comparing two dates.',60,2,377,grey)
    nav(summary+2)

    buf = bytearray(b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
    xref = ['0000000000 65535 f \n']
    for i,obj in enumerate(objs,1):
        xref.append(f'{len(buf):010d} 00000 n \n')
        buf.extend(f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n')
    buf.extend((f'xref\n0 {len(xref)}\n'+''.join(xref)+
                f'trailer\n<< /Size {len(xref)} /Root 1 0 R >>\nstartxref\n{len(buf)}\n%%EOF\n').encode())
    return bytes(buf)
