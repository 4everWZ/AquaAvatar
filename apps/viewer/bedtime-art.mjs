// Original synthetic storyboard. Coordinates are in the room, never in screen pixels.
const tau = Math.PI * 2;
const mix = (a, b, t) => a + (b - a) * t;
function ease(value, start = 0, end = 1) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function brushes(c) {
  const shade = (g, colors) => {
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  };
  const linear = (x, y, u, v, ...colors) => shade(c.createLinearGradient(x, y, u, v), colors);
  const glow = (x, y, radius, ...colors) => shade(c.createRadialGradient(x, y, 0, x, y, radius), colors);
  const paint = (shape, fill, line, width = 1) => {
    if (fill) {
      c.fillStyle = fill;
      c.fill(shape);
    }
    if (line) {
      c.strokeStyle = line;
      c.lineWidth = width;
      c.stroke(shape);
    }
    return shape;
  };
  const p = (d, ...style) => paint(new Path2D(d), ...style);
  const s = (d, line, width) => p(d, null, line, width);
  const box = (x, y, w, h, r, ...style) => {
    const rect = new Path2D();
    rect.roundRect(x, y, w, h, r);
    return paint(rect, ...style);
  };
  const o = (x, y, w, h, ...style) => {
    const ellipse = new Path2D();
    ellipse.ellipse(x, y, w, h, 0, 0, tau);
    return paint(ellipse, ...style);
  };
  const at = (x, y, angle = 0) => {
    c.save();
    c.translate(x, y);
    if (angle) c.rotate(angle);
  };
  const done = () => c.restore();
  const star = (x, y, r, fill, line) => {
    at(x, y);
    c.scale(r, r);
    p('M0 -1 Q.11 -.13 .74 0 Q.11 .1 0 1 Q-.1 .12 -.74 0 Q-.1 -.14 0 -1Z', fill, line, .06);
    done();
  };
  return { c, p, s, box, o, at, done, star, linear, glow };
}

const ink = '#302649', glint = '#ffedbc', brass = '#d49569';
function windowAndSea({ c, p, s, o, at, done, star, linear, glow }) {
  at(269, 247);
  o(0, 13, 217, 217, '#15193b80');
  o(0, 0, 213, 213, linear(-120, -195, 128, 220, '#e9b080', '#95555d', '#703f60', '#ffd291'), ink, 4);
  o(0, 0, 202, 202, '#573a5c', '#f3b783', 2);
  for (let i = 0; i < 16; i++) {
    at(0, 0, tau * i / 16);
    o(0, -190, 5, 5, brass, ink, 2);
    o(-1, -192, 2.3, 1.5, glint);
    done();
  }
  c.clip(o(0, 0, 178, 178, linear(0, -180, 0, 110, '#111442', '#333381', '#776ebe', '#fda189'), '#f4b889', 5));
  for (let i = 0; i < 84; i++) {
    const x = 170 * Math.sin(i * i), y = -160 + (i * 43 % 196);
    if (i % 9 === 0) star(x, y, 3 + i % 6, '#fffbd5');
    else o(x, y, i % 3 * .55 + .5, 1, '#d5e8ff');
  }
  o(-39, -64, 100, 100, glow(-39, -64, 100, '#ffd9aa90', '#ffd29700'));
  p('M-24 -115 A52 52 0 1 0 9 -31 A50 50 0 0 1 -24 -115', linear(-30, -115, -50, -16, '#fffbe2', '#ffd48a'));
  p('M-180 -2 Q-146 -27 -111 -5 Q-87 -2 -72 4 L-182 5 M195 -48 Q139 -66 120 -39 Q103 -41 95 -33 L57 -29 L182 -30', '#ffbac246');
  p('M-190 13 L-120 12 Q-80 -12 -61 17 L101 14 Q144 -7 184 3 L185 54 L-187 54', '#6e5d9b');
  p('M-190 33 L190 33 L190 179 L-190 179', linear(0, 30, 0, 161, '#5792b8', '#20528e', '#172656'));
  for (let i = 0; i < 55; i++) {
    const x = 150 * Math.sin(i * 6.9), y = 35 + (i * 43 % 118);
    s(`M${x} ${y}q8 -2 ${i % 4 * 10 + 8} 0`, '#a7edff63', i % 2 + 1);
    if (i < 18) o(-42 + 20 * Math.sin(i * 7), 36 + i * 6, 4 + i % 6 * 4, 1.5, '#ffe4b786');
  }
  p('M51 68 Q74 63 99 67 Q93 79 62 77 Z M76 27 L55 61 L76 60Z M80 32 L96 62 L80 60Z', '#ffeed5');
  p('M-172 -135 L-85 -179 L-182 48Z M95 -166 L144 -146 L-7 176 L-50 182Z', '#c5f5ff13');
  done();
}

function light({ p, s, o, box, at, done, star, linear, glow }, x, y) {
  at(x, y);
  o(0, -103, 230, 230, glow(0, -103, 230, '#ffb968b4', '#fe7a563b', '#f7714500'));
  o(2, -1, 51, 8, '#3119358c');
  box(-33, -16, 66, 13, 6, brass, ink, 3);
  p('M-26 -14 Q-2 -20 -5 -45 L-5 -98 L5 -98 L5 -45 Q3 -21 26 -14Z', '#fcc08a', ink, 2);
  o(0, -135, 6, 11, glint, brass, 2);
  s('M24 -75v33', brass, 2);
  star(24, -39, 8, glint);
  o(0, -78, 21, 15, '#fff4cd');
  p('M-53 -73 L-31 -133 Q0 -141 31 -133 L53 -73 Q42 -62 31 -72 Q17 -61 0 -72 Q-17 -61 -31 -72 Q-45 -62 -53 -73Z',
    linear(0, -140, 0, -66, '#d98353', '#ffce80', '#fff5bd'), '#904354', 2.5);
  s('M-30 -130 Q0 -137 30 -130 M-49 -80 Q0 -87 49 -80 M-17 -130 L-31 -73 M17 -130 L31 -73', '#fff2ba', 2);
  star(0, -101, 12, '#fff7de');
  done();
}

