"""A small history of comparable observations in the conversation workspace."""
import datetime, hashlib, json, os, sqlite3
from pathlib import Path

def _interval(v):
    if v.startswith('#'):return (int(v[1:]),)*2
    if v in ('>5','>20'):return (int(v[1:])+1,999)
    return None

def _comparison(prev,entry):
    names=entry.get('labels') or 'NW N NE W Shop E SW S SE'.split()
    up,down=[],[]
    equal=0
    for name,v,w in zip(names,prev['values'],entry['values']):
        a,b=_interval(v),_interval(w)
        if not a or not b:continue
        if b[1]<a[0]:up.append(f'{name} {v} to {w}')
        elif a[1]<b[0]:down.append(f'{name} {v} to {w}')
        elif v==w and v.startswith('#'):equal+=1
    both=[(x,y) for x,y in zip(prev['t3'],entry['t3']) if x!=None and y!=None]
    title='Since '+prev['stamp']+'.\n'
    if both:
        before,after=sum(x for x,y in both),sum(y for x,y in both)
        title+=f'Top 3 at {after} of {len(both)} comparable points, previously {before}. '
    else:title+='No shared points with reliable top-three data. '
    if up or down:
        title+=f'{len(up)} improved, {len(down)} declined. '+', '.join((up+down)[:3])+'.'
    else:title+=f'{equal} exact ranks unchanged. No confirmed moves at other points.'
    return dict(answer=title,improved=up,declined=down)

def rank_history(q,folder=None):
    positions=list(q.get('_layout') or 'NW N NE W Shop E SW S SE'.split())
    points={p['pos']:p for p in q['points']}
    t3=[]
    for k in positions:
        p=points[k]
        t3.append(int(0<p['rank']<=3) if p['rank'] else
                  0 if p['value']!='?' or {i for i,_ in p['leaders']}=={1,2,3} else None)
    dt=datetime.datetime.fromisoformat(q['sampled_at'].replace('Z','+00:00'))
    stamp=dt.astimezone(datetime.timezone.utc).isoformat(timespec='milliseconds')
    entry=dict(stamp=q['stamp'],shop=points['Shop']['value'],top3=q['top3'],top5=q['top5'],
               values=[points[k]['value'] for k in positions],t3=t3)
    if q.get('_layout'):entry['labels']=[q['_layout'][k]['label'] if q.get('size')==5 and k!='Shop' else k for k in positions]
    base=dict(answer='First comparable result. Repeat the same search at a similar time next week to see changes.',entries=[entry],improved=[],declined=[])
    if folder is None:return base
    coords=[points[k].get('coords') for k in positions]
    if not q['listing'].get('place_id') or not all(coords):
        return {**base,'answer':'This snapshot lacks the coordinates needed for a fair comparison.'}
    key=[q['listing']['place_id'],' '.join(q['keyword'].casefold().split()),coords]
    if q.get('platform','google')!='google' or q.get('size',3)!=3 or q.get('spacing_miles',.5)!=.5 or q.get('exclude'):
        key.extend([q.get('platform'),q.get('size'),float(q.get('spacing_miles',.5)),positions])
    ident=hashlib.sha256(json.dumps(key,separators=(',',':')).encode()).hexdigest()
    path=Path(folder)/'.blockrank-history-v1.sqlite'
    try:
        if path.is_symlink():raise OSError('invalid history path')
        db=sqlite3.connect(path,timeout=1)
        try:
            os.chmod(path,0o600)
            with db:
                db.execute('CREATE TABLE IF NOT EXISTS scans (series TEXT, at TEXT, result TEXT, PRIMARY KEY(series,at))')
                db.execute('INSERT OR IGNORE INTO scans VALUES (?,?,?)',(ident,stamp,json.dumps(entry)))
                db.execute('DELETE FROM scans WHERE series=? AND at NOT IN (SELECT at FROM scans WHERE series=? ORDER BY at DESC LIMIT 12)',(ident,ident))
                entries=[json.loads(row[0]) for row in db.execute('SELECT result FROM scans WHERE series=? AND at<=? ORDER BY at',(ident,stamp))]
        finally:db.close()
        if len(entries)<2:return base
        return dict(entries=entries,**_comparison(entries[-2],entries[-1]))
    except (OSError,sqlite3.Error,ValueError,TypeError,KeyError):
        return {**base,'answer':'History is unavailable. Only this snapshot is shown.'}
