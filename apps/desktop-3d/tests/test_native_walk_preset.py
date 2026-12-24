"""Pure launcher-admission tests: no process or desktop creation."""
import contextlib
import io
import unittest
from native_walk_host import parse_args, valid_preset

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
    def test_exact_other_modes_and_desk(self):
        self.reject(*self.args('chibi','footfall'));self.assertTrue(valid_preset('mature','footfall',True))
        self.assertTrue(parse_args(self.args('chibi','support','--desk-handoff')).desk_handoff)
        for f,m,extra in [('mature','support',[]),('chibi','body',[]),('chibi','support',['--mirror']),('chibi','support',['--figure-finish=skin-contact'])]:
            self.reject(*self.args(f,m,'--desk-handoff',*extra))
        self.reject(*self.args('bogus','support'));self.reject(*self.args('chibi','bogus'))
if __name__=='__main__':unittest.main()