function shelfBooks({ c, box, at, done, s }, x, y, count) {
  const colors = ['#bd5e69', '#478294', '#66518b', '#d89572', '#48639b'];
  at(x, y);
  for (let i = 0; i < count; i++) {
    const w = 14 + (i * 7 % 11), h = 54 + (i * 23 % 32);
    at(0, 0, i === count - 1 ? .27 : 0);
    box(0, -h, w, h, 3, colors[i % colors.length], ink, 2);
    s(`M3 ${-h + 8}h${w - 6} M3 -8h${w - 6} M3 -13h${w - 6}`, '#f7ca8c', 1.7);
    box(w / 2 - 2, -h + 17, 4, 11, 2, '#f6bc91');
    done();
    c.translate(w + 1, 0);
  }
  done();
}

function plant({ p, s, o, at, done, linear }, x, y, size) {
  at(x, y);
  for (let i = 0; i < 8; i++) {
    at(0, -35, (i - 3.5) * .37);
    const h = (i % 3 * 13 + 55) * size;
    p(`M0 0 Q-31 ${-h * .54} 0 ${-h} Q27 ${-h * .43} 0 0`,
      linear(0, 0, 0, -h, '#1c4159', i % 2 ? '#67c5af' : '#36869b'), '#273758', 2);
    s(`M0 0v${-h * .76}`, '#a4dbc579', 1.5);
    done();
  }
  p('M-31 -42 Q-28 -9 -15 -3 Q0 3 15 -3 Q28 -9 31 -42Z', linear(-30, 0, 30, 0, '#8a6893', '#ffe4b3', '#dd8978'), ink, 3);
  o(0, -42, 34, 6, '#eba18a', ink, 2.5);
  s('M-22 -28 Q0 -14 22 -28', '#fff1bb', 3);
  done();
}

function studio(b) {
  const { p, s, o, box, at, done, star, linear } = b;
  for (const x of [116, 425]) {
    box(x, 536, 33, 188, 10, '#664158', ink, 4);
    box(x - 3, 699, 39, 12, 5, brass, ink, 2);
  }
  box(108, 531, 348, 73, 6, '#724157', ink, 4);
  for (const x of [121, 287]) {
    box(x, 548, 156, 45, 9, '#a05c62', ink, 3);
    box(x + 4, 551, 148, 37, 7, null, '#d5866d', 2);
    o(x + 77, 570, 8, 8, '#f3b57f', ink, 2);
  }
  box(82, 516, 402, 24, 9, linear(0, 516, 0, 540, '#f9bd87', '#9f5b63'), ink, 4);
  p('M83 518 L111 489 H457 L483 518Z', '#da8c73', '#4c3451', 3);
  s('M89 519H477', glint, 2);
  plant(b, 151, 500, 1.2);
  light(b, 412, 504);
  at(272, 500, -.04);
  for (let i = 0; i < 3; i++) {
    at((i % 2) * 11, -i * 17);
    box(-56, -16, 112, 18, 5, ['#318599', '#b46270', '#67528a'][i], ink, 2);
    box(-49, -12, 102, 10, 2, '#ffe1ac');
    done();
  }
  done();
  at(251, 447);
  o(0, -1, 34, 6, '#ffcf96', ink, 2);
  o(22, -21, 12, 11, null, glint, 4);
  p('M-23 -30 Q-22 1 -7 0 H7 Q23 -2 23 -30Z',
    linear(0, -30, 0, 0, '#ffedc8', '#e29383'), ink, 2.5);
  o(0, -30, 23, 5, '#985160', glint, 2);
  star(0, -16, 8, glint);
  s('M0 -39 C-21 -53 18 -61 2 -75 M13 -42 Q7 -50 16 -56', '#fff9cc77', 2);
  done();
  // The little upholstered stool is tucked under the desk.
  at(274, 660);
  o(0, 80, 124, 19, '#2013375e');
  for (const x of [-62, 62]) {
    box(x - 9, 10, 18, 73, 7, '#8f5060', ink, 3);
    box(x - 10, 62, 20, 11, 4, brass, ink, 2);
  }
  box(-85, -13, 170, 48, 21, '#ab5f6a', ink, 4);
  box(-93, -41, 186, 55, 24, linear(0, -40, 0, 16, '#67b2be', '#345289'), ink, 3);
  s('M-87 -18 Q-79 -4 0 -4 T87 -18', '#95d5d3', 2);
  for (const x of [-44, 0, 44]) star(x, -20, 10, glint);
  done();
  box(588, 166, 317, 17, 6, '#ac676b', ink, 3);
  s('M596 169H897', brass, 2);
  for (const x of [611, 845]) p(`M${x} 184h33l-30 29Z`, '#84485d', ink, 2);
  shelfBooks(b, 615, 164, 5);
  plant(b, 850, 165, .83);
  // A little model ship.
  at(766, 152);
  p('M-32 -8 H32 Q25 15 -13 10Z', '#de8968', ink, 2);
  s('M-3 -9v-47', glint, 2);
  p('M-8 -52 L-28 -15 H-8Z M2 -48 Q24 -37 26 -16H2Z', '#ffe3b7');
  star(-3, -58, 5, glint);
  done();
}

