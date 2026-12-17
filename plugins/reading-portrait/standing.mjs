import { makeGridMesh } from '../../packages/engine/mesh.mjs';
import { contactType, response } from '../body/contact.mjs';
import { bindGroundedTail } from './index.mjs';

// Recenter the entire assembly in the legacy viewport. The wider tail keeps
// its full painted span, with clearance for the shoe and both fluke tips.
const dx = -241;
const headPoint = (x, y) => [x + dx, y];

function plate(createCanvas, image, layer, order, bounds) {
  const [x, y, right, bottom] = bounds;
  const width = right - x, height = bottom - y;
  const source = createCanvas(width, height);
  source.getContext('2d').drawImage(image, -x, -y);
  const mesh = makeGridMesh({
    x: 0, y: 0, width, height, columns: 1, rows: layer === '01' ? 64 : 1,
    imageWidth: width, imageHeight: height,
  }, (px, py) => [x + px + dx, y + py]);
  return { mesh, source, topologyId: layer, layer, order };
}

/** Desktop-only assembly for the marked 1664 x 2496 standing plates.
 *  Keep the approved blue dorsal surface intact from shaft to tips. */
export const standingBodyPlugin = {
  id: 'standing-portrait',
  domain: 'rig',
  apiVersion: 1,
  layerIds: ['01', '03'],
  create({ form, rig, images, createCanvas }) {
    if (form !== 'mature' || rig.width !== 1664 || rig.height !== 2496) {
      throw new TypeError('The grounded standing tail requires the Mature rig.');
    }
    const fin = plate(createCanvas, images['01'], '01', 10, [720, 1080, 1664, 2430]);
    const torso = plate(createCanvas, images['03'], '03', 30, rig.textureRegions['03']);
    const move = bindGroundedTail(fin.mesh, [[904, 1329], [1322, 2047], [1263, 2247]], [1247, 2405]);
    const [pivotX, pivotY] = rig.body.neck;
    const body = { pivotX, pivotY, dx, dy: 0, rotation: 0, headPoint, collarPoint: headPoint };
    return {
      contributeFrame(frame) {
        const pose = response(frame.pose, frame.time, frame.touch);
        return { pose: { ...pose, yaw: 0, turn: 0, pitch: 0, lean: 0 }, body };
      },
      buildFrame(frame) {
        move(frame.time);
        if (frame.contact) {
          frame.contact.type = contactType(frame.contact, body, rig.body, torso, fin);
          frame.contact.side = frame.contact.x < pivotX + dx ? -1 : 1;
        }
        return [fin, torso];
      },
      dispose() {
        fin.source.width = torso.source.width = 0;
      },
    };
  },
};
