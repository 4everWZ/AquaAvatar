const q = {
  neck: [819, 965],
  chest: 1095,
  waist: 1210,
  skirtEnd: 1725,
  sole: 2146,
  skirtWidth: 485,
  amplitude: 1,
  tail: {
    joints: [[918, 1340], [1035, 1644], [1179, 1934]],
    flukeSpan: 375,
    amplitude: 1,
  },
};

const mature = {
  neck: [707, 475],
  chest: 650,
  waist: 902,
  skirtEnd: 1616,
  sole: 2412,
  skirtWidth: 432,
  amplitude: 1.12,
  tail: {
    joints: [[715, 1300], [824, 1720], [1034, 2091]],
    flukeSpan: 405,
    amplitude: 0.84,
  },
};

export const qBodyRig = Object.freeze(q);
export const matureBodyRig = Object.freeze(mature);