function shellChair({ o, p, s, at, done, box, linear, star }) {
  at(760, 583);
  for (const x of [-148, 148]) box(x - 16, 68, 32, 76, 14, brass, ink, 4);
  const pearl = linear(-150, -200, 123, 100, '#fff0c4', '#faad9e', '#bd657f', '#764669');
  for (const i of [-3, 3, -2, 2, -1, 1, 0]) {
    at(0, 52, i * .319);
    const h = 278 - i * i * 5;
    p(`M0 0 C-38 -25 -80 ${-h + 58} -51 ${-h + 27} Q0 ${-h - 23} 51 ${-h + 27} C80 ${-h + 58} 38 -25 0 0`,
      pearl, '#683855', 5);
    s(`M-40 -114 Q-65 ${-h + 48} -43 ${-h + 32} Q-2 ${-h - 13} 43 ${-h + 32}`, '#ffeac6', 4);
    s(`M-8 -52 Q-50 ${-h + 24} 0 ${-h + 31} Q44 ${-h + 33} 8 -52`, '#b65b734e', 4);
    done();
  }
  box(-200, -25, 400, 131, 54, linear(0, -20, 0, 100, '#a95779', '#683758', '#9e4a6d'), ink, 4);
  box(-157, -47, 314, 89, 44, linear(0, -51, 0, 42, '#ffb09b', '#d97587', '#954064'), '#783b62', 3);
  s('M-151 3 Q-118 25 0 21 T151 3 M-164 77 Q0 105 164 77', '#ffbc8d', 3);
  for (const i of [-1, 1]) {
    at(i * 179, -7);
    box(-41, -51, 82, 128, 38, linear(-35, -65, 32, 67, '#ffd297', '#d56482', '#813864'), '#693352', 4);
    o(0, -15, 32, 31, '#d77788', '#ffb990', 3);
    star(0, -15, 19, '#ffdd9a');
    done();
  }
  done();
}

function bed(b) {
  const { p, s, o, at, done, box, linear, star } = b;
  box(1009, 492, 113, 209, 14, '#77425d', ink, 3);
  box(992, 481, 147, 22, 7, '#c6756c', ink, 3);
  shelfBooks(b, 1020, 661, 4);
  light(b, 1063, 479);
  for (const x of [1155, 1505]) box(x, 633, 35, 105, 12, '#b6656a', ink, 4);
  p('M1424 606 Q1409 432 1494 394 Q1547 368 1561 399 L1560 631Z', '#88465e', ink, 5);
  s('M1442 524 Q1465 386 1546 401 L1546 489', '#eda675', 5);
  box(1110, 575, 456, 125, 34, linear(0, 590, 0, 695, '#5d3359', '#a25563'), ink, 4);
  box(1124, 629, 426, 57, 22, null, brass, 3);
  box(1107, 513, 459, 122, 48, linear(0, 511, 0, 633, '#baa9d8', '#fff2dc', '#c193b5'), ink, 4);
  s('M1118 580 Q1121 609 1158 609 H1515 Q1553 609 1555 582', '#fff7cf', 3);
  for (let i = 0; i < 2; i++) {
    at(1461 - i * 61, 492 + i * 32, -.5 + .34 * i);
    p('M-99 -45 Q-99 -63 -75 -51 Q0 -60 75 -51 Q106 -68 96 -36 Q109 -2 96 34 Q111 66 78 52 Q0 65 -77 52 Q-116 69 -95 31 Q-108 -10 -99 -45Z',
      linear(0, -56, 0, 54, '#fffadd', '#ffdfca', '#d09ab3'), '#784966', 3);
    s('M-87 -37q7 12 20 11 M86 -38q-7 12 -21 12 M-85 38l15 -9 M86 38l-11 -6', '#d692a5', 3);
    done();
  }
  star(1520, 656, 16, glint);
}

