// The alpha.6 background and the native hit targets use a 1600x900 viewport.
export const roomCrops = {
  wide: [0, 0, 1600, 900],
  close: [276, 297, 1040, 585],
};
export const furniture = [
  { id: 'read', label: '继续阅读', rect: [556, 501, 116, 156] },
  { id: 'nap', label: '邀她休息', rect: [1120, 579, 425, 134] },
];

// The new reading nook has books on the side table and a cushion for resting.
export const readingNook = [
  { id: 'read', label: '继续阅读', rect: [235, 455, 246, 126] },
  { id: 'nap', label: '邀她休息', rect: [1220, 400, 162, 158] },
];

export function roomSizeMatches(scene, width, height) {
  return scene ? width === scene.width && height === scene.height
    : width > 0 && width <= 4096 && width * 9 === height * 16;
}

export function roomCrop(portrait, camera) {
  // A transparent vignette keeps the same seat, feet and flukes as the wide view.
  if (camera === 'compact') camera = 'wide';
  if (!portrait?.scene) return roomCrops[camera];
  const { width, height, origin } = portrait.scene;
  if (camera === 'wide') {
    // Fit the entire artwork without trimming the floor or stretching the actor.
    // A negative crop origin leaves transparent, click-through margins.
    const w = Math.max(width, height * 16 / 9);
    const h = w * 9 / 16;
    return [(width - w) / 2, (height - h) / 2, w, h];
  }
  // Keep the head and book in view. Center on the seat, not the tail's extent.
  const w = Math.min(portrait.height, width, height * 16 / 9);
  const h = w * 9 / 16;
  const x = Math.max(0, Math.min(width - w, origin[0] + portrait.anchor[0] - w / 2));
  return [x, Math.min(height - h, origin[1]), w, h];
}

export function seating(portrait) {
  if (portrait.scene) return [...portrait.scene.origin, 1];
  const scale = 576 / portrait.height;
  return [765 - portrait.anchor[0] * scale, 624 - portrait.anchor[1] * scale, scale];
}

function roomTransform(ctx, portrait, camera) {
  const [x, y, w, h] = roomCrop(portrait, camera);
  ctx.scale(ctx.canvas.width / w, ctx.canvas.height / h);
  ctx.translate(-x, -y);
}

function paintLegacyShadows(ctx) {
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
}

// Both contact shadows and the furniture stay on the native click-through surface.
export function paintRoom(ctx, image, camera, portrait) {
  if (camera === 'compact' && !image) {
    // A legacy pack can show the reader alone, never an unsolicited full room.
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    return;
  }
  const scene = portrait?.scene;
  if (!roomSizeMatches(scene, image.naturalWidth ?? image.width, image.naturalHeight ?? image.height)) {
    throw new RangeError('Reading room dimensions do not match the portrait.');
  }
  ctx.save();
  try {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    roomTransform(ctx, portrait, camera);
    ctx.drawImage(image, 0, 0, scene?.width ?? 1600, scene?.height ?? 900);
    if (!scene) paintLegacyShadows(ctx);
  } finally {
    ctx.restore();
  }
}

export function paintReader(ctx, portrait, camera, pose) {
  const [x, y, scale] = seating(portrait);
  ctx.save();
  try {
    roomTransform(ctx, portrait, camera);
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    return portrait.draw(ctx, pose);
  } finally {
    ctx.restore();
  }
}

export function roomPacket(image, camera, notice = '', portrait) {
  if (camera === 'off') return new Uint8Array([0]);
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  paintRoom(ctx, image, camera, portrait);
  // Visible feedback must not enlarge the foreground HWND's hit region.
  if (notice) {
    const [x, y, w, h] = roomCrop(portrait, camera);
    ctx.translate(Math.max(0, -x / w) * canvas.width, Math.max(0, -y / h) * canvas.height);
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
