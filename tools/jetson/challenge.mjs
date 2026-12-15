import { randomInt, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

// The challenge never uses a screenshot. A small bitmap font makes the actual PNG
// identical across hosts, including headless Linux without installed fonts.
const font = {
  0: '75557', 1: '26227', 2: '71747', 3: '71717', 4: '55711',
  5: '74717', 6: '74757', 7: '71111', 8: '75757', 9: '75717',
  A: '25755', B: '65656', D: '65556', F: '74744', I: '72227',
  L: '44447', P: '75744', S: '74717', U: '55557',
};

function u32(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value);
  return b;
}

function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), bytes, u32(crc32(bytes))]);
}

export function screen({ status, number }) {
  const w = 640, h = 360, stride = 1 + w * 3;
  const pixels = Buffer.alloc(h * stride);
  function rect(x, y, width, height, color) {
    const rgb = Buffer.from(color, 'hex');
    for (let i = y; i < y + height; i++) {
      const start = stride * i + 1 + x * 3;
      pixels.fill(rgb, start, start + width * 3);
    }
  }
  function print(text, x, y, size, color) {
    for (const char of text) {
      [...font[char]].forEach((row, i) => {
        for (let j = 0; j < 3; j++) {
          if (Number(row) & (4 >> j)) rect(x + j * size, y + i * size, size, size, color);
        }
      });
      x += 4 * size;
    }
  }
  rect(0, 0, w, h, 'e3ebf6');
  rect(32, 24, 576, 312, 'ffffff');
  rect(32, 24, 576, 36, '152b4a');
  ['fb7867', 'ffce65', '58ce94'].forEach((color, i) => rect(46 + i * 22, 36, 12, 12, color));
  print('BUILD', 72, 119, 9, '425d7c');
  print(number, 72, 189, 15, '152b4a');
  rect(354, 135, 220, 110, status === 'PASS' ? '007356' : 'b42a38');
  print(status, 374, 160, 12, 'ffffff');
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function challenge() {
  const first = randomInt(1000, 10000);
  const second = 1000 + (first - 1000 + randomInt(1, 9000)) % 9000;
  const states = randomInt(2) ? ['PASS', 'FAIL'] : ['FAIL', 'PASS'];
  return {
    runId: randomUUID(),
    turns: [first, second].map((number, i) => ({
      id: ['A', 'B'][i], status: states[i], number: String(number),
    })),
  };
}
