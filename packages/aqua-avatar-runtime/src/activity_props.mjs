import {ownDeskMesh} from './own_desk.mjs';
// Shared local preview geometry. All placement comes from the posed skeleton.
// An illustrated book is never a reading receipt or a change to a bookmark.
const up = [0,1,0];
const offset = (p, axis, v) => p.map((x,i) => x + axis[i]*v);
const times = (a,v) => a.map(x => x*v);
const navy = [.15,.22,.47], gold = [1,.78,.4], ice = [.52,.73,.96];

export function createActivityProps(gl, L) {
  const vao = gl.createVertexArray(), buffer = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  // Prisms along local Z, with a shared buffer for covers, cushions and snack.
  const data = [];
  function prism(sides) {
    const start = data.length/6;
    function rim(i,z) {
      const theta = (i+.5)*2*Math.PI/sides, r = sides === 4 ? Math.SQRT2 : 1;
      return [Math.cos(theta)*r,Math.sin(theta)*r,z];
    }
    for (let i=0; i<sides; i++) {
      for (const z of [-1,1]) {
        for (const p of [[0,0,z],rim(i,z),rim(i+z,z)]) data.push(...p,0,0,z);
      }
      const a = (i+1)*2*Math.PI/sides;
      for (const p of [rim(i,-1),rim(i+1,-1),rim(i,1),rim(i+1,-1),rim(i+1,1),rim(i,1)])
        data.push(...p,Math.cos(a),Math.sin(a),0);
    }
    return [start,data.length/6-start];
  }
  function sphere(){
    const at=data.length/6,point=(a,b)=>[Math.cos(b)*Math.cos(a),Math.sin(b),Math.cos(b)*Math.sin(a)];
    for(let j=0;j<10;j++)for(let i=0;i<20;i++){
      const a=i*Math.PI/10,b=(j/10-.5)*Math.PI,da=Math.PI/10,db=Math.PI/10;
      for(const p of [point(a,b),point(a,b+db),point(a+da,b),point(a,b+db),point(a+da,b+db),point(a+da,b)])data.push(...p,...p);
    }
    return [at,data.length/6-at];
  }
  const box=prism(4),round=prism(32),ball=sphere();
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  for (const i of [0,1]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12);
  }
  const matrix = new Float32Array(16);
  matrix[15]=1;
  function piece(mesh, color, center, x, y, z) {
    matrix.set(x,0); matrix.set(y,4); matrix.set(z,8); matrix.set(center,12);
    gl.uniformMatrix4fv(L.mod,false,matrix);
    gl.uniform4f(L.col,...color,1);
    gl.drawArrays(gl.TRIANGLES,...mesh);
  }
  function prepare() {
    gl.bindVertexArray(vao);
    // The skinning shader expects an unsigned joint attribute even for rigid draws.
    gl.vertexAttribI4ui(3,0,0,0,0);
    gl.disable(gl.CULL_FACE);
    for (const uniform of [L.skin,L.hcol,L.ht,L.am]) gl.uniform1i(uniform,0);
    gl.uniform1f(L.iso,0); gl.uniform1f(L.out,0);
  }
  // For an explicitly selected, already validated own desk geometry. Static GPU
  // buffers are recreated only when the host supplies a different geometry object.
  let deskGeometry=null,deskVao=null,deskBuffer=null,deskGroups=null;
  function drawDesk(geo){
    if(geo!==deskGeometry){
      const mesh=ownDeskMesh(geo);if(!mesh)return false;
      if(!deskVao){deskVao=gl.createVertexArray();deskBuffer=gl.createBuffer();}
      gl.bindVertexArray(deskVao);gl.bindBuffer(gl.ARRAY_BUFFER,deskBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.STATIC_DRAW);
      for(const i of [0,1]){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12);}
      deskGeometry=geo;deskGroups=mesh.groups;
    }
    if(!deskVao)return false;
    prepare();gl.bindVertexArray(deskVao);gl.vertexAttribI4ui(3,0,0,0,0);
    for(const g of deskGroups)piece([g.start,g.count],g.color,[0,0,0],[1,0,0],[0,1,0],[0,0,1]);
    gl.bindVertexArray(null);return true;
  }
  function drawSphere(center,r,inkRim=false){
    prepare();gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.enable(gl.BLEND);gl.depthMask(false);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.uniform1f(L.iso,inkRim?-2:-1);
    piece(ball,[1,1,1],center,[r,0,0],[0,r,0],[0,0,r]);
    gl.uniform1f(L.iso,0);gl.depthMask(true);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.bindVertexArray(null);
  }
  function draw({seat,seatRadius,hands,forward:f,scale,floorSquat=false}, task, observed=null) {
    prepare();
    const right = [f[2],0,-f[0]];
    const h = Math.max(.001,seat[1]*Math.min(1,task.seated*1.4));
    const [rx,rz] = seatRadius;
    function layer(bottom,top,width,color) {
      const p = [seat[0],h*(bottom+top)/2,seat[2]];
      piece(round,color,p,times(right,rx*width),times(f,-rz*width),times(up,h*(top-bottom)/2));
      if(observed)observed.seat++;
    }
    // Only the same validated body chart that establishes alternate support
    // can omit the old chair. Reading/eating/nap retain their original props.
    if(!floorSquat){
      layer(0,.77,.87,navy);
      layer(.76,.81,.96,gold);
      layer(.81,.96,1,ice);
      layer(.96,1,.94,[.69,.86,1]);
    }
    if (task.read > .05) {
      const middle = hands[0].map((x,i)=>(x+hands[1][i])/2);
      const w = Math.max(scale*.158,Math.hypot(...hands[0].map((x,i)=>x-hands[1][i]))*.62)*task.read;
      const vertical = offset(times(up,.8),f,.6);
      const outward = offset(times(f,.8),up,-.6);
      const spine = offset(middle,outward,w*.27);
      for (const sign of [-1,1]) {
        const edge = offset(times(right,sign*.94),outward,-.34);
        const normal = offset(times(outward,.94),right,sign*.34);
        const center = offset(spine,edge,w*.5);
        function slab(color,z,x,y,d) {
          piece(box,color,offset(center,normal,z*w),times(edge,x*w),times(vertical,y*w),times(normal,d*w));
          if(observed)observed.book++;
        }
        slab([1,.96,.83],-.075,.47,.63,.065);
        slab(navy,0,.51,.68,.023);
        slab(gold,.026,.44,.59,.005);
        slab([.19,.39,.65],.034,.41,.56,.005);
        slab(gold,.042,.115,.115,.006);
      }
      piece(box,gold,spine,times(right,.052*w),times(vertical,.68*w),times(outward,.045*w));
      if(observed)observed.book++;
    }
    if (task.eat > .05) {
      const r = scale*.056*task.eat;
      const cookie = offset(offset(hands[1],up,.45*r),f,.48*r);
      const disc = (pos,size,depth,color) => piece(round,color,pos,times(right,size),times(up,size),times(f,depth));
      disc(cookie,r,r*.22,[.98,.67,.31]);
      for (const [x,y] of [[.3,.48],[-.54,.15],[.09,-.38],[.6,-.14]]) {
        const p = offset(offset(offset(cookie,right,x*r),up,y*r),f,r*.23);
        disc(p,.13*r,.027*r,[.41,.21,.16]);
      }
    }
    gl.bindVertexArray(null);
  }
  return {draw,drawSphere,drawDesk, dispose() { gl.deleteVertexArray(vao); gl.deleteBuffer(buffer); if(deskVao)gl.deleteVertexArray(deskVao);if(deskBuffer)gl.deleteBuffer(deskBuffer); }};
}
