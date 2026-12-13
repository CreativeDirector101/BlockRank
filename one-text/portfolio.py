"""Owner-only, conversation-local scan summaries. Store a fixed field list only."""
import csv, datetime, hashlib, io, json, os, sqlite3, tempfile, unicodedata
from pathlib import Path


def _br_string(s,n=700):
    return ' '.join(''.join(c for c in str(s) if unicodedata.category(c)!='Cf').split())[:n]


def _br_row(q):
    listing=q['listing']
    pid=listing.get('place_id')
    if q.get('state') not in ('partial','complete') or not pid or not q.get('queries_completed'):raise ValueError('No verified listing')
    pts=q['points']
    row=next((r for p in sorted(pts,key=lambda p:p['pos']!='Shop')
              for r in p.get('rows',[]) if len(r)>2 and r[2]==pid),[])
    stars,reviews,address,category=(row+[None]*9)[5:9]
    dt=datetime.datetime.fromisoformat(q['sampled_at'].replace('Z','+00:00'))
    if not dt.tzinfo:raise ValueError('No observation time')
    data=dict(utc=dt.astimezone(datetime.timezone.utc).isoformat(timespec='milliseconds'),
              stamp=q['stamp'],platform=q.get('platform') or 'google',place_id=pid,
              business=listing['business'],address=address or listing['address'],keyword=q['keyword'],
              size=q.get('size',3),spacing_miles=q.get('spacing_miles',.5),
              excluded=' '.join(sorted(q.get('exclude',[]))),pins=len(pts),
              shop=next((p['value'] for p in pts if p['pos']=='Shop'),'?'),
              top3=q['top3'][0],eligible3=q['top3'][1],top5=q['top5'][0],eligible5=q['top5'][1],
              rating=stars,reviews=reviews,category=category,hours=listing.get('hours'))
    return {k:_br_string(v) if isinstance(v,str) else v if type(v) in (float,int) else None
            for k,v in data.items()}


def _br_rows(d,folder,write):
    path=Path(folder)/'.blockrank-portfolio.sqlite'
    if path.is_symlink():raise OSError('invalid path')
    series=[d[k] for k in ('platform','place_id','size','spacing_miles','excluded')]+[d['keyword'].casefold()]
    key=hashlib.sha256(json.dumps(series).encode()).hexdigest()
    db=sqlite3.connect(path,timeout=1)
    try:
        os.chmod(path,0o600)
        with db:
            db.execute('CREATE TABLE IF NOT EXISTS scans(series TEXT,utc TEXT,doc TEXT,PRIMARY KEY(series,utc))')
            db.execute('INSERT OR IGNORE INTO scans VALUES(?,?,?)',(key,d['utc'],json.dumps(d)))
            db.execute('DELETE FROM scans WHERE rowid IN (SELECT rowid FROM scans ORDER BY utc DESC,rowid DESC LIMIT -1 OFFSET 500)')
            if write:return []
            return [json.loads(r[0]) for r in db.execute('SELECT doc FROM scans ORDER BY utc DESC,rowid DESC')]
    finally:db.close()


def _br_export(rows,folder):
    stream=io.StringIO()
    w=csv.writer(stream)
    w.writerow(rows[0].keys())
    def cell(v):
        if not isinstance(v,str):return v
        t=' '.join(''.join(c for c in v if unicodedata.category(c)[0]!='C').split())
        return "'"+t if unicodedata.normalize('NFKC',t).startswith(('=','-','+','@')) else t
    for r in rows:w.writerow([cell(r.get(k)) for k in rows[0]])
    b=stream.getvalue().encode('utf-8-sig')
    name='BlockRank-'+hashlib.sha256(b).hexdigest()[:14]+'.csv'
    with tempfile.NamedTemporaryFile(dir=folder,delete=False) as f:f.write(b)
    os.replace(f.name,Path(folder)/name)
    return dict(type='csv',path=name,bytes=len(b),stamp=rows[0]['stamp'],saved=True,samples=len(rows),
                caption='Saved scan summaries · '+str(len(rows)),coverage='saved scan summaries')