function room(b) {
  const { p, s, o, at, done, box, linear, star, glow } = b;
  box(0, 0, 1600, 900, 0, linear(0, 0, 0, 652, '#1a1a43', '#37336a', '#575283', '#312749'));
  for (let i = 0; i < 32; i++) {
    box(i * 50, 0, 21, 644, 0, '#e8abcf08');
    for (let j = 0; j < 7; j++) star(i * 50 + 35, j * 92 + i % 2 * 46, 6, '#eec8f112');
  }
  box(0, 481, 1600, 175, 0, '#382d53');
  for (let i = 0; i < 32; i++) box(i * 50, 494, 47, 137, 4, '#624364', '#251e40', 2);
  for (const y of [476, 626]) box(-4, y, 1608, 18, 4, '#89516a', ink, 3);
  box(0, 644, 1600, 256, 0, linear(0, 644, 0, 900, '#472b51', '#92546a', '#57304e'));
  for (const y of [647, 687, 737, 802, 884]) s(`M0 ${y}h1600`, '#311c4394', 3);
  for (let x = -3; x <= 3; x++) s(`M${837 + x * 215} 644l${x * 95 - 8} 256`, '#311c4385', 3);
  o(760, 770, 613, 109, '#2c193f70');
  o(760, 761, 612, 105, linear(0, 651, 0, 880, '#3c356c', '#55548e', '#3a3366'), ink, 4);
  o(760, 761, 582, 92, null, '#ac83a9', 3);
  o(760, 761, 544, 85, null, '#9871a2', 2);
  for (let i = 0; i < 30; i++) star(760 + 493 * Math.cos(tau * i / 30), 761 + 69 * Math.sin(tau * i / 30), 6, '#cb9cb1');
  for (const [x, w] of [[270, 247], [760, 255], [1310, 310]]) o(x, 706, w, 48, '#200f397d');
  windowAndSea(b);
  studio(b);
  // A framed whale constellation.
  at(1319, 234);
  box(-151, -109, 302, 218, 13, '#865068', ink, 4);
  box(-141, -99, 282, 198, 7, '#272656', brass, 3);
  p('M-92 6 Q-77 -54 -1 -23 Q48 0 65 -17 Q77 -49 111 -46 Q80 -31 83 -13 Q107 -11 109 11 Q89 -1 71 -1 Q47 44 -20 43 Q-97 38 -92 6Z',
    linear(0, -26, 0, 47, '#61b4c0', '#5162a1'), '#b1d8d2', 2);
  p('M-92 6 Q-38 42 48 15 Q-68 79 -92 6', '#eed1cb');
  p('M-14 13 Q-14 42 26 54 Q9 33 10 15', '#86b6ce', '#315784', 1.4);
  o(-62, 3, 3, 3, ink);
  s('M-39 -36 Q-50 -62 -72 -55 M-35 -36 Q-35 -64 -17 -65', '#84c4cb', 3);
  for (const [x, y] of [[-116,-17], [-53,67], [61,42], [31,-56], [100,59]]) star(x, y, 9, glint);
  done();
  for (const [x, width, sag] of [[385, 211, 92], [928, 302, 164], [1230, 370, 88]]) {
    s(`M${x} 0q${width / 2} ${2 * sag} ${width} 0`, '#b78278', 3);
    for (let i = 1; i < 6; i++) {
      const t = i / 6, u = x + width * t, v = 4 * sag * t * (1 - t);
      s(`M${u} ${v}v14`, brass, 2);
      o(u, v + 15, 31, 31, glow(u, v + 15, 31, '#ffce76ad', '#fd8c4c00'));
      star(u, v + 15, i % 2 ? 10 : 15, '#fff5c1');
    }
  }
  shellChair(b);
  bed(b);
  quilt(b, 0);
  // Small floating motes keep the warm pool of light behind the actor.
  for (const [x, y] of [[504,322], [531,345], [929,232], [882,289], [984,298], [646,257], [1063,284]]) {
    star(x, y, 4 + x % 8, '#f4d2ae94');
  }
  box(0, 0, 1600, 900, 0, glow(801, 478, 938, '#15072b00', '#15072b02', '#160f334d'));
}

const hairInk = '#202549', skin = '#ffdbcf', skinLine = '#a45268';
function whaleTail({ p, s, o, at, done, star, linear }, seconds, lift, lay) {
  const wave = Math.sin(seconds * 1.42);
  // The fluke has its own joint. Its root follows the skirt.
  at(-12, -13, .035 * wave - .055 * lift + .12 * lay);
  p('M7 0 C-86 8 -94 168 -204 86 C-161 203 -65 212 -13 126 Q7 99 29 46Z',
    linear(-79, 19, -109, 162, '#253677', '#247cb2', '#3bbed2', '#659cde'), hairInk, 4);
  p('M-201 91 Q-146 169 -50 124 Q-115 222 -201 91', '#bff2ec');
  s('M-177 113 Q-130 138 -98 110', '#75e8e9', 3);
  for (const [x, y, r] of [[-69,103,10], [-88,126,5], [-111,129,3], [-63,122,3]]) star(x, y, r, glint);
  at(-199, 91, .1 * wave);
  const fin = linear(0, 0, -45, -100, '#245897', '#37b5d2', '#acfcf1');
  p('M7 17 Q-4 -7 -42 -3 Q-110 4 -119 -61 Q-96 -49 -65 -50 Q-23 -49 -11 -20 Q-12 -72 61 -93 Q40 -70 41 -44 Q45 -23 8 3Z',
    fin, hairInk, 4);
  s('M-111 -53 Q-80 -9 -26 -22 M50 -83 Q13 -57 9 -18', '#89e8ed', 3);
  o(-61,-35,6,3,'#cef9ed');
  star(18, -48, 9, '#e6fff9');
  done();
  done();
}

function backHair({ p, s, at, done, linear }, seconds, side, drape) {
  at(0, -224);
  const end = Math.round(12 * Math.sin(seconds * 1.53)) - 42 * side;
  // The lock resting behind the cushion stays clear of the book on the seat.
  p(`M-46 -20 Q-70 -2 -64 73 C-65 155 ${-143 + end} 183 ${-121 + end} 252 Q${-105 + end} 285 ${-61 + end} 256 Q${-87 + end} 264 ${-84 + end} 220 Q-74 245 -41 263 Q25 299 ${80 - 49 * drape} 253 Q${128 - 90 * drape} 221 ${79 - 40 * drape} 163 Q62 127 56 51 Q61 -8 32 -41Z`,
    linear(0, -31, 0, 268, '#272962', '#1f4f99', '#2778b3', '#695aa5'), hairInk, 4);
  p(`M-53 13 C-39 161 ${-157 + end} 205 ${-97 + end} 240 C${-133 + end} 183 -14 143 -53 13`, '#458bd0');
  s(`M-48 66 Q-56 142 ${-89 + end} 183 M34 132 Q${86 - 56 * drape} 192 ${74 - 55 * drape} 221`, '#62bfe5', 3);
  done();
}

