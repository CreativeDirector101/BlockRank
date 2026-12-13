import tempfile, unittest
from test_report_render import fixture
from report_render import prep
from rank_history import rank_history
class HistoryTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=tmp.name
    def seen(self,q):
        prep(q)
        return rank_history(q,self.folder)
    def test_exact_match_and_repeats(self):
        q=fixture()
        self.seen(q)
        q['saved']=True
        self.assertEqual(len(self.seen(q)['entries']),1)
        q['sampled_at']='2026-04-10T01:01:00Z'
        self.assertEqual(len(self.seen(q)['entries']),2)
        for variation in ('place','keyword','coords'):
            v=fixture()
            if variation=='keyword':v['keyword']='iced tea'
            if variation=='place':
                v['listing']['place_id']='new'
                for p in v['points']:
                    for row in p['rows']:
                        if row[2]=='fixture-shop':row[2]='new'
            if variation=='coords':v['points'][0]['coords'][0]+=.01
            v['sampled_at']='2026-05-10T01:01:00Z'
            self.assertEqual(len(self.seen(v)['entries']),1)
    def test_compare_bounds_and_unknowns(self):
        a=fixture()
        self.seen(a)
        b=fixture()
        b['sampled_at']='2026-02-10T01:01:00Z'
        for p in b['points']:p.pop('rows')
        b['points'][3].update(value='#2',rank=2)
        b['points'][4].update(value='>5',rank=None)
        b['points'][5].update(value='>5',rank=None)
        b['points'][2].update(value='#1',rank=1)
        d=self.seen(b)
        self.assertEqual(d['improved'],['W #4 to #2'])
        self.assertEqual(d['declined'],['Shop #1 to >5'])
        self.assertIn('1 of 8 comparable',d['answer'])
        self.assertEqual(len(self.seen(a)['entries']),1)
    def test_retention_and_scope(self):
        q=fixture()
        for i in range(1,15):
            q['sampled_at']=f'2026-02-{i:02}T00:00:00Z'
            d=self.seen(q)
        self.assertEqual(len(d['entries']),12)
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(len(rank_history(q,folder)['entries']),1)
        self.assertIn('unavailable',rank_history(q,'/nonexisting/root/path')['answer'])
