import csv
import tempfile
import unittest
from pathlib import Path
from test_report_render import fixture
from report_render import describe
from portfolio import portfolio


class PortfolioTests(unittest.TestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root=Path(directory.name)

    def send(self,q,kind,opts=None):
        describe(q)
        return portfolio(q,kind,opts,self.root)

    def read(self,meta):
        file=self.root/meta['path']
        self.assertEqual(file.stat().st_size,meta['bytes'])
        self.assertEqual(file.stat().st_mode & 0o077,0)
        with file.open(encoding='utf-8-sig',newline='') as s:
            return list(csv.DictReader(s))

    def test_saved_summary_dedup_and_scope(self):
        a=fixture()
        self.send(a,'record')
        a['saved']=True
        self.send(a,'record')
        b=fixture()
        b['keyword']='espresso'
        self.send(b,'record')
        c=fixture()
        c['listing']['place_id']='another-branch'
        for p in c['points']:
            for row in p['rows']:
                if row[2]=='fixture-shop':row[2]='another-branch'
        self.send(c,'record')
        d=fixture()
        d['sampled_at']='2026-01-19T17:05:00Z'
        msg=self.send(d,'portfolio')
        self.assertIn('espresso',msg['answer'])
        self.assertEqual(msg['samples'],4)
        self.assertEqual(msg['answer'].count('top 3 at'),3)
        self.assertEqual(self.send(d,'portfolio',{'scope':'shop'})['answer'].count('top 3 at'),2)
        f=self.send(d,'analytics')
        self.assertEqual(f,self.send(d,'analytics'))
        entries=self.read(f)
        self.assertEqual(len(entries),4)
        self.assertEqual(entries[0]['utc'],'2026-01-19T17:05:00.000+00:00')
        self.assertEqual((entries[0]['eligible3'],entries[0]['eligible5']),('8','7'))
        with tempfile.TemporaryDirectory() as clean:
            self.assertEqual(portfolio(d,'portfolio',folder=clean)['samples'],1)

    def test_profile_changes_only_compare_observed_fields_and_same_platform(self):
        a=fixture()
        a['listing']['hours']='9 to 5'
        self.assertIn('First saved',self.send(a,'profile')['answer'])
        b=fixture()
        b['sampled_at']='2026-01-19T17:05:00Z'
        b['points'][4]['rows'][0][5:7]=[4.6,29]
        answer=self.send(b,'profile')['answer']
        self.assertIn('rating 4.5 → 4.6',answer)
        self.assertIn('reviews 27 → 29',answer)
        self.assertNotIn('hours',answer.lower())
        self.assertIn('First saved',self.send(a,'profile')['answer'])
        b['platform']='apple'
        self.assertIn('First saved',self.send(b,'profile')['answer'])

    def test_csv_formula_escaping_and_field_allowlist(self):
        q=fixture()
        q['keyword']='\t=1+2'
        q['listing']['business']=' ＠testing'
        q['listing']['api_key']='DO_NOT_SAVE'
        q['points'][4]['rows'][0][7]='\ufeff+unsafe'
        result=self.send(q,'analytics')
        row=self.read(result)[0]
        self.assertEqual(row['keyword'],"'=1+2")
        self.assertEqual(row['business'],"'＠testing")
        self.assertEqual(row['address'],"'+unsafe")
        for f in self.root.iterdir():
            self.assertNotIn(b'DO_NOT_SAVE',f.read_bytes())

    def test_keywords_and_audit(self):
        q=fixture()
        self.assertIn('coffee takeout',self.send(q,'keywords')['answer'])
        q['points'][4]['rows'][0][8]='Medical Clinic'
        self.assertIn('accepting new patients',self.send(q,'keywords')['answer'])
        msg=self.send(q,'audit')['answer']
        self.assertIn('Top 3 at 1 of 8',msg)
        self.assertIn('ranked #4',msg)

    def test_blocked_storage_and_absent_identity(self):
        q=fixture()
        describe(q)
        self.assertNotIn('path',portfolio(q,'analytics',folder=None))
        (self.root/'.blockrank-portfolio.sqlite').symlink_to(self.root/'escape')
        self.assertEqual(self.send(q,'portfolio')['samples'],0)
        self.assertFalse((self.root/'escape').exists())
        q['listing'].pop('place_id')
        self.assertEqual(portfolio(q,'profile',folder=self.root)['samples'],0)

if __name__=='__main__':unittest.main()