def _br_terms(d):
    term=d['keyword'][:65].lower().removesuffix(' near me') or d['keyword']
    cat=(d['category'] or '').lower()[:48]
    parts=d['address'].split(',')
    city=parts[1].strip()[:38] if len(parts)>2 else ''
    options=[term+' near me']
    if city:options.append(term+' in '+city)
    if cat and cat!=term:options.append(cat+' near me')
    if any(w in cat for w in ('restaurant','cafe','coffee','bakery','pizzeria')):
        options.extend([term+' takeout',term+' delivery',term+' for lunch'])
    elif any(w in cat for w in ('doctor','clinic','dentist','pediatric','medical')):
        options.extend([term+' accepting new patients','same day '+term])
    elif any(w in cat for w in ('store','shop','market')):
        options.extend([term+' store',term+' pickup'])
    else:options.extend(['best '+term,term+' open now'])
    return 'Search ideas without volume data. Keep only services you offer.\n'+'\n'.join(s for s in dict.fromkeys(options) if s.casefold()!=d['keyword'].casefold())


def portfolio(q,kind,opts=None,folder='.'):
    def note(s,n=1):
        return dict(type=kind,answer=s,stamp=q.get('stamp'),saved=True,samples=n)
    try:
        d=_br_row(q)
        rows=_br_rows(d,folder,kind=='record') if folder is not None else [d]
    except (OSError,sqlite3.Error,KeyError,TypeError,ValueError):
        return note('Saved scan summaries are unavailable.',0)
    if kind=='record':return
    def same(r):return (d['platform'],d['place_id'])==(r['platform'],r['place_id'])
    if isinstance(opts,dict) and opts.get('scope')=='shop':rows=[r for r in rows if same(r)]
    if kind=='analytics':
        if folder is None:return note('The saved summary CSV is unavailable.',0)
        try:return _br_export(rows,folder)
        except (OSError,IndexError):return note('The saved summary CSV is unavailable.',0)
    if kind=='keywords':return note(_br_terms(d))
    if kind=='profile':
        fields=['business','address','category','rating','reviews','hours']
        past=next((r for r in rows if same(r) and r['utc']<d['utc']),None)
        msg=[k.capitalize()+' '+str(d[k]) for k in fields if d[k]!=None]
        if not past:msg.append('First saved observation for this listing.')
        else:
            shared=[k for k in fields if d[k]!=None and past[k]!=None]
            edits=[f"{k} {past[k]} → {d[k]}" for k in shared if past[k]!=d[k]]
            msg.append('Since '+past['stamp']+' · '+(', '.join(edits) or 'no change in shared fields.'))
        return note('\n'.join(msg),2 if past else 1)
    if kind=='audit':
        plan=q.get('insights') or {}
        top=f"top 3 at {d['top3']} of {d['eligible3']} measurable points" if d['eligible3'] else 'top-three coverage unclear'
        next_step=(plan.get('steps') or ['Repeat this scan before judging changes.'])[0]
        return note(f"{d['business']} · “{d['keyword']}”\n{top.capitalize()}.\n"+plan.get('comparison','')+'\n'+next_step)
    if kind=='portfolio':
        latest={}
        for r in rows:latest.setdefault((r['platform'],r['place_id'],r['keyword'].casefold()),r)
        lines=[f"Latest results by shop and keyword · {len(latest)}"]
        for r in list(latest.values())[:6]:
            score=f"{r['top3']}/{r['eligible3']}" if r['eligible3'] else 'unclear'
            lines.append(f"{r['business'][:28]} · {r['address'].split(',')[0][:24]} · {r['keyword'][:30]} · {r['platform'].capitalize()}\n{r['stamp']} · shop {r['shop']} · top 3 at {score}")
        if len(latest)>6:lines.append('Text Analytics for the full CSV.')
        return note('\n'.join(lines),len(rows))
    raise ValueError('unknown portfolio action')