function eye({ p, s, at, done, linear, o, c }, x, y, look, closed, flip) {
  at(x, y);
  if (flip) c.scale(-1, 1);
  p('M-14 8 Q-10 3 4 5 Q12 9 2 12 Q-13 14 -14 8', '#f7959948');
  s(`M-8 -13Q2 ${look ? -18 : -14} 9 -12`, '#613c65', 1.9);
  if (closed) s('M-11 -2 Q-4 5 9 0 M-8 0l-5 -1', '#3d2045', 2.7);
  else {
    p('M-10 -4 Q-3 -11 9 -2 Q8 6 0 6 Q-8 6 -10 -4', '#fff7ea');
    at(0, look ? -1 : .45);
    o(0, 0, 5.8, 6.25, linear(0, -5, 0, 6, '#181439', '#2e4d83', '#59d9e9'), '#392548', 1.3);
    o(0, -1, 2.6, 4, '#202751');
    o(flip ? 2 : -2, -3, 2.15, 1.9, '#ffffff');
    o(2, 3.5, 1.25, .8, '#fafff8');
    done();
    p('M-15 -8 L-8 -6 Q-1 -11 10 -2 Q0 -7 -9 -2Z', '#30193c');
    s('M-11 -4 Q-2 -10 9 -2 M-8 -5l-3 -4', '#30193c', 1.8);
  }
  done();
}

function head(b, { seconds, speaking }, side, sleeping, reading) {
  const { p, s, o, at, done, star, linear } = b;
  const blink = sleeping || (seconds + .3) % 4.3 < .145 || (seconds + .3) % 7.9 < .11;
  at(0, -222, (reading && !speaking ? .075 : -.045) + Math.sin(seconds * 1.6) * .014);
  const face = linear(0, -27, 0, 45, '#e5929d', '#ffdacd', '#ffebd6');
  const blue = linear(-47, -56, 27, 34, '#5378de', '#399ddd', '#214e98', '#333372');
  if (side) {
    p('M-41 -24 Q-31 -58 26 -35 Q45 -19 42 -3 L49 9 L43 12 L40 26 Q30 46 18 44 L-10 35 Q-37 21 -41 -24', face, hairInk, 2.8);
    eye(b, 29, 5, speaking, blink, false);
  } else {
    p('M-44 -21 Q-37 -53 23 -44 Q50 -31 42 10 Q37 37 4 47 Q-29 41 -39 12Z', face, hairInk, 2.8);
    eye(b, -14, 6, speaking, blink, false);
    eye(b, 21, 6, speaking, blink, true);
    s('M5 17l-1 2 2 1', '#d08680', 1.4);
    o(6, 16, 1.3, 1, '#fff9e0');
  }
  at(side ? 36 : 5, side ? 22 : 28);
  if (speaking && !sleeping) {
    const open = 4.5 + Math.sin(seconds * 23) * 2.3;
    p(`M-6 -2 Q0 0 6 -2 Q0 ${open * 2} -6 -2`, '#b5556c', '#97405b', 1.3);
  } else s('M-4 0 Q0 2.5 5 -1', '#ae5462', 1.6);
  done();
  // The three-quarter and profile fringes leave different parts of the face visible.
  p(side
    ? 'M-51 51 Q-83 -25 -33 -55 Q21 -83 46 -31 Q55 -11 49 0 Q34 -4 26 -24 Q23 -14 7 -8 Q-7 17 -30 16 L-24 43Z'
    : 'M-51 45 Q-82 -31 -30 -58 Q23 -80 49 -36 Q65 -11 47 45 Q48 11 33 -8 L19 -31 Q18 -19 8 -12 Q11 -23 5 -28 Q-4 -9 -24 -7 L-16 -22 Q-28 -11 -34 -9 L-38 10Z',
    blue, hairInk, 3);
  s('M-48 -10 Q-30 -58 17 -50 M-30 -21 Q-4 -49 11 -46 M21 -48 Q40 -34 41 -19', '#75daee', 2.2);
  p('M-42 -33 Q-9 -66 24 -44 L11 -45 L8 -39 L1 -44 L-12 -39 L-9 -43Z', '#c4f5ff8a');
  s('M-6 -58 Q18 -83 30 -69 M-7 -58 Q-22 -73 -35 -65', '#58b9dc', 3);
  // Pearl star and tiny fan on the temple.
  at(side ? -13 : -44, -3);
  p('M5 10 Q-23 9 -29 -20 L-17 -15 L-21 -31 Q1 -26 5 10', '#8cdeef', hairInk, 2);
  s('M-17 -17L0 2 M-15 -24L-6 -9', '#fcffff', 1.5);
  star(0, 0, 18, '#ffdf85', '#9c5a51');
  o(0, 0, 4.5, 4.5, '#fff6d3');
  s('M-4 9Q-11 22 -2 33', glint, 1.8);
  o(-2, 35, 3.5, 6, '#fff0d1', '#cb8664', 1.5);
  done();
  done();
}

function shoes({ c, p, s, at, done, linear, star }, stride, rise, side, seated, index) {
  const x = index * (side ? 6 : 29) + stride + seated * 17;
  at(x, -rise, -.06 * index * (1 - side) + rise * .009);
  if (!side && index < 0) c.scale(-1, 1);
  p('M-10 -107 L13 -107 L10 -28 Q13 -21 26 -13 L15 -7 L-9 -15Z',
    linear(0, -88, 0, -11, '#986e95', '#fde3d8'), ink, 2);
  p('M-12 -26 L-2 -19 Q8 -12 15 -20 Q37 -15 35 -7 Q32 -1 -11 -2Z', '#323576', hairInk, 2.5);
  s('M-10 -6Q23 -4 32 -8 M-9 -22L12 -30 M-12 -34L11 -24', '#d8976d', 2.3);
  star(12, -23, 7, glint);
  done();
}

