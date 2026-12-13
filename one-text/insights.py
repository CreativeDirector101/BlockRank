"""Read only the current scan. No inferred causes, new searches or account edits."""


def insights(q):
    def label(s,n=28):
        s=' '.join(str(s or '').split())
        return s if len(s)<=n else s[:n-1].rstrip()+'…'

    names=dict(zip('NW N NE W Shop E SW S SE'.split(),
                   'Northwest North Northeast West Storefront East Southwest South Southeast'.split()))
    names.update({k:v['name'] for k,v in q.get('_layout',{}).items()})
    me=q.get('listing',{}).get('place_id')
    stats,known,options={},{},[]
    for p in q.get('points',[]):
        pos=p.get('pos')
        if pos not in names: continue
        seen=set()
        for row in p.get('rows') or []:
            if len(row)<3: continue
            i,t,pid=row[:3]
            if not pid or pid in seen or not me: continue
            seen.add(pid)
            meta=(list(row)+[None]*9)[5:9]
            if pid not in known or pos=='Shop': known[pid]=meta
            if pid==me or i not in (1,2,3): continue
            s=stats.setdefault(pid,dict(name=label(t,50),top3=0,wins=0))
            s['top3']+=1
            s['wins']+=int(i==1)
        r=p.get('rank')
        if r or p.get('value') in ('>5','>20'):
            priority=r if r and r>3 else (21 if p.get('value')=='>5' else 22 if not r else 30-r)
            options.append((priority,len(pos),pos,p))

    for key,s in stats.items():
        s['rating'],s['reviews']=known[key][:2]
    leaders=sorted(stats.values(),key=lambda s:(-s['top3'],-s['wins'],s['name']))
    focus,rival,comparison='','','No confirmed position to compare yet.'
    term=label(q.get('keyword'),22)
    steps=['Verify the business name and exact street address.',
           'Check the map pin against the customer entrance.',
           'Repeat the same search after confirming the listing.']
    if options:
        _,_,pos,p=min(options,key=lambda o:o[:3])
        focus=names[pos]
        v=p.get('value') or '#'+str(p['rank'])
        rank='outside the top '+v[1:] if v.startswith('>') else v
        comparison=f'{focus} · You ranked {rank}.'
        if p.get('rank')!=1:
            rival=next((label(t) for i,t in p.get('leaders',[]) if i==1),'')
        other=next((row[2] for row in p.get('rows',[]) if len(row)>2 and row[0]==1),None)
        stars,count,_,cat=known.get(me,[None]*4)
        rs,rc,_,rcat=known.get(other,[None]*4)
        if rival:
            comparison+=f' {rival} ranked #1.'
            if None not in (stars,count,rs,rc):
                comparison+=f' You have {stars:g}/5 from {count:,} reviews vs {rs:g}/5 from {rc:,}.'
        if cat and rcat and cat!=rcat and rival:
            audit=f'Check that “{label(cat)}” best describes you. {rival} lists “{label(rcat)}”.'
        else:
            audit=f'Check your profile for accurate hours and a clear description of “{term}”.'
        if cat and any(k in cat.lower() for k in ('restaurant','cafe','pizzeria','bakery')):
            audit=f'Check that your menu link opens and shows current “{term}” options and prices.'
        if rival and None not in (stars,rs) and rs>stars:
            review='Read your last ten reviews. Look for a repeat complaint you can address.'
        else:
            review=f'Compare your latest photos with {rival}’s. Add a current photo of what you offer.' if rival else 'Check recent reviews for outdated details and correct your profile.'
        goal='stay in' if p.get('rank') in (1,2,3) else 'reach'
        where='at the shop' if pos=='Shop' else 'at '+focus.split(' · ')[0] if ' · ' in focus else 'to the '+focus.lower()
        steps=[audit,review,f'Recheck “{term}” at the same time next week. Aim to {goal} the top 3 {where}.']
    return dict(focus=focus,rival=rival,comparison=comparison,steps=steps,leaders=leaders,
                answer=comparison+'\n'+'\n'.join(f'{i}. {s}' for i,s in enumerate(steps,1)))
