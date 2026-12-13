"""Variable grid output uses generated observations only."""
import csv,io,re,tempfile,unittest,math
from urllib.parse import urlsplit,parse_qs
from PIL import Image
from report_render import render,describe
from test_report_render import fixture

def synthetic_grid(n=5,step=.25,platform='google',skip=()):
    q=fixture()
    q.update(size=n,spacing_miles=step,exclude=list(skip),platform=platform,points=[])
    y=step*1609.344/111195
    x=y/math.cos(math.radians(40))
    for i in range(n):
        for j in range(n):
            r,c=i-n//2,j-n//2
            label=('N2','N','','S','S2')[r+2]+('W2','W','','E','E2')[c+2] or 'Shop'
            if label in skip:continue
            p=fixture()['points'][4 if label=='Shop' else 3 if label=='W' else 7]
            p.update(row=i,col=j,pos=label,coords=[round(40-r*y,6),round(-74+c*x,6)])
            q['points'].append(p)
    q.update(queries_completed=len(q['points']),checked_count=len(q['points']))
    return q

class GridTest(unittest.TestCase):
    def test_layout_pdf_links_and_totals(self):
        for n,skip,pages in [(1,(),5),(3,('NE','S'),7),(5,('N2E2','N2W2','S2E2','S2W2'),11),(5,(),13)]:
            q=synthetic_grid(n,skip=skip)
            pdf=render(q,'pdf')
            count=n*n-len(skip)
            self.assertTrue(f'/Type/Pages /Count {pages} '.encode() in pdf)
            self.assertEqual(pdf.count(f'/Cover {pages+5} 0 R'.encode()),pages)
            self.assertEqual(pdf.count(b'/URI ('),count)
            self.assertEqual(q['top5'],[min(count,2),count])
            self.assertEqual(q['top3'],[1,count])
            self.assertEqual(len(q['_layout']),count)
            self.assertEqual(q['_layout']['Shop']['x'],210)
            self.assertFalse(set(q['_layout']) & set(skip))
            for dest in re.findall(rb'/Dest \[(\d+) 0 R /Fit\]',pdf):
                self.assertIn(int(dest),range(5,pages+5))
            self.assertEqual(Image.open(io.BytesIO(render(q,'png'))).size,(1260,1680))
            self.assertEqual(q['_spacing'],'Single point' if n==1 else '0.25 mi spacing')
            if n==5:self.assertIn('0.25 mi W',q['caption'])

    def test_platform_isolation(self):
        q=synthetic_grid(platform='apple')
        q['keyword']='pizza & ramen (special)'
        pdf=render(q,'pdf')
        self.assertFalse(b'google.com' in pdf)
        self.assertIn('Apple Maps',q['caption'])
        urls=re.findall(rb'/URI \(([^)]+)\)',pdf)
        self.assertEqual(len(urls),25)
        for u,p in zip(urls,q['points']):
            url=urlsplit(u.decode())
            self.assertEqual((url.scheme,url.hostname),('https','maps.apple.com'))
            self.assertEqual(parse_qs(url.query)['query'],[q['keyword']])
            self.assertEqual(list(map(float,parse_qs(url.query)['center'][0].split(','))),p['coords'])
        records=list(csv.DictReader(io.StringIO(render(q,'csv').decode('utf-8-sig'))))
        self.assertIn('Apple Place ID',records[0])
        self.assertEqual(len(set(r['Point'] for r in records)),25)

    def test_history_and_mask(self):
        with tempfile.TemporaryDirectory() as folder:
            first=synthetic_grid()
            describe(first,folder)
            later=synthetic_grid()
            later['sampled_at']='2026-01-22T19:05:00Z'
            later['points'][0]['rows'][3][2]='fixture-shop'
            later['points'][0].update(value='#4',rank=4)
            describe(later,folder)
            self.assertEqual(later['history']['improved'],['A1 >5 to #4'])
            self.assertEqual(len(later['history']['entries']),2)
            for q in [synthetic_grid(platform='apple'),synthetic_grid(step=.5),synthetic_grid(skip=['SW'])]:
                q['sampled_at']='2026-01-23T19:05:00Z'
                describe(q,folder)
                self.assertEqual(len(q['history']['entries']),1)
            first=synthetic_grid(3,skip=['NW'])
            describe(first,folder)
            later=synthetic_grid(3,skip=['NW'])
            later['sampled_at']='2026-01-23T19:05:00Z'
            later['points'][0]['rows'][3][2]='fixture-shop'
            later['points'][0].update(value='#4',rank=4)
            describe(later,folder)
            self.assertEqual(later['history']['improved'],['N >5 to #4'])

    def test_inconsistent_shape(self):
        for change in [dict(size=2),dict(spacing_miles=0),dict(exclude=['NW']),dict(platform='other')]:
            q=synthetic_grid()
            q.update(change)
            with self.assertRaises(ValueError):render(q,'csv')
        q=synthetic_grid()
        q['points'][0]['pos']='Shop'
        with self.assertRaises(ValueError):render(q,'csv')