function walkingSkirt({ p, s, star, linear }, phase) {
  const hem = phase * 14;
  p(`M-41 -24 Q-59 61 ${-134 + hem} 168 Q-74 206 0 180 Q48 196 ${87 + hem} 164 Q49 70 36 -26Z`,
    linear(0, 0, 0, 193, '#15428b', '#306fa9', '#24275f'), hairInk, 4);
  s(`M${-124 + hem} 165 Q-68 196 1 172 Q44 190 ${80 + hem} 161`, glint, 2);
  p(`M-39 -13 Q-47 47 ${-111 + hem} 158 Q-71 180 -12 158 Q49 175 ${73 + hem} 149 Q46 79 36 -25Z`,
    linear(-30, 0, 72, 0, '#667aba', '#f9fcff', '#a0badf'), '#453673', 2.4);
  p(`M-41 -22 Q-54 51 ${-111 + hem} 134 Q-57 156 7 130 Q20 43 21 -18Z`,
    linear(0, 0, 0, 145, '#234796', '#3b9ace', '#57dbe5'), '#333977', 2.6);
  s(`M-35 6 Q-45 75 ${-92 + hem} 129 M12 6 Q13 62 -4 126`, glint, 2);
  star(-31, 102, 17, glint);
  star(-52, 123, 7, glint);
}

function tuckedSkirt({ p, s, star, linear }, lay) {
  // The knees fold to the left as she pulls up the blanket.
  const heel = 139 - 96 * lay, bend = -43 - 34 * lay;
  p(`M-39 -24 Q-90 -32 -101 11 Q-122 ${heel - 24} ${bend - 20} ${heel} Q12 ${heel + 20} 64 ${heel - 12} Q83 27 33 -23Z`,
    linear(0, 0, 0, heel, '#22619c', '#307fbc', '#2b387c'), hairInk, 3.6);
  s(`M-103 ${heel - 22} Q-48 ${heel + 17} 55 ${heel - 15}`, glint, 3);
  star(-23, heel - 29, 11, glint);
}

function skirt({ p, s, star, at, done, linear }, seated) {
  const h = 185 - 67 * seated, drift = 8 * seated;
  const hem = `M-40 -28 Q-56 30 ${drift - 115} ${h - 8} Q${drift - 54} ${h + 20} ${drift} ${h + 3} Q${drift + 41} ${h + 18} ${drift + 111} ${h - 9} Q74 54 39 -28Z`;
  p(hem, linear(0, 0, 0, h, '#252960', '#3160a4', '#272e79'), hairInk, 4);
  s(`M${drift - 106} ${h - 13}q58 23 106 9 q52 15 104 -12`, '#ffc688', 3);
  p(`M-44 -22 Q-49 34 ${drift - 83} ${h - 22} Q${drift - 64} ${h - 1} ${drift - 46} ${h - 15} Q${drift - 6} ${h + 1} ${drift + 12} ${h - 18} Q${drift + 65} ${h - 5} ${drift + 91} ${h - 27} Q59 41 43 -20Z`,
    linear(-75, 0, 78, 0, '#768bd1', '#fff8eb', '#c8d9f4', '#f8ffe9', '#87b0df'), '#54356e', 2.5);
  for (const i of [-1, 1]) {
    at(0, 0);
    p(`M${i * 20} -15 Q${i * 26} 49 ${drift + i * 29} ${h - 31} Q${drift + i * 61} ${h - 22} ${drift + i * 84} ${h - 36} Q${i * 68} 54 ${i * 39} -34Z`,
      linear(0, 0, 0, h, '#246cb1', '#2b9cca', '#80dfe7'), '#3d4285', 2.4);
    s(`M${i * 34} 2 Q${i * 31} 54 ${drift + i * 41} ${h - 40}`, glint, 2.6);
    star(drift + i * 56, h - 54, 12, '#fffad2');
    star(drift + i * 48, h - 73, 4, glint);
    done();
  }
  const knees = 54 * seated;
  p(`M-45 1 Q-43 ${knees + 12} 57 ${knees * .48} Q-26 ${knees + 39} -45 1`, '#243e8547');
  s(`M-38 1 Q-17 ${knees + 1} 56 ${knees * .41}`, glint, 2.7);
  s(`M-38 6 Q-14 ${knees + 17} 53 ${knees * .65}`, '#fff5cf99', 1.7);
}

function bodice({ p, s, o, star, linear }, side) {
  p('M-15 -196 L-16 -165 Q-21 -154 -47 -150 Q-50 -127 -39 -107 H40 Q52 -133 44 -150 Q19 -152 15 -165 L14 -196Z',
    linear(0, -189, 0, -135, '#c56f88', '#ffddcc'), hairInk, 2.5);
  p(side
    ? 'M-28 -145 Q3 -121 30 -141 Q68 -123 35 -87 L42 -45 Q35 -19 43 -4 Q9 7 -39 -11 Q-26 -70 -39 -113Z'
    : 'M-53 -143 Q0 -110 51 -143 Q65 -116 38 -86 Q32 -69 45 -19 Q9 -2 -46 -18 Q-32 -61 -39 -86 Q-64 -119 -53 -143Z',
    linear(0, -137, 0, -19, '#fff7e6', '#dce9ff', '#c2c5ee'), hairInk, 3);
  p('M-48 -120 Q-35 -78 1 -82 Q39 -76 47 -120 Q31 -57 46 -23 L0 10 L-49 -21 Q-30 -67 -48 -120',
    linear(-42, 0, 46, 0, '#363176', '#27579c', '#22447d'), hairInk, 2.5);
  s('M-40 -85 Q-19 -62 -22 -20 M39 -85 Q20 -61 23 -20 M-43 -32 L0 -5 L42 -32', '#f4ba77', 2.6);
  s('M-19 -158 Q-4 -149 18 -158 M-32 -151 Q-7 -132 4 -119 Q21 -132 32 -151', '#eaad68', 3);
  star(side ? 21 : 4, -120, 16, '#ffda86', '#b35f56');
  o(side ? 21 : 4, -120, 3, 5, '#38afdc');
  star(1, -28, 16, '#ffe2a1');
  for (const y of [-63, -50]) o(0, y, 2.2, 2.2, '#ffc395');
}

