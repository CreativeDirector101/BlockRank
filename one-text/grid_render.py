"""Canonical, north-up geometry used by all products of a scan."""
import math

def grid_layout(q,names):
    n=q.setdefault('size',3)
    step=q.setdefault('spacing_miles',.5)
    skip=q.setdefault('exclude',[])
    platform=q.setdefault('platform','google')
    if type(n)!=int or n not in (1,3,5) or type(step) not in (float,int) or not .1<=step<=5:
        raise ValueError('grid settings')
    if platform not in ('apple','google') or not isinstance(skip,list) or 'Shop' in skip:
        raise ValueError('grid options')
    q['_provider']='Apple Maps' if platform=='apple' else 'Google Maps'
    q['_spacing']=f'{step:g} mi spacing' if n>1 else 'Single point'
    pts={p['pos']:p for p in q['points']}
    layout={}
    mid=n//2
    unit=64 if n==5 else 113
    for r in range(n):
        for c in range(n):
            y,x=r-mid,c-mid
            parts=[('S' if y>0 else 'N',abs(y)),('E' if x>0 else 'W',abs(x))]
            pos=''.join(side+('2' if count==2 else '') for side,count in parts if count) or 'Shop'
            if pos in skip:continue
            if pos not in pts or pts[pos].get('row',r)!=r or pts[pos].get('col',c)!=c:
                raise ValueError('grid position')
            label=names.get(pos,pos)
            distance=round(step*math.hypot(y,x),2)
            if n==5 and pos!='Shop':
                label=chr(65+c)+str(r+1)
                long=label+' · '+', '.join(f'{k*step:g} mi {s}' for s,k in parts if k)
            else:
                long=names[pos]
            layout[pos]=dict(x=210+unit*x,y=321+unit*y,label=label,name=long,
                             distance=distance,dx=x,dy=y)
    if len(layout)!=len(q['points']) or len(layout)+len(set(skip))!=n*n or len(skip)!=len(set(skip)):
        raise ValueError('grid')
    q['_layout']=layout
    q['_pages']=4+(len(layout)+2)//3
    q['points']=[pts[k] for k in layout]
    return {k:pts[k] for k in layout}

def grid_scale(q,pts):
    """Project the measured step to the 113-pt reference used by TIGERweb."""
    lat,lon=pts['Shop']['coords']
    dlat=q['spacing_miles']*1609.344/111195
    dlon=dlat/max(.001,math.cos(math.radians(lat)))
    for k,cell in q['_layout'].items():
        a,b=pts[k]['coords']
        if cell['dy']:dlat=(lat-a)/cell['dy']
        if cell['dx']:dlon=((b-lon+180)%360-180)/cell['dx']
    scale=64 if q['size']==5 else 113
    if min(dlat,dlon)<=0:raise ValueError('grid scale')
    return lat,lon,scale/dlon,scale/dlat

def grid_compare(q,pos):
    cell=q['_layout'][pos]
    if q['size']==5:return f"at {cell['label']} ({cell['name'].split(' · ')[1]})"
    dist=cell['distance']
    miles='half a mile' if dist==.5 else '0.7 miles' if dist==.71 else f'{dist:g} mi'
    return miles+' '+cell['name'].lower()
