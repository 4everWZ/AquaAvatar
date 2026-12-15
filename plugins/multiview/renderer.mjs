// Two adjacent hand-authored shapes share one triangulation. Work with
// premultiplied samples so a transparent boundary cannot darken the background.
const vertex = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec2 atlas;
out vec2 coord;
void main(){
  coord = atlas;
  gl_Position = vec4(position/vec2(270.,-320.) + vec2(-1.,1.),0.,1.);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D art;
in vec2 coord;
out vec4 pixel;
void main(){
  pixel = texture(art,coord);
}`;

export function rendererFor(canvas) {
  const gl = canvas.getContext('webgl2', { alpha:true, antialias:true, premultipliedAlpha:true });
  if (!gl) throw new Error('WebGL 2 unavailable');
  const release = [];
  function use(handle, drop) {
    if (!handle) throw new Error('GPU allocation failed');
    release.unshift(() => drop.call(gl,handle));
    return handle;
  }
  const textures = new Map();
  function dispose() {
    for (const [,tex] of textures) gl.deleteTexture(tex);
    textures.clear();
    release.splice(0).forEach(drop => drop());
  }
  try {
    const program = use(gl.createProgram(),gl.deleteProgram);
    for (const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
      const shader = use(gl.createShader(type),gl.deleteShader);
      gl.shaderSource(shader,src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program,'art'),0);
    const points = use(gl.createBuffer(),gl.deleteBuffer);
    const faces = use(gl.createBuffer(),gl.deleteBuffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, points);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,faces);
    for (const [i,width,offset] of [[0,2,0],[1,2,8]]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,width,gl.FLOAT,false,16,offset);
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    function bind(layer) {
      gl.activeTexture(gl.TEXTURE0);
      let texture = textures.get(layer);
      if (!texture) {
        texture = gl.createTexture();
        if (!texture) throw new Error('GPU texture allocation failed');
        textures.set(layer,texture);
        gl.bindTexture(gl.TEXTURE_2D,texture);
        for (const edge of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,edge,gl.CLAMP_TO_EDGE);
        for (const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,layer.canvas);
      } else {
        gl.bindTexture(gl.TEXTURE_2D,texture);
        if (layer.changed) {
          gl.texSubImage2D(gl.TEXTURE_2D,0,layer.left,layer.top,gl.RGBA,gl.UNSIGNED_BYTE,layer.patch);
        }
      }
      layer.changed = false;
    }
    let topology;
    return {
      begin() {
        if (gl.isContextLost()) throw new Error('Lost graphics context');
        gl.viewport(0,0,canvas.width,canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
      },
      draw({mesh, layer}) {
        gl.bufferData(gl.ARRAY_BUFFER,mesh.data,gl.DYNAMIC_DRAW);
        if (mesh.indices !== topology) {
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
          topology = mesh.indices;
        }
        bind(layer);
        gl.drawElements(gl.TRIANGLES,mesh.indices.length,gl.UNSIGNED_SHORT,0);
      },
      dispose,
    };
  } catch (err) {
    dispose();
    throw err;
  }
}
