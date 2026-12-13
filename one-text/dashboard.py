"""A private, offline report. Only the actively requested listing is included."""
from html import escape as _esc
from urllib.parse import quote as _quote

def dashboard(q):
    def e(s):return _esc(str(s),quote=True)
    def ratio(a):return f'{a[0]} / {a[1]}' if a[1] else 'Unclear'
    title=e(q.get('_brand','BlockRank'))
    shop=e(q['listing']['business'])
    n=q['size']
    style="""*{box-sizing:border-box}body{margin:0;background:#f4f6f1;color:#163531;font:16px/1.5 system-ui,sans-serif}main{max-width:980px;margin:auto;padding:20px}header,.cols,.metrics,nav{display:flex;gap:12px;align-items:center;justify-content:space-between}header{padding:5px 0 18px;border-bottom:1px solid #cbdad1}strong{font-size:19px}h1{font-size:clamp(28px,5vw,48px);letter-spacing:-.04em;line-height:1.08;margin:26px 0 6px}h2{font-size:1.25rem;line-height:1.3;margin:0 0 12px}small,p{color:#46635f}p{margin:5px 0 14px}small{display:block}article,section{background:#fff;border:1px solid #d9e2db;border-radius:18px;padding:20px;min-width:0}article{flex:1;align-self:stretch}article b{font-size:1.5rem;display:block;letter-spacing:-.03em}section{margin-top:16px}nav{justify-content:start;flex-wrap:wrap}a{color:#006448;text-underline-offset:4px}nav a{font-weight:650;text-decoration:none;padding:8px 0;margin-right:12px}#map{display:grid;grid-template-columns:repeat(var(--n),1fr);background:#e5efe8;gap:5px;border-radius:16px;padding:12px;flex:1.2;min-width:0}label{font-size:13px;display:grid;justify-items:center;cursor:pointer;padding:6px 0;border-radius:14px;color:#213732}label b{border-radius:50%;width:clamp(35px,6vw,56px);aspect-ratio:1;display:grid;place-items:center;background:#007653;color:white;font-size:clamp(15px,2.1vw,20px);border:2px solid white}label b.y{background:#ffd568;color:#193331}label b.u{background:#687976}label b.r{background:#ac4224}label:has(:checked){background:white;box-shadow:0 0 0 2px #143b35}input{position:absolute;opacity:0;width:1px}label:focus-within{outline:3px solid #2884da}#detail{flex:1;min-width:0;max-height:380px;overflow:auto}#detail div{display:none}h3{margin:0}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;border-bottom:1px solid #e3ebe6;padding:9px 5px}td:first-child{font-weight:600}tr:last-child td{border:0}th{color:#4a6760;font-size:13px}div.scroll{overflow:auto}li{margin:10px 0}strong,td,h1,p,small,h3,li{overflow-wrap:anywhere}#action{background:#113632;color:#fff}#action p{color:#cff3df}footer{padding:16px;font-size:13px;color:#536862}@media(max-width:670px){main{padding:14px}.cols{display:block}#detail{padding-top:18px;max-height:340px}article{padding:11px}article b{font-size:1.1rem}section{padding:14px}nav,.metrics{gap:6px}nav a{font-size:14px;margin-right:7px}header small{max-width:48%;text-align:right}label{font-size:11px}#map{padding:8px;gap:3px}td,th{font-size:12px;padding:8px 3px}}"""
    pins=details=''
    for i,p in enumerate(q['points']):
        k=p['pos'];cell=q['_layout'][k]
        v=e(p['value']);rank=p['rank'] or 99
        color='u' if p['value']=='?' else '' if rank<=3 else 'y' if rank<=5 else 'r'
        style+=f'.cols:has(#p{i}:checked) #detail #d{i}'+'{display:block}'
        row=cell['dy']+n//2+1;col=cell['dx']+n//2+1
        pins+=f'<label style="grid-area:{row}/{col}"><input type=radio name=pin id=p{i} '+('checked' if k=='Shop' else '')+f'><b class="{color}">{v}</b>{e(cell["label"])}</label>'
        link=''
        if p.get('coords'):
            xy='%0.6f%%2C%0.6f'%tuple(p['coords'])
            url=('https://maps.apple.com/search?center='+xy+'&query='+_quote(q['keyword'],safe='') if q['platform']=='apple' else 'https://www.google.com/maps/search/?api=1&query='+xy)
            link=f'<a rel="noreferrer" href="{e(url)}">Open search point ↗</a>'
        choices=''.join(f'<tr><td>#{e(r[0])}</td><td>{e(r[1])}</td></tr>' for r in p.get('rows',p['leaders']))
        details+=f'<div id=d{i}><h3>{e(cell["name"])} · {v}</h3>{link}<table>{choices}</table>'+('' if choices else 'No verified listings.')+'</div>'
    info=q['insights']
    competitors=''.join(f'<tr><td>{e(s["name"])}</td><td>{s["top3"]}</td><td>{s["wins"]}</td><td>{e(s.get("rating") or "—")}</td><td>{e(s.get("reviews") if s.get("reviews") is not None else "—")}</td></tr>' for s in info['leaders'])
    history=''.join(f'<tr><td>{e(h["stamp"])}</td><td>{e(h["shop"])}</td><td>{ratio(h["top3"])}</td><td>{ratio(h["top5"])}</td></tr>' for h in reversed(q['history']['entries']))
    steps=''.join('<li>'+e(s)+'</li>' for s in info['steps'])
    return f"""<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'"><title>{shop} · {title}</title><style>{style}</style></head><body><main><header><strong>{title}</strong><small>{e(q['stamp'])}</small></header>
<h1>{shop}</h1><p>{e(q['listing']['address'])}<br>{e(q['_provider'])} · “{e(q['keyword'])}” · {e(q['_spacing'])}</p>
<div class=metrics><article><small>Storefront</small><b>{e(next(p['value'] for p in q['points'] if p['pos']=='Shop'))}</b></article><article><small>In top 3</small><b>{ratio(q['top3'])}</b></article><article><small>In top 5</small><b>{ratio(q['top5'])}</b></article></div>
<nav><a href="#pins">Grid</a><a href="#rivals">Rivals</a><a href="#action">Plan</a><a href="#trend">History</a></nav>
<section id=pins style="margin-top:0"><h2>{e(q['headline'])}</h2><p>Select a point to see the listings found there.</p><div class=cols><div id=map style="--n:{n}">{pins}</div><aside id=detail>{details}</aside></div><br><small>North is up. An unknown rank (?) is excluded from a count unless that cutoff could be verified. A &gt; mark means outside the stated range.</small></section>
<section id=rivals><h2>Who shows up most?</h2><div class=scroll><table><tr><th>Competitor</th><th>Top 3</th><th>First</th><th>Stars</th><th>Reviews</th></tr>{competitors}</table></div><small>Counts reflect appearances at the sampled points.</small></section>
<section id=action><h2>Next steps</h2><p>{e(info['comparison'])}</p><ol>{steps}</ol></section>
<section id=trend><h2>Same location, search and grid</h2><p>{e(q['history']['answer'])}</p><div class=scroll><table><tr><th>Observation</th><th>Shop</th><th>Top 3</th><th>Top 5</th></tr>{history}</table></div></section>
<footer>{e(q['_provider'])} · {e(q['cost'])}. This is a snapshot. Rankings alone cannot explain why a competitor leads.</footer></main></body></html>""".encode()
