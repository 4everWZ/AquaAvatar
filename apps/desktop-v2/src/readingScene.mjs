// Geometry for the approved reading plate. Every point is in the same 1600x900 room.
export const roomCrops = {
  wide: [0, 0, 1600, 900],
  close: [276, 297, 1040, 585],
};
export const furniture = [
  { id: 'read', label: '继续阅读', rect: [556, 501, 116, 156] },
  { id: 'nap', label: '邀她休息', rect: [1120, 579, 425, 134] },
];

export function seating(portrait) {
  const scale = 576 / portrait.height;
  return [765 - portrait.anchor[0] * scale, 624 - portrait.anchor[1] * scale, scale];
}

function roomTransform(ctx, camera) {
  const [x, y, w, h] = roomCrops[camera];
  ctx.scale(ctx.canvas.width / w, ctx.canvas.height / h);
  ctx.translate(-x, -y);
}

// Shadows are part of the non-interactive native background.
export function paintRoom(ctx, image, camera) {
  ctx.save();
  roomTransform(ctx, camera);
  ctx.drawImage(image, 0, 0, 1600, 900);
  for (const [x, y, rx, ry] of [[762, 625, 165, 24], [745, 847, 85, 13], [887, 836, 109, 12]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    fade.addColorStop(0, '#23102287');
    fade.addColorStop(1, '#23102200');
    ctx.fillStyle = fade;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  ctx.restore();
}

export function paintReader(ctx, portrait, camera, pose) {
  const [x, y, scale] = seating(portrait);
  ctx.save();
  try {
    roomTransform(ctx, camera);
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    return portrait.draw(ctx, pose);
  } finally {
    ctx.restore();
  }
}

export function roomPacket(image, camera, notice = '') {
  if (camera === 'off') return new Uint8Array([0]);
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  paintRoom(ctx, image, camera);
  // Visible feedback must not enlarge the foreground HWND's hit region.
  if (notice) {
    ctx.font = '600 20px "Microsoft YaHei UI", sans-serif';
    const lines = notice.match(/.{1,13}/gu) ?? [];
    const width = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 32;
    ctx.fillStyle = '#142b47ed';
    ctx.beginPath();
    ctx.roundRect(18, 18, width, 16 + 28 * lines.length, 16);
    ctx.fill();
    ctx.fillStyle = '#fff3d7';
    ctx.textBaseline = 'middle';
    lines.forEach((line, i) => ctx.fillText(line, 34, 40 + i * 28));
  }
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const packet = new Uint8Array(pixels.length + 1);
  packet[0] = camera === 'wide' ? 2 : 1;
  packet.set(pixels, 1);
  return packet;
}
