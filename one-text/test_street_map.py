"""Offline street tests. No external lookup is issued."""
import io
import json
import os
import unittest
from urllib.parse import urlparse, parse_qs
from unittest.mock import patch
from PIL import Image
import street_map

PTS={'Shop':{'coords':[40.606,-73.966]},'E':{'coords':[40.606,-73.9565]},
     'N':{'coords':[40.61325,-73.966]}}
PTS['Shop']['rows']=[[1,'Example Cafe','sample-id']]
LOCAL={'features':[{'attributes':{'NAME':'Test Road'},
        'geometry':{'paths':[[[-73.99,40.606],[-73.94,40.606]]]}}],
       'spatialReference':{'wkid':4326}}

class StreetTests(unittest.TestCase):
    def setUp(self):
        self.img=Image.new('RGB',(1260,2238),'#FFFFFF')
        self.old=self.img.tobytes()
    @patch.dict(os.environ,{'BLOCKRANK_STREETS':'1'})
    def test_fixed_host_coarse_region_and_mask(self):
        requests=[]
        class Source:
            def open(self,url,timeout):
                requests.append((url,timeout))
                return io.BytesIO(json.dumps(LOCAL).encode())
        with patch.object(street_map,'build_opener',return_value=Source()):
            credit=street_map.paint_streets(self.img,PTS)
        self.assertIn('Census Bureau',credit)
        self.assertEqual(len(requests),3)
        for url,timeout in requests:
            p=urlparse(url)
            self.assertEqual((p.scheme,p.netloc),('https','tigerweb.geo.census.gov'))
            self.assertLessEqual(timeout,3.5)
            bounds=parse_qs(p.query)['geometry'][0]
            self.assertEqual(bounds,'-73.99,40.59,-73.95,40.62')
            self.assertNotIn('Example',url)
            self.assertNotIn('sample-id',url)
        self.assertEqual(self.img.getpixel((630,963)),(253,254,252))
        self.assertEqual(self.img.getpixel((630,990)),(230,239,236))
        for xy in [(60,465),(59,800),(60,1494),(1200,963),(631,464)]:
            self.assertEqual(self.img.getpixel(xy),(255,255,255))
    @patch.dict(os.environ,{'BLOCKRANK_STREETS':'1'})
    def test_no_roads_or_bad_response(self):
        for data in ({},{2:[{'geometry':{'paths':[[[-72,45],[None,None]]]}}]}):
            with patch.object(street_map,'_tiger_cover',return_value=data):
                self.assertEqual(street_map.paint_streets(self.img,PTS),'')
                self.assertEqual(self.img.tobytes(),self.old)
        with patch.object(street_map,'build_opener',side_effect=TimeoutError):
            self.assertEqual(street_map.paint_streets(self.img,PTS),'')
            self.assertEqual(self.img.tobytes(),self.old)
    def test_offline_by_default(self):
        with patch.dict(os.environ,{'BLOCKRANK_STREETS':''}),patch.object(street_map,'_tiger_cover') as get:
            self.assertEqual(street_map.paint_streets(self.img,PTS),'')
            self.assertEqual(self.img.tobytes(),self.old)
            get.assert_not_called()
    def test_refuse_redirects(self):
        self.assertIsNone(street_map._FixedHost().redirect_request(None,None,None,None,None,None))