function lock({ p, s, at, done, linear }, seconds, side) {
  const wave = 6 * Math.sin(seconds * 1.73);
  at(side ? -25 : -47, -209);
  p(`M-4 -19 Q18 -13 13 30 C5 84 ${51 + wave} 77 ${31 + wave} 126 Q${24 + wave} 138 ${7 + wave} 136 Q${34 + wave} 122 ${14 + wave} 101 C-35 39 2 36 -4 -19`,
    linear(0, 0, 0, 142, '#2655a9', '#37a9db', '#82ddf0'), '#273567', 2.5);
  s(`M4 11 Q-1 59 ${17 + wave} 83`, '#a7e9fa', 2.5);
  done();
}

function arm({ p, s, o, star, linear }, side, index, x, y) {
  const ax = index * (side ? 8 : 49), ay = -131;
  const elbowX = (ax + x) * .5 + index * (side ? 4 : 19);
  const elbowY = (ay + y) * .5 + Math.max(9, 66 - Math.abs(ay - y) * .34);
  const path = `M${ax} ${ay} Q${elbowX} ${elbowY} ${x} ${y}`;
  s(path, hairInk, 26);
  s(path, linear(ax, ay, x, y, '#bcd3fa', '#fff6e3', '#d2dcff'), 21);
  o(ax, ay, 17, 21, '#81d1ec', hairInk, 2.5);
  p(`M${ax - 17} -135 q17 -22 34 0 l4 14 q-25 -8 -40 0Z`, '#4e71b3', hairInk, 2);
  star(ax, -131, 9, glint);
  o(x, y, 13, 12, '#3454a0', hairInk, 2.2);
  o(x, y, 11, 9, '#f2c787');
}

function hand({ o, at, done, s }, x, y, index, holding) {
  at(x, y, holding ? index * .45 : -index * .3);
  o(0, 1, 8.7, 13, skin, skinLine, 1.8);
  o(-index * 7, -1, 3.4, 6.8, skin, skinLine, 1.1);
  if (holding) s('M-4 1h8 M-4 5h7', '#d1908c', 1.2);
  done();
}

// One continuous prop transform is shared across the two layers at handoff.
const release = .82;
function bookProgress({ step, progress }) {
  if (step === 'read') return 0;
  if (step === 'close_book') return progress * .42;
  if (step === 'put_book') return mix(.42, release, progress);
  return 1;
}

/** Only the placed book changes the room pass during this sequence. */
export function bookOnSofa(frame) {
  return bookProgress(frame) >= release;
}

function bookPose(t) {
  const fold = ease(t, 0, .42);
  const put = ease(t, .4, release);
  return {
    x: mix(760, 854, put), y: mix(474, 568, put) - Math.sin(Math.PI * put) * 13,
    fold, put, width: mix(69, 44, fold), height: mix(80, 17, put),
  };
}

function book({ p, s, box, at, done, star, linear }, { x, y, width, height, fold, put }) {
  at(x, y, -.04 * put);
  if (fold < 1) {
    const split = width * fold, crest = 14 * (1 - fold);
    for (const i of [-1, 1]) {
      const edge = width * i;
      p(`M${split} -38 Q${edge * .7} ${-40 - crest} ${edge} ${-38 - crest} V${33 - crest} L${split} 39Z`,
        '#fff2be', ink, 2.6);
      p(`M${split} -30 L${edge} ${-31 - crest} V${41 - crest} L${split} 42Z`,
        linear(0, -31, 0, 38, '#bd5864', '#803350'), ink, 3);
    }
    const center = (split - width) * .5;
    const edge = -37 - 9 * (1 - fold);
    s(`M${split - 7} -24 L${6 - width} ${edge + 9} v58 L${split - 7} 35Z`, brass, 1.8);
    star(center, 1, 17, glint);
    s(`M${center - 15} 21h30`, brass, 2);
  } else {
    box(-width, -height / 2, width * 2, height, 3, '#9d4258', ink, 2.5);
    box(-width + 5, -height / 2 + 4, width * 2 - 10, height - 8, 2, put > .7 ? '#fff0c9' : null, glint, 1.5);
    if (put < .7) star(0, 0, height * .32, glint);
  }
  done();
}

function pose(frame) {
  const { step, progress, seconds, x, y } = frame;
  const walk = step === 'walk', seated = step === 'read' || step === 'close_book' || step === 'put_book';
  const seat = seated ? 1 : step === 'stand' ? 1 - ease(progress, .07, .87) :
    walk ? 0 : step === 'sit_bed' ? ease(progress, .07, .87) : 1;
  const lay = step === 'nap' ? 1 : step === 'tuck_in' ? ease(progress, 0, .87) : 0;
  const cover = step === 'nap' ? 1 : step === 'tuck_in' ? ease(progress, .08, 1) : 0;
  const t = bookProgress(frame);
  const side = walk || (step === 'stand' && progress > .89) || (step === 'sit_bed' && progress < .18);
  const phase = walk ? (x - 760) / (1190 - 760) * tau * 2 : 0;
  const hipX = x + lay * 3, hipY = y - 242 + seat * 62 - Math.abs(Math.sin(phase)) * 7;
  const lean = (step === 'stand' ? Math.sin(Math.PI * progress) * .1 : 0) + lay * 1.32;
  const breath = Math.sin(seconds * (lay ? 1.5 : 2.13)) * (1.5 + lay * .6);
  return { hipX, hipY, side, phase, seat, t, lean, breath, lay, cover };
}

