from copy import deepcopy
import unittest
from insights import insights


def example():
    rows=[[1,'Rival','location-1',0,0,4.8,36,None,'Japanese restaurant'],
          [2,'Rival','location-2',0,0,4.6,140,None,'Restaurant'],
          [3,'Other','location-3',0,0,None,None,None,None],
          [4,'My Shop','shop',0,0,4.5,2410,None,'Sushi restaurant']]
    def point(pos,rank,rows):
        return dict(pos=pos,rank=rank,value='#'+str(rank) if rank else '?',
                    rows=rows,leaders=[x[:2] for x in rows[:3]])
    return dict(listing=dict(place_id='shop'),keyword='sushi',points=[
        point('NW',None,[rows[0]]),point('W',4,rows),
        point('Shop',1,[[1]+rows[-1][1:],rows[1]])])


class TestInsight(unittest.TestCase):
    def test_exact_rank_leader_metadata_and_independent_places(self):
        q=example()
        before=deepcopy(q)
        data=insights(q)
        self.assertEqual(q,before)
        self.assertEqual((data['focus'],data['rival']),('West','Rival'))
        self.assertEqual(len(data['steps']),3)
        self.assertIn('menu',data['steps'][0])
        self.assertIn('4.5/5 from 2,410',data['answer'])
        self.assertIn('4.8/5 from 36',data['comparison'])
        self.assertEqual([(s['name'],s['top3'],s['wins'],s['reviews']) for s in data['leaders']],
                         [('Rival',2,2,36),('Rival',2,0,140),('Other',1,0,None)])

    def test_saved_leaders_without_rows_dont_create_per_place_stats(self):
        q=example()
        for p in q['points']: del p['rows']
        result=insights(q)
        self.assertEqual(result['leaders'],[])
        self.assertIn('Rival ranked #1',result['answer'])
        self.assertNotIn('/5',result['comparison'])

    def test_unclear_positions_do_not_establish_a_loss(self):
        q=example()
        q['points']=q['points'][:1]
        result=insights(q)
        self.assertEqual((result['focus'],result['rival']),('',''))
        self.assertNotIn('#',result['answer'])
        self.assertEqual(len(insights({})['steps']),3)

    def test_bound_does_not_imply_an_exact_rank(self):
        q=example()
        q['points'][1]=dict(pos='E',rank=None,value='>5',leaders=[[1,'Shop B']])
        result=insights(q)
        self.assertEqual(result['focus'],'East')
        self.assertIn('outside the top 5',result['comparison'])
        self.assertNotIn('#6',result['answer'])

    def test_first_place_does_not_claim_a_rival_won(self):
        q=example()
        q['points']=q['points'][2:]
        result=insights(q)
        self.assertEqual(result['rival'],'')
        self.assertIn('stay in the top 3 at the shop',result['answer'])
        self.assertNotIn('My Shop',result['answer'])
