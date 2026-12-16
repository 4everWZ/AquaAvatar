// Regularized thin plate splines. The affine tail carries translation and
// rotation. Solve both target coordinates in the same pivoted system.
const kernel=(x,y)=>{
  const r=x*x+y*y;
  return r===0?0:r*Math.log(r);
};

export function register(from,to,softness=.016) {
  if(from.length!==to.length || from.length<3) throw new Error('Unpaired landmarks');
  const n=from.length;
  const row=(x,y)=>[...from.map(([u,v])=>kernel((u-x)/100,(v-y)/100)),1,x/100,y/100];
  const matrix=from.map(([x,y],i)=>{
    const a=row(x,y);
    a[i]+=softness;
    return [...a,to[i][0]-x,to[i][1]-y];
  });
  for(let i=0;i<3;i++)matrix.push([...matrix.slice(0,n).map(a=>a[n+i]),0,0,0,0,0]);
  for(let k=0;k<n+3;k++){
    let pivot=k;
    for(let i=k+1;i<n+3;i++)if(Math.abs(matrix[i][k])>Math.abs(matrix[pivot][k]))pivot=i;
    [matrix[k],matrix[pivot]]=[matrix[pivot],matrix[k]];
    const m=matrix[k], div=m[k];
    if(Math.abs(div)<1e-10)throw new Error('Dependent landmarks');
    for(let j=k;j<n+5;j++)m[j]/=div;
    for(let i=0;i<n+3;i++)if(i!==k){
      const a=matrix[i],q=a[k];
      for(let j=k;j<n+5;j++)a[j]-=m[j]*q;
    }
  }
  return (x,y)=>{
    const a=row(x,y);
    let dx=0,dy=0;
    for(let j=0;j<n+3;j++){
      dx+=a[j]*matrix[j][n+3];
      dy+=a[j]*matrix[j][n+4];
    }
    return [dx,dy];
  };
}

function area([,a,b,c],p) {
  return (p[b][1]-p[a][1])*(p[c][2]-p[a][2])-(p[c][1]-p[a][1])*(p[b][2]-p[a][2]);
}

// Very thin triangles along scallops can buckle under foreshortening.
// Project the shortest altitude back onto its original side of the base.
export function constrain(points,triangles,posed) {
  const rest=triangles.map(t=>area(t,points));
  for(let pass=0;pass<80;++pass){
    let bad=0;
    for(let i=0;i<triangles.length;i++){
      const tri=triangles[i],a=area(tri,posed);
      if(a/rest[i]>.025)continue;
      const [,ia,ib,ic]=tri;
      const u=posed[ia],v=posed[ib],w=posed[ic];
      const grad=[[u,v[2]-w[2],w[1]-v[1]],[v,w[2]-u[2],u[1]-w[1]],[w,u[2]-v[2],v[1]-u[1]]];
      const scale=(rest[i]*.08-a)/grad.reduce((s,[,x,y])=>s+x*x+y*y,0);
      for(const [p,x,y] of grad){p[1]+=x*scale;p[2]+=y*scale}
      bad++;
    }
    if(!bad)return;
  }
}

export function checkWinding(id,points,triangles,frames) {
  const rest=triangles.map(t=>area(t,points));
  for(const {key,positions} of frames) {
    const posed=points.map(([i,x,y])=>[i,x+positions[i][1],y+positions[i][2]]);
    for(const [index,t] of triangles.entries()) {
      if(!(area(t,posed)*rest[index]>0)) throw new Error(`Fold in ${id} triangle ${index} at ${JSON.stringify(key)}`);
    }
  }
}
