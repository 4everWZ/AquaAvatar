import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { footSkinSamples, projectSoles, registerSolePatches, skinSoleWitness } from './sole_probe.mjs';
import { parseGlbBrowser } from './preview_gl.mjs';
import { evaluatePoseWorldMatrices } from './pose_rotations.mjs';

const matrix = (x=0, y=0, z=0, angle=0) => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c,0,-s,0, 0,1,0,0, s,0,c,0, x,y,z,1];
};
const witness = (z,y=0,bone=0) => [[bone,0,y,z,1]];

test('registers each end at its own height and keeps original skin identities during rotation', () => {
  const heel = witness(-.04,.009), heelHigh = witness(-.04,.014);
  const ball = witness(.10,.001), ballSeam = witness(.10,.001), toeBone = witness(.10,.001,1);
  const bind = [matrix(),matrix()];
  const p = registerSolePatches([heel,heelHigh,ball,ballSeam,toeBone,witness(.03)],bind,[0,-.03,.15],.003);
  assert.deepEqual(p.heel,[heel]); // A raised synthetic rear patch; these points do not assert floor contact.
  assert.deepEqual(p.forefoot,[ball,toeBone]); // Do not merge the coincident toe with a different trajectory.
  const stance = [matrix(0,0,0,Math.PI/2),matrix(.04,0,0)];
  const turned = skinSoleWitness(p.forefoot[0],stance);
  assert.ok(Math.abs(turned[0]-.10)<1e-12 && Math.abs(turned[2])<1e-12);
  assert.deepEqual(skinSoleWitness(p.forefoot[1],stance),[.04,.001,.10]);
  assert.deepEqual(skinSoleWitness(witness(0),stance),[0,0,0]); // Ankle stays fixed while material slides.
  assert.deepEqual(projectSoles({L:[heel,ball],R:[]},bind,q=>[q[2],-q[1]]),{L:[.10,-.001],R:null});
});
test('unobservable longitudinal extent is missing evidence, not a fabricated foot patch',() => {
  assert.deepEqual(registerSolePatches([],[],[0,0,1],0),{heel:[],forefoot:[]});
  assert.deepEqual(registerSolePatches([witness(0),witness(0,.05)],[matrix()],[0,0,1],0),{heel:[],forefoot:[]});
  assert.throws(()=>registerSolePatches([],[],[0,1,0],.003),RangeError);
  assert.throws(()=>registerSolePatches([],[],[0,0,1],-.003),RangeError);
});

const root = new URL('../../../',import.meta.url);
for (const form of ['chibi','mature']) {
  const url = new URL('.local/models/'+form+'_milestones/r18_flow/aqua_'+form+'_r18_flow.glb',root);
  test(form+' actual shoe rank patches distinguish rear witnesses from floor points',
    {skip:!fs.existsSync(url)&&'Private reference shoe geometry is not present'},() => {
      const asset=parseGlbBrowser(fs.readFileSync(url)), rest=evaluatePoseWorldMatrices(asset.nodes,{});
      const feet=Object.fromEntries(['L','R'].map(side=>[side,asset.nodes.findIndex(n=>
        n.name===(form==='chibi'?'J_Bip_'+side+'_Foot':'foot.'+side))]));
      assert.ok(feet.L>=0 && feet.R>=0);
      const samples=footSkinSamples(asset,feet,mat=>/patent shoes|Shoes_01_CLOTH/i.test(mat?.name??''));
      const unitsPerMetre=Math.abs(rest[feet.R][12]-rest[feet.L][12])/.124;
      const band=.003*unitsPerMetre;
      for (const side of ['L','R']) {
        const ankle=feet[side],toe=asset.nodes.findIndex(n=>n.parent===ankle&&/toe/i.test(n.name));
        assert.ok(toe>=0 && samples[side].length>0);
        const f=[0,1,2].map(i=>rest[toe][12+i]-rest[ankle][12+i]);
        const patch=registerSolePatches(samples[side],rest,f,band);
        assert.ok(patch.heel.length>=3 && patch.forefoot.length>=3);
        const ys=name=>patch[name].map(w=>skinSoleWitness(w,rest)[1]/unitsPerMetre);
        assert.ok(Math.min(...ys('forefoot'))<.003);
        if (form==='mature') assert.ok(Math.min(...ys('heel'))>.003,'the raised registered rear patch cannot certify flat-foot support');
        else assert.ok(Math.min(...ys('heel'))<.003);
      }
  });
}
