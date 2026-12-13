import unittest
from html.parser import HTMLParser
from report_render import render
from test_report_render import fixture

class Tags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.byname={}
    def handle_starttag(self,tag,attrs):
        self.byname.setdefault(tag,[]).append(dict(attrs))

class DashboardTest(unittest.TestCase):
    def test_html_has_exactly_one_default_and_matching_panels(self):
        for platform in ('apple','google'):
            q=fixture()
            q['platform']=platform
            html=render(q,'html').decode()
            doc=Tags()
            doc.feed(html)
            inputs=doc.byname['input']
            self.assertEqual(len(inputs),9)
            self.assertEqual([v['id'] for v in inputs if 'checked' in v],['p4'])
            panels=[v['id'] for v in doc.byname['div'] if 'id' in v]
            for n in range(9):
                self.assertIn(f'd{n}',panels)
                self.assertIn(f':has(#p{n}:checked) #detail #d{n}',html)
            web=[v['href'] for v in doc.byname['a'] if v['href'].startswith('https://')]
            self.assertEqual(len(web),9)
            self.assertTrue(all(f'{platform}.com/' in v for v in web))
    def test_brand_is_text_only_and_private(self):
        q=fixture()
        q['report_brand']='<script>alert(1)</script>'
        q['listing']['business']='Cafe </title><img src=x>'
        html=render(q,'html').decode()
        tags=Tags()
        tags.feed(html)
        self.assertIn('&lt;script&gt;',html)
        self.assertFalse({'script','iframe','img','form','embed'}&tags.byname.keys())
        self.assertNotIn(q['listing']['place_id'],html)
        self.assertIn("default-src 'none'",html)