function foot(phase, index) {
  const cycle = (phase / Math.PI + (index > 0 ? 1 : 0)) % 2;
  const stride = (1190 - 760) / 4;
  const lift = ease(phase, 0, 1) * (1 - ease(phase, tau * 2 - 1, tau * 2));
  if (cycle < .5) return [-stride * cycle, 0];
  if (cycle > 1.5) return [stride * (2 - cycle), 0];
  return [stride * (2 * ease(cycle, .5, 1.5) - cycle), lift * 19 * Math.sin((cycle - .5) * Math.PI)];
}

// A shared contact point keeps the fingers on the moving hem in both render passes.
function grip({ cover, hipX, hipY, breath, lean }) {
  const x = mix(1224, 1332, cover), y = mix(569, 519, cover);
  const dx = x - hipX, dy = y - hipY - breath;
  return {
    x, y, angle: lean - .3,
    armX: dx * Math.cos(lean) + dy * Math.sin(lean),
    armY: dy * Math.cos(lean) - dx * Math.sin(lean),
    weight: ease(cover, 0, .07) * (1 - ease(cover, .88, 1)),
  };
}

function actor(b, f, state) {
  const { hipX, hipY, side, phase, seat, t, lean, breath, lay, cover } = state;
  const { at, done } = b;
  const prop = bookPose(t), holding = t < release, reading = f.step === 'read';
  const swing = Math.sin(phase);
  // Only a supporting foot is planted. Each step has its own heel lift and landing.
  if (lay < .76) {
    for (const index of [1, -1]) {
      const [distance, height] = foot(phase, index);
      at(hipX - lay * 73, f.y - lay * 160, lay * .24);
      shoes(b, distance, height, side, seat, index);
      done();
    }
  }
  at(hipX, hipY);
  whaleTail(b, f.seconds, seat, lay);
  at(0, breath, lean);
  backHair(b, f.seconds, side, seat * (1 - lay));
  done();
  if (side) walkingSkirt(b, swing);
  else if (lay > .18) tuckedSkirt(b, lay);
  else skirt(b, seat);
  const hands = [-1, 1].map(index => {
    const follow = 1 - ease(t, release, 1);
    const restingX = side ? 14 + index * swing * 46 : index * (62 - seat * 28);
    const restingY = side ? 39 - Math.abs(swing) * 12 : 34 - seat * 18;
    const x = mix(restingX, prop.x - hipX + index * (prop.width - 5), follow);
    const y = mix(restingY, prop.y - hipY + prop.height * .22 - breath, follow);
    const restX = mix(x, index * 19, cover), restY = mix(y, -133 + index * 9, cover);
    if (cover && index === 1) {
      const contact = grip(state);
      return { x: mix(restX, contact.armX, contact.weight), y: mix(restY, contact.armY, contact.weight), index };
    }
    return { x: restX, y: restY, index };
  });
  at(0, breath, lean);
  if (side) {
    arm(b, side, 1, hands[1].x, hands[1].y);
    hand(b, hands[1].x, hands[1].y, 1, false);
  }
  bodice(b, side);
  for (const h of hands) if (!side || h.index < 0) arm(b, side, h.index, h.x, h.y);
  lock(b, f.seconds, side);
  head(b, f, side, lay > .88, reading);
  done();
  done();
  if (holding) book(b, prop);
  at(hipX, hipY + breath, lean);
  for (const h of hands) if (!side || h.index < 0) hand(b, h.x, h.y, h.index, holding);
  done();
}

function quilt({ c, p, s, star, linear }, cover, contact) {
  const x = mix(1241, 1348, cover), y = mix(530, 498, cover);
  const left = mix(1115, 1073, cover), hem = mix(644, 667, cover);
  const lip = `M${left + 4} 591 Q${left + 6} ${y} ${left + 70} ${y} Q${x - 9} ${y - 13} ${x + 5} ${y + 22} Q${x + 30} ${y + 74} ${x + 18} ${hem}`;
  c.save();
  if (contact?.weight === 1) {
    const occluder = new Path2D();
    occluder.rect(1030, 420, 410, 300);
    occluder.moveTo(contact.x, contact.y);
    occluder.ellipse(contact.x, contact.y, 9.5, 14, contact.angle, 0, tau);
    c.clip(occluder, 'evenodd');
  }
  c.clip(p(lip + ` Q${(left + x) * .5} ${hem - 19} ${left} ${hem + 2} Q${left - 4} 622 ${left + 4} 591Z`,
    linear(0, 501, 0, 670, '#75c8de', '#448ab9', '#565198'), ink, 4));
  for (let i = 0; i < 6; i++) {
    s(`M${1000 + i * 78} 495l153 192 M${1057 + i * 78} 495l-153 192`, '#9bd6ee52', 2.5);
    star(1112 + i * 49, i % 2 ? 605 : 578, 12, '#f5dfab');
  }
  s(lip, '#504d8f', 58);
  s(lip, '#b9daf9', 50);
  s(lip, '#f7f6ed', 36);
  s(`M${left} ${hem - 10} Q${(left + x) * .5} ${hem - 32} ${x + 18} ${hem - 12}`, '#ffe29c', 4);
  c.restore();
}

/** Draw one room-space pass. The foreground also serves as the actor occlusion mask. */
export function drawBedtime(ctx, frame) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const b = brushes(ctx);
  if (frame.layer === 'room') {
    room(b);
    if (bookOnSofa(frame)) book(b, bookPose(1));
  } else {
    const state = pose(frame);
    if (frame.layer === 'actor') actor(b, frame, state);
    else if (frame.layer === 'foreground' && state.cover > 0) quilt(b, state.cover, grip(state));
  }
  ctx.restore();
}
