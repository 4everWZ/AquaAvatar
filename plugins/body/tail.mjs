import { clamp, makeGridMesh, mix, smoothstep } from '../../packages/engine/mesh.mjs';

function rotateXYZ(x, y, z) {
  const sx = Math.sin(x);
  const cx = Math.cos(x);
  const sy = Math.sin(y);
  const cy = Math.cos(y);
  const sz = Math.sin(z);
  const cz = Math.cos(z);
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
}

function apply(matrix, x, y, z) {
  return [
    matrix[0] * x + matrix[1] * y + matrix[2] * z,
    matrix[3] * x + matrix[4] * y + matrix[5] * z,
    matrix[6] * x + matrix[7] * y + matrix[8] * z,
  ];
}

function multiply(parent, local) {
  const first = apply(parent, local[0], local[3], local[6]);
  const second = apply(parent, local[1], local[4], local[7]);
  const third = apply(parent, local[2], local[5], local[8]);
  return [first[0], second[0], third[0], first[1], second[1], third[1], first[2], second[2], third[2]];
}

function move(origin, rotation, x, y, z) {
  const displacement = apply(rotation, x, y, z);
  return displacement.map((value, index) => origin[index] + value);
}

function skinInfluence(x, y, shape) {
  const [root, middle, heel] = shape.joints;
  const first = projection(x, y, root, middle);
  const second = 1 + projection(x, y, middle, heel);
  const join = smoothstep(middle[1] - 150, middle[1] + 150, y);
  const progress = mix(first, second, join);
  const baseToCenter = smoothstep(0.42, 1.44, progress);
  const farLobe = Math.max(0, x - heel[0] - 45);
  const centerToFluke = smoothstep(heel[1] - 195, heel[1] + 41, y + farLobe * 0.15);
  const wingDistance = x - heel[0];
  return { x, y, baseToCenter, centerToFluke, wingDistance };
}

function projection(x, y, source, target) {
  const dx = target[0] - source[0];
  const dy = target[1] - source[1];
  return ((x - source[0]) * dx + (y - source[1]) * dy) / (dx * dx + dy * dy);
}

export function createTailMesh(rig) {
  const shape = rig.body.tail;
  const [x, y, right, bottom] = rig.textureRegions['01'];
  const mesh = makeGridMesh({
    x, y, width: right - x, height: bottom - y, columns: 31, rows: 34,
    imageWidth: rig.width, imageHeight: rig.height,
  });
  const vertices = [];
  for (let index = 0; index < mesh.positions.length; index += 2) {
    vertices.push(skinInfluence(mesh.positions[index], mesh.positions[index + 1], shape));
  }

  const [root, middle, heel] = shape.joints;
  return {
    build(motion, body) {
      const drive = shape.amplitude;
      const rootSpeed = clamp(motion.root.value * drive, -1.42, 1.42);
      const bend = clamp(motion.middle.value * drive, -1.34, 1.34);
      const curl = clamp(motion.fluke.value * drive, -1.22, 1.22);
      const twist = motion.twist.value * drive;
      const rootRotation = rotateXYZ(rootSpeed * 0.21, twist * 0.3, motion.lean.value * 0.045 - rootSpeed * 0.145);
      const centerRotation = multiply(rootRotation, rotateXYZ(bend * -0.28, twist * 0.29, bend * 0.22));
      const leafRotation = multiply(centerRotation, rotateXYZ(curl * 0.40, twist * 0.76, curl * -0.097));
      const [rootX, rootY] = body(root[0], root[1]);
      const rootOrigin = [rootX, rootY, 0];
      const centerOrigin = move(rootOrigin, rootRotation, middle[0] - root[0], middle[1] - root[1], 0);
      const leafOrigin = move(centerOrigin, centerRotation, heel[0] - middle[0], heel[1] - middle[1], 0);
      const focal = rig.height * 2.15;

      for (let index = 0; index < vertices.length; index += 1) {
        const { x, y, baseToCenter, centerToFluke, wingDistance } = vertices[index];
        const basal = move(rootOrigin, rootRotation, x - root[0], y - root[1], 0);
        const central = move(centerOrigin, centerRotation, x - middle[0], y - middle[1], 0);
        const wingSpan = clamp(wingDistance / shape.flukeSpan, -1, 1);
        const flex = Math.abs(wingSpan) ** 2 * (curl * 24 + twist * wingSpan * 25);
        const distal = move(leafOrigin, leafRotation, x - heel[0], y - heel[1] + flex * 0.42, flex);
        const finalX = mix(mix(basal[0], central[0], baseToCenter), distal[0], centerToFluke);
        const finalY = mix(mix(basal[1], central[1], baseToCenter), distal[1], centerToFluke);
        const finalZ = mix(mix(basal[2], central[2], baseToCenter), distal[2], centerToFluke);
        const perspective = focal / (focal - finalZ);
        mesh.positions[index * 2] = rootX + (finalX - rootX) * perspective;
        mesh.positions[index * 2 + 1] = rootY + (finalY - rootY) * perspective;
      }
      return mesh;
    },
  };
}
