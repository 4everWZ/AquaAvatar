"""Pure launcher-admission tests: no process or desktop creation."""
import contextlib
import io
import unittest
from native_walk_host import parse_args, valid_preset, verify_contact_phase, verify_heel_material

class WalkPresetTest(unittest.TestCase):
    def args(self,form,mode,*extra): return ['--exe','Aqua.exe','--form',form,'--mode',mode,*extra]
    def reject(self,*a):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit): parse_args(list(a))
    def test_q_modes_exact(self):
        for mode in ('qslow','qstride'):
            for mirror in ([],['--mirror']):
                self.assertEqual(parse_args(self.args('chibi',mode,*mirror)).mode,mode)
            for extra in ('--anything','--desk-handoff','--mir','--form=chibi','--mode=body'):
                self.reject(*self.args('chibi',mode,extra))
            self.reject(*self.args('mature',mode))
            self.reject(*self.args('chibi',mode,'--mirror','--mirror'))
    def test_contact_expectation_reads_the_loaded_rig(self):
        from rear_hair_review import M,M_ROUNDED
        self.reject(*self.args('mature','baseline','--expect-contact-phase','source'))
        self.assertEqual(parse_args(self.args('mature','package','--expect-contact-phase','rounded-mature')).expect_contact_phase,'rounded-mature')
        a={'stale':False,'form':'mature','modelEpoch':2,'sourceSha256':M_ROUNDED}
        r={'cfg':{'sourceSteps':True},'rearHair':{'initial':a,'final':a.copy()}}
        verify_contact_phase(r,'mature','rounded-mature')
        for bad in ({'sourceSha256':M},{'modelEpoch':3},{'stale':True},{'form':'chibi'}):
            r['rearHair']['final']={**a,**bad}
            with self.assertRaises(RuntimeError):verify_contact_phase(r,'mature','rounded-mature')
        with self.assertRaises(RuntimeError):verify_contact_phase({'cfg':{'sourceSteps':False}},'mature','source')

    def test_heel_material_requires_exact_profile_and_true_settled_material(self):
        from rear_hair_review import M_HEEL,M_ROUNDED
        import copy
        args=self.args('mature','package','--expect-contact-phase','heel-support-mature','--raf-mode','legacy','--system-renderer','--with-shoe-material')
        self.assertTrue(parse_args(args).with_shoe_material)
        self.reject(*self.args('chibi','package','--expect-contact-phase','heel-support-mature','--raf-mode','legacy','--system-renderer','--with-shoe-material'))
        self.reject(*self.args('mature','package','--expect-contact-phase','rounded-mature','--raf-mode','legacy','--system-renderer','--with-shoe-material'))
        owner={'stale':False,'form':'mature','modelEpoch':2,'sourceSha256':M_HEEL}
        cap={'foot.L':list(range(41)),'foot.R':list(range(41,65))}
        front={'foot.L':list(range(65,87)),'foot.R':list(range(87,102))}
        reg={'schema':'mature-full-shoe-material-v1','sourceSha256':M_HEEL,'modelEpoch':2,'indexedSourceCount':1118,'positionCount':1118,'node':255,'mesh':15,'primitive':4,
             'cap':cap,'forefoot':front,'capWeldedPositions':{'foot.L':24,'foot.R':24},'legacySorted':{'foot.R':'L','foot.L':'R'}}
        rows=[[i,0.,.001,0.] for i in range(102)]
        def point(i):return {'sourceIndex':i,'worldM':[0.,.001,0.]}
        minima={'all':point(0),'byOwner':{s:{'all':point(cap[s][0]),'cap':point(cap[s][0]),'forefoot':point(front[s][0])} for s in cap}}
        report={'cfg':{'sourceSteps':True,'shoeMaterials':True},'rearHair':{'initial':owner,'final':dict(owner)},
                'shoeMaterialRegistration':reg,'frames':[],'ordinaryRaf':{'trace':[]}}
        for i in range(3):
            native={'sample':i}
            material={'sourceSha256':M_HEEL,'modelEpoch':2,'sourceDraw':20+i,'meshEpoch':1,'ordinaryId':35+i,'surfaceDraw':5+i,'raster':[960,780],
                      'rows':rows,'nearFloorIds':list(range(102)),'belowPlaneIds':[],'below3mmIds':[],
                      'logicalPlanted':{'foot.L':True,'foot.R':True},'minima':minima}
            frame={'sourceDraw':20+i,'meshEpoch':1,'ordinaryId':35+i,'sourceCanvas':[960,780],'phase':'moving' if i==0 else 'after','locomotion':'ground',
                   'foot':{'L':{'planted':True},'R':{'planted':True}},'native':native,
                   'rigPose':{'routeSupport':{'geometryCalibrated':True,'failed':False,'settled':i>0}},'shoeMaterial':material}
            report['frames'].append(frame)
            report['ordinaryRaf']['trace'].append({'kind':'sample','id':35+i,'sample':native,'matched':True})
        verify_contact_phase(report,'mature','heel-support-mature')
        verify_heel_material(report)
        for key,value in [('sourceSha256',M_ROUNDED),('surfaceDraw',2),('ordinaryId',1000),('below3mmIds',[0])]:
            bad=copy.deepcopy(report);bad['frames'][1]['shoeMaterial'][key]=value
            with self.assertRaises(RuntimeError):verify_heel_material(bad)
        bad=copy.deepcopy(report);bad['frames'][1]['shoeMaterial']['minima']['byOwner']['foot.L']['cap']={'sourceIndex':0,'worldM':[0,.01,0]}
        with self.assertRaises(RuntimeError):verify_heel_material(bad)

    def test_exact_other_modes_and_desk(self):
        self.reject(*self.args('chibi','footfall'));self.assertTrue(valid_preset('mature','footfall',True))
        self.assertTrue(parse_args(self.args('chibi','support','--desk-handoff')).desk_handoff)
        for f,m,extra in [('mature','support',[]),('chibi','body',[]),('chibi','support',['--mirror']),('chibi','support',['--figure-finish=skin-contact'])]:
            self.reject(*self.args(f,m,'--desk-handoff',*extra))
        self.reject(*self.args('bogus','support'));self.reject(*self.args('chibi','bogus'))
if __name__=='__main__':unittest.main()
