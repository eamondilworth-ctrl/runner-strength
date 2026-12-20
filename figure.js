// Animated body-shape demos. Each exercise has a start and finish pose; the
// figure moves smoothly between them with simple two-joint inverse kinematics.
// Coordinates: viewBox 0 0 200 150, y grows downward, figure faces right.

const L = { thigh: 30, shin: 29, upper: 20, fore: 19, torso: 38, neck: 5, head: 7, foot: 10 };
const GROUND = 134;

// Pose fields:
//   hip [x,y]; sh: shoulder direction target [x,y] (torso keeps fixed length)
//   legs: [near, far] each { a: ankle [x,y], f: foot angle (deg, 0 = flat forward, + = toes down), k: knee bend sign }
//   arms: [near, far] each { h: hand [x,y] or r: hand relative to shoulder [dx,dy], e: elbow bend sign }
//   head: optional extra head tilt in degrees
const STAND = 73;
const hang = (e = 1) => ({ r: [3, 37], e });

export const POSES = {
  'split-squat': {
    props: [],
    tempo: 'squat',
    start: { hip: [98, 76], sh: [98, 0], legs: [{ a: [120, 131], f: 8, k: -1 }, { a: [74, 125], f: 58, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [96, 100], sh: [96, 0], legs: [{ a: [120, 131], f: 8, k: -1 }, { a: [74, 125], f: 58, k: -1 }], arms: [hang(), hang()] },
  },
  'glute-bridge': {
    props: [],
    tempo: 'lift',
    start: { hip: [96, 127], sh: [40, 127], legs: [{ a: [122, 130], f: 8, k: -1 }, { a: [140, 78], f: -60, k: 1 }], arms: [{ h: [96, 131], e: -1 }, { h: [96, 131], e: -1 }] },
    finish: { hip: [98, 108], sh: [40, 132], legs: [{ a: [122, 130], f: 8, k: -1 }, { a: [150, 70], f: -40, k: 1 }], arms: [{ h: [94, 131], e: -1 }, { h: [94, 131], e: -1 }] },
  },
  'straight-calf': {
    props: ['wall'],
    tempo: 'lift',
    start: { hip: [100, STAND], sh: [100, 0], legs: [{ a: [102, 131], f: 8, k: -1 }, { a: [84, 108], f: 50, k: -1 }], arms: [{ h: [136, 66], e: 1 }, { h: [136, 70], e: 1 }] },
    finish: { hip: [100, STAND - 9], sh: [100, 0], legs: [{ a: [102, 122], f: 58, k: -1 }, { a: [84, 99], f: 50, k: -1 }], arms: [{ h: [136, 58], e: 1 }, { h: [136, 62], e: 1 }] },
  },
  'side-leg-raise': {
    props: [],
    tempo: 'lift',
    start: { hip: [100, 122], sh: [60, 124], legs: [{ a: [160, 124], f: -80, k: -1 }, { a: [160, 128], f: -80, k: -1 }], arms: [{ h: [100, 119], e: -1 }, { h: [46, 116], e: 1 }] },
    finish: { hip: [100, 122], sh: [60, 124], legs: [{ a: [155, 96], f: -80, k: -1 }, { a: [160, 128], f: -80, k: -1 }], arms: [{ h: [100, 119], e: -1 }, { h: [46, 116], e: 1 }] },
  },
  pushup: {
    props: ['counter'],
    tempo: 'squat',
    start: { hip: [100, 83], sh: [126, 54], legs: [{ a: [60, 127], f: 50, k: -1 }, { a: [58, 127], f: 50, k: -1 }], arms: [{ h: [143, 84], e: 1 }, { h: [141, 84], e: 1 }] },
    finish: { hip: [106, 93], sh: [136, 70], legs: [{ a: [60, 127], f: 50, k: -1 }, { a: [58, 127], f: 50, k: -1 }], arms: [{ h: [143, 84], e: 1 }, { h: [141, 84], e: 1 }] },
  },
  'dead-bug': {
    props: [],
    tempo: 'reach',
    start: { hip: [112, 127], sh: [40, 127], legs: [{ a: [141, 97], f: -10, k: -1 }, { a: [141, 99], f: -10, k: -1 }], arms: [{ h: [76, 89], e: 1 }, { h: [74, 89], e: 1 }] },
    finish: { hip: [112, 127], sh: [40, 127], legs: [{ a: [170, 122], f: -40, k: -1 }, { a: [141, 99], f: -10, k: -1 }], arms: [{ h: [76, 89], e: 1 }, { h: [36, 124], e: 1 }] },
  },
  'front-plank': {
    props: [],
    tempo: 'hold',
    start: { hip: [93, 114], sh: [140, 102], legs: [{ a: [34, 128], f: 60, k: 1 }, { a: [32, 128], f: 60, k: 1 }], arms: [{ h: [151, 131], e: 1 }, { h: [149, 131], e: 1 }] },
    finish: { hip: [93, 115], sh: [140, 103], legs: [{ a: [34, 128], f: 60, k: 1 }, { a: [32, 128], f: 60, k: 1 }], arms: [{ h: [151, 131], e: 1 }, { h: [149, 131], e: 1 }] },
  },
  'reverse-lunge': {
    props: [],
    tempo: 'squat',
    start: { hip: [106, STAND], sh: [106, 0], legs: [{ a: [110, 131], f: 8, k: -1 }, { a: [104, 131], f: 8, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [100, 100], sh: [100, 0], legs: [{ a: [122, 131], f: 8, k: -1 }, { a: [74, 125], f: 58, k: -1 }], arms: [hang(), hang()] },
  },
  'hip-hinge': {
    props: [],
    tempo: 'squat',
    start: { hip: [100, STAND], sh: [100, 0], legs: [{ a: [102, 131], f: 8, k: -1 }, { a: [92, 124], f: 40, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [96, 75], sh: [200, 62], legs: [{ a: [102, 131], f: 8, k: -1 }, { a: [38, 68], f: 90, k: -1 }], arms: [{ r: [0, 38], e: 1 }, { r: [-1, 38], e: 1 }] },
  },
  'bent-calf': {
    props: ['wall'],
    tempo: 'lift',
    start: { hip: [98, 82], sh: [101, 0], legs: [{ a: [106, 131], f: 8, k: -1 }, { a: [102, 131], f: 8, k: -1 }], arms: [{ h: [136, 70], e: 1 }, { h: [136, 74], e: 1 }] },
    finish: { hip: [98, 73], sh: [101, 0], legs: [{ a: [106, 122], f: 58, k: -1 }, { a: [102, 122], f: 58, k: -1 }], arms: [{ h: [136, 62], e: 1 }, { h: [136, 66], e: 1 }] },
  },
  'step-down': {
    props: ['box'],
    tempo: 'squat',
    start: { hip: [100, 50], sh: [100, 0], legs: [{ a: [100, 107], f: 8, k: -1 }, { a: [112, 102], f: 20, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [94, 64], sh: [108, 0], legs: [{ a: [100, 107], f: 8, k: -1 }, { a: [128, 129], f: -20, k: -1 }], arms: [{ r: [12, 34], e: 1 }, { r: [10, 34], e: 1 }] },
  },
  'side-plank': {
    props: [],
    tempo: 'hold',
    start: { hip: [92, 118], sh: [52, 110], legs: [{ a: [150, 127], f: -80, k: -1 }, { a: [152, 130], f: -80, k: -1 }], arms: [{ h: [92, 112], e: -1 }, { h: [70, 131], e: 1 }] },
    finish: { hip: [92, 119], sh: [52, 111], legs: [{ a: [150, 127], f: -80, k: -1 }, { a: [152, 130], f: -80, k: -1 }], arms: [{ h: [92, 113], e: -1 }, { h: [70, 131], e: 1 }] },
  },
  'bird-dog': {
    props: [],
    tempo: 'reach',
    start: { hip: [88, 97], sh: [200, 94], legs: [{ a: [60, 129], f: 90, k: -1 }, { a: [58, 129], f: 90, k: -1 }], arms: [{ h: [128, 132], e: 1 }, { h: [126, 132], e: -1 }] },
    finish: { hip: [88, 97], sh: [200, 94], legs: [{ a: [60, 129], f: 90, k: -1 }, { a: [30, 90], f: 90, k: -1 }], arms: [{ h: [166, 86], e: 1 }, { h: [126, 132], e: -1 }] },
  },
};

// ---------------------------------------------------------------------------
// Library exercises (beyond Sessions A and B). Front-view moves keep the
// torso upright and spread the legs left and right of the hip.
// ---------------------------------------------------------------------------
const chestHands = () => [{ r: [12, 15], e: 1 }, { r: [10, 15], e: 1 }];
const bench = (x, w = 40, top = 104) => ({ r: [x, top, w, GROUND - top] });
Object.assign(POSES, {
  squat: {
    tempo: 'squat',
    start: { hip: [100, STAND], sh: [100, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [84, 104], sh: [130, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: [{ r: [36, 4], e: 1 }, { r: [35, 6], e: 1 }] },
  },
  'goblet-squat': {
    tempo: 'squat', load: 'kb',
    start: { hip: [100, STAND], sh: [100, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: chestHands() },
    finish: { hip: [86, 106], sh: [120, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: chestHands() },
  },
  'bulgarian-split-squat': {
    tempo: 'squat', props: [bench(34, 34, 106)],
    start: { hip: [92, 74], sh: [96, 0], legs: [{ a: [118, 131], f: 8, k: -1 }, { a: [62, 101], f: 165, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [90, 99], sh: [100, 0], legs: [{ a: [118, 131], f: 8, k: -1 }, { a: [62, 101], f: 165, k: -1 }], arms: [hang(), hang()] },
  },
  'step-up': {
    tempo: 'squat', props: ['box'],
    start: { hip: [86, 82], sh: [104, 0], legs: [{ a: [106, 107], f: 8, k: -1 }, { kn: [84, 112], a: [57, 124], f: 60 }], arms: [{ r: [-8, 34], e: 1 }, { r: [10, 32], e: 1 }] },
    finish: { hip: [102, 49], sh: [102, 0], legs: [{ a: [106, 107], f: 8, k: -1 }, { kn: [140, 44], a: [128, 106], f: 30 }], arms: [{ r: [12, 30], e: 1 }, { r: [-10, 34], e: 1 }] },
  },
  'forward-lunge': {
    tempo: 'squat',
    start: { hip: [82, STAND], sh: [82, 0], legs: [{ a: [86, 131], f: 8, k: -1 }, { a: [80, 131], f: 8, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [100, 100], sh: [102, 0], legs: [{ a: [128, 131], f: 8, k: -1 }, { a: [76, 125], f: 58, k: -1 }], arms: [hang(), hang()] },
  },
  'lateral-lunge': {
    tempo: 'squat', front: true,
    start: { hip: [100, 75], sh: [100, 0], legs: [{ a: [124, 131], f: 0, k: 1 }, { a: [76, 131], f: 180, k: -1 }], arms: [{ r: [4, 18], e: -1 }, { r: [-4, 18], e: 1 }] },
    finish: { hip: [86, 100], sh: [92, 0], legs: [{ a: [132, 131], f: 0, k: 1 }, { a: [74, 131], f: 180, k: 1 }], arms: [{ r: [4, 18], e: -1 }, { r: [-4, 18], e: 1 }] },
  },
  'band-walk': {
    tempo: 'walk', front: true, band: 'knees',
    start: { hip: [92, 77], sh: [94, 0], legs: [{ a: [102, 131], f: 0, k: -1 }, { a: [80, 131], f: 180, k: 1 }], arms: [{ r: [6, 18], e: -1 }, { r: [-6, 18], e: 1 }] },
    finish: { hip: [100, 77], sh: [102, 0], legs: [{ a: [122, 131], f: 0, k: -1 }, { a: [80, 131], f: 180, k: 1 }], arms: [{ r: [6, 18], e: -1 }, { r: [-6, 18], e: 1 }] },
  },
  'wall-sit': {
    tempo: 'hold', props: [{ r: [50, 20, 8, 114] }],
    start: { hip: [68, 102], sh: [68, 0], legs: [{ a: [100, 131], f: 8, k: -1 }, { a: [97, 131], f: 8, k: -1 }], arms: [{ r: [8, 24], e: 1 }, { r: [6, 24], e: 1 }] },
    finish: { hip: [68, 103], sh: [68, 0], legs: [{ a: [100, 131], f: 8, k: -1 }, { a: [97, 131], f: 8, k: -1 }], arms: [{ r: [8, 24], e: 1 }, { r: [6, 24], e: 1 }] },
  },
  'single-leg-squat': {
    tempo: 'squat', props: [{ r: [58, 104, 34, 30] }],
    start: { hip: [100, STAND], sh: [100, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { kn: [124, 96], a: [128, 120], f: -10 }], arms: [{ r: [30, 22], e: 1 }, { r: [30, 24], e: 1 }] },
    finish: { hip: [82, 99], sh: [128, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { kn: [130, 92], a: [160, 98], f: -60 }], arms: [{ r: [37, 0], e: 1 }, { r: [37, 2], e: 1 }] },
  },
  rdl: {
    tempo: 'squat', load: 'db',
    start: { hip: [100, STAND], sh: [101, 0], legs: [{ a: [102, 131], f: 8, k: -1 }, { a: [99, 131], f: 8, k: -1 }], arms: [{ r: [4, 37], e: 1 }, { r: [3, 37], e: 1 }] },
    finish: { hip: [88, 77], sh: [200, 62], legs: [{ a: [102, 131], f: 8, k: -1 }, { a: [99, 131], f: 8, k: -1 }], arms: [{ r: [1, 38], e: 1 }, { r: [0, 38], e: 1 }] },
  },
  'kb-swing': {
    tempo: 'swing', load: 'kb',
    start: { hip: [86, 84], sh: [200, 34], legs: [{ a: [104, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: [{ r: [-12, 36], e: 1 }, { r: [-13, 36], e: 1 }] },
    finish: { hip: [100, STAND], sh: [98, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: [{ r: [38, 4], e: 1 }, { r: [37, 6], e: 1 }] },
  },
  'hip-thrust': {
    tempo: 'lift', props: [bench(14, 42, 102)],
    start: { hip: [78, 126], sh: [52, 100], legs: [{ a: [116, 130], f: 8, k: -1 }, { a: [114, 130], f: 8, k: -1 }], arms: [{ h: [48, 104], e: 1 }, { h: [46, 104], e: 1 }] },
    finish: { hip: [90, 99], sh: [40, 99], legs: [{ a: [116, 130], f: 8, k: -1 }, { a: [114, 130], f: 8, k: -1 }], arms: [{ h: [48, 104], e: 1 }, { h: [46, 104], e: 1 }] },
  },
  bridge: {
    tempo: 'lift',
    start: { hip: [96, 127], sh: [40, 127], legs: [{ a: [122, 130], f: 8, k: -1 }, { a: [120, 130], f: 8, k: -1 }], arms: [{ h: [96, 131], e: -1 }, { h: [94, 131], e: -1 }] },
    finish: { hip: [98, 106], sh: [40, 131], legs: [{ a: [122, 130], f: 8, k: -1 }, { a: [120, 130], f: 8, k: -1 }], arms: [{ h: [94, 131], e: -1 }, { h: [92, 131], e: -1 }] },
  },
  'hamstring-bridge': {
    tempo: 'lift', props: [{ r: [128, 112, 40, 22] }],
    start: { hip: [86, 127], sh: [30, 127], legs: [{ a: [138, 108], f: -70, k: -1 }, { a: [136, 108], f: -70, k: -1 }], arms: [{ h: [80, 131], e: -1 }, { h: [78, 131], e: -1 }] },
    finish: { hip: [92, 105], sh: [30, 128], legs: [{ a: [138, 108], f: -70, k: -1 }, { a: [136, 108], f: -70, k: -1 }], arms: [{ h: [76, 131], e: -1 }, { h: [74, 131], e: -1 }] },
  },
  'nordic-curl': {
    tempo: 'squat', props: [{ r: [63, 116, 15, 8] }],
    start: { hip: [100, 99], sh: [100, 0], legs: [{ kn: [100, 129], a: [70, 129], f: 175 }, { kn: [98, 129], a: [68, 129], f: 175 }], arms: [{ r: [6, 26], e: 1 }, { r: [4, 26], e: 1 }] },
    finish: { hip: [123, 110], sh: [200, 47], legs: [{ kn: [100, 129], a: [70, 129], f: 175 }, { kn: [98, 129], a: [68, 129], f: 175 }], arms: [{ r: [16, 22], e: 1 }, { r: [14, 22], e: 1 }] },
  },
  'copenhagen-plank': {
    tempo: 'hold', props: [{ r: [138, 106, 40, 28] }],
    start: { hip: [96, 112], sh: [54, 108], legs: [{ a: [154, 103], f: -80, k: -1 }, { kn: [118, 128], a: [100, 130], f: -80 }], arms: [{ h: [96, 106], e: -1 }, { h: [70, 131], e: 1 }] },
    finish: { hip: [96, 109], sh: [54, 107], legs: [{ a: [154, 102], f: -80, k: -1 }, { kn: [118, 125], a: [100, 128], f: -80 }], arms: [{ h: [96, 103], e: -1 }, { h: [70, 131], e: 1 }] },
  },
  clamshell: {
    tempo: 'lift',
    start: { hip: [100, 122], sh: [60, 124], legs: [{ kn: [126, 124], a: [102, 127], f: 20 }, { kn: [126, 132], a: [102, 130], f: 20 }], arms: [{ h: [104, 117], e: -1 }, { h: [46, 116], e: 1 }] },
    finish: { hip: [100, 122], sh: [60, 124], legs: [{ kn: [118, 98], a: [102, 127], f: 20 }, { kn: [126, 132], a: [102, 130], f: 20 }], arms: [{ h: [104, 117], e: -1 }, { h: [46, 116], e: 1 }] },
  },
  'tibialis-raise': {
    tempo: 'lift', props: [{ r: [42, 20, 8, 114] }],
    start: { hip: [74, 78], sh: [48, 22], legs: [{ a: [98, 131], f: 8, k: -1 }, { a: [96, 131], f: 8, k: -1 }], arms: [hang(), hang()] },
    finish: { hip: [74, 78], sh: [48, 22], legs: [{ a: [98, 131], f: -32, k: -1 }, { a: [96, 131], f: -32, k: -1 }], arms: [hang(), hang()] },
  },
  'pogo-hops': {
    tempo: 'hop',
    start: { hip: [100, 75], sh: [101, 0], legs: [{ a: [103, 131], f: 10, k: -1 }, { a: [99, 131], f: 10, k: -1 }], arms: [{ r: [10, 26], e: 1 }, { r: [8, 26], e: 1 }] },
    finish: { hip: [100, 62], sh: [101, 0], legs: [{ a: [102, 120], f: 62, k: -1 }, { a: [98, 120], f: 62, k: -1 }], arms: [{ r: [10, 24], e: 1 }, { r: [8, 24], e: 1 }] },
  },
  'single-leg-hop': {
    tempo: 'hop',
    start: { hip: [100, 75], sh: [101, 0], legs: [{ a: [103, 131], f: 10, k: -1 }, { kn: [110, 100], a: [86, 108], f: 60 }], arms: [{ r: [12, 24], e: 1 }, { r: [-8, 28], e: 1 }] },
    finish: { hip: [100, 62], sh: [101, 0], legs: [{ a: [102, 120], f: 62, k: -1 }, { kn: [110, 88], a: [86, 96], f: 60 }], arms: [{ r: [12, 22], e: 1 }, { r: [-8, 26], e: 1 }] },
  },
  'jump-squat': {
    tempo: 'jump',
    start: { hip: [86, 102], sh: [132, 0], legs: [{ a: [104, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: [{ r: [-10, 36], e: -1 }, { r: [-12, 35], e: -1 }] },
    finish: { hip: [100, 52], sh: [100, 0], legs: [{ a: [102, 110], f: 60, k: -1 }, { a: [98, 110], f: 60, k: -1 }], arms: [{ r: [16, -33], e: -1 }, { r: [14, -34], e: -1 }] },
  },
  'split-jump': {
    tempo: 'jump',
    start: { hip: [98, 100], sh: [100, 0], legs: [{ a: [122, 131], f: 8, k: -1 }, { a: [74, 125], f: 58, k: -1 }], arms: [{ r: [-10, 30], e: 1 }, { r: [14, 28], e: 1 }] },
    mid: { hip: [98, 62], sh: [99, 0], legs: [{ a: [104, 116], f: 30, k: -1 }, { a: [90, 114], f: 50, k: -1 }], arms: [{ r: [4, 32], e: 1 }, { r: [4, 32], e: 1 }] },
    finish: { hip: [98, 100], sh: [100, 0], legs: [{ a: [74, 125], f: 58, k: -1 }, { a: [122, 131], f: 8, k: -1 }], arms: [{ r: [14, 28], e: 1 }, { r: [-10, 30], e: 1 }] },
  },
  'box-jump': {
    tempo: 'jump', props: [{ r: [116, 104, 44, 30] }],
    start: { hip: [62, 100], sh: [110, 0], legs: [{ a: [80, 131], f: 8, k: -1 }, { a: [76, 131], f: 8, k: -1 }], arms: [{ r: [-12, 35], e: -1 }, { r: [-14, 34], e: -1 }] },
    mid: { hip: [98, 50], sh: [104, 0], legs: [{ a: [116, 84], f: 30, k: -1 }, { a: [112, 84], f: 30, k: -1 }], arms: [{ r: [26, -16], e: -1 }, { r: [24, -16], e: -1 }] },
    finish: { hip: [122, 76], sh: [150, 0], legs: [{ a: [140, 101], f: 8, k: -1 }, { a: [136, 101], f: 8, k: -1 }], arms: [{ r: [34, 8], e: 1 }, { r: [33, 10], e: 1 }] },
  },
  'skater-hop': {
    tempo: 'jump', front: true,
    start: { hip: [76, 88], sh: [86, 0], legs: [{ a: [64, 131], f: 180, k: 1 }, { kn: [90, 110], a: [104, 126], f: 0 }], arms: [{ r: [16, 26], e: -1 }, { r: [-14, 26], e: 1 }] },
    mid: { hip: [100, 62], sh: [100, 0], legs: [{ a: [94, 118], f: 180, k: 1 }, { kn: [106, 90], a: [104, 118], f: 0 }], arms: [{ r: [8, 30], e: -1 }, { r: [-8, 30], e: 1 }] },
    finish: { hip: [124, 88], sh: [114, 0], legs: [{ a: [96, 126], f: 180, k: -1 }, { kn: [110, 110], a: [136, 131], f: 0 }], arms: [{ r: [14, 26], e: -1 }, { r: [-16, 26], e: 1 }] },
  },
  'a-march': {
    tempo: 'march',
    start: { hip: [100, STAND], sh: [102, 0], legs: [{ kn: [130, 70], a: [128, 100], f: -10 }, { kn: [101, 103], a: [100, 131], f: 8 }], arms: [{ r: [-12, 26], e: 1 }, { r: [14, 18], e: 1 }] },
    finish: { hip: [100, STAND], sh: [102, 0], legs: [{ kn: [104, 103], a: [102, 131], f: 8 }, { kn: [130, 70], a: [128, 100], f: -10 }], arms: [{ r: [14, 18], e: 1 }, { r: [-12, 26], e: 1 }] },
  },
  'mountain-climber': {
    tempo: 'walk',
    start: { hip: [98, 100], sh: [142, 84], legs: [{ a: [118, 122], f: 50, k: -1 }, { a: [56, 128], f: 50, k: 1 }], arms: [{ h: [150, 131], e: 1 }, { h: [148, 131], e: 1 }] },
    finish: { hip: [98, 100], sh: [142, 84], legs: [{ a: [56, 128], f: 50, k: 1 }, { a: [118, 122], f: 50, k: -1 }], arms: [{ h: [150, 131], e: 1 }, { h: [148, 131], e: 1 }] },
  },
  'hollow-hold': {
    tempo: 'hold',
    start: { hip: [104, 128], sh: [40, 118], legs: [{ a: [160, 112], f: -70, k: 1 }, { a: [160, 114], f: -70, k: 1 }], arms: [{ r: [-36, -10], e: -1 }, { r: [-36, -8], e: -1 }] },
    finish: { hip: [104, 128], sh: [40, 116], legs: [{ a: [160, 109], f: -70, k: 1 }, { a: [160, 111], f: -70, k: 1 }], arms: [{ r: [-36, -12], e: -1 }, { r: [-36, -10], e: -1 }] },
  },
  superman: {
    tempo: 'lift',
    start: { hip: [92, 128], sh: [200, 128], legs: [{ a: [36, 129], f: 170, k: 1 }, { a: [36, 131], f: 170, k: 1 }], arms: [{ r: [36, 6], e: 1 }, { r: [36, 7], e: 1 }] },
    finish: { hip: [92, 127], sh: [200, 112], legs: [{ a: [38, 116], f: 170, k: 1 }, { a: [38, 118], f: 170, k: 1 }], arms: [{ r: [36, -6], e: 1 }, { r: [36, -5], e: 1 }], head: -6 },
  },
  'farmer-carry': {
    tempo: 'walk', load: 'db',
    start: { hip: [100, 74], sh: [100, 0], legs: [{ a: [118, 131], f: -10, k: -1 }, { a: [84, 128], f: 40, k: -1 }], arms: [{ r: [2, 38], e: 1 }, { r: [1, 38], e: 1 }] },
    finish: { hip: [100, 74], sh: [100, 0], legs: [{ a: [84, 128], f: 40, k: -1 }, { a: [118, 131], f: -10, k: -1 }], arms: [{ r: [2, 38], e: 1 }, { r: [1, 38], e: 1 }] },
  },
  'pallof-press': {
    tempo: 'reach', props: [{ r: [30, 30, 8, 104] }], band: [38, 64],
    start: { hip: [104, STAND], sh: [104, 0], legs: [{ a: [112, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: [{ r: [10, 14], e: 1 }, { r: [8, 14], e: 1 }] },
    finish: { hip: [104, STAND], sh: [104, 0], legs: [{ a: [112, 131], f: 8, k: -1 }, { a: [100, 131], f: 8, k: -1 }], arms: [{ r: [38, 8], e: 1 }, { r: [37, 9], e: 1 }] },
  },
});
POSES['pushup-a'] = POSES.pushup;
POSES['pushup-b'] = POSES.pushup;

// Time spent in each phase (seconds): hold start, move to finish, hold finish, return.
const TEMPOS = {
  squat: [0.5, 1.6, 0.4, 1.2],
  lift: [0.5, 1.1, 0.7, 1.4],
  reach: [0.5, 1.4, 0.6, 1.4],
  hold: [1.6, 1.6, 1.6, 1.6],
  hop: [0.03, 0.17, 0.03, 0.17],
  jump: [0.6, 0.55, 0.5, 0.9],
  swing: [0.15, 0.6, 0.2, 0.6],
  walk: [0.05, 0.5, 0.05, 0.5],
  march: [0.2, 0.55, 0.2, 0.55],
};

const ease = (t) => 0.5 - Math.cos(Math.PI * t) / 2;

function phaseAt(tempoName, seconds) {
  const tempo = TEMPOS[tempoName] || TEMPOS.squat;
  const total = tempo.reduce((a, b) => a + b, 0);
  let t = seconds % total;
  if (t < tempo[0]) return 0;
  t -= tempo[0];
  if (t < tempo[1]) return ease(t / tempo[1]);
  t -= tempo[1];
  if (t < tempo[2]) return 1;
  t -= tempo[2];
  return 1 - ease(t / tempo[3]);
}

function lerp(a, b, t) {
  if (Array.isArray(a)) return a.map((v, i) => lerp(v, b[i], t));
  if (a && typeof a === 'object') {
    const out = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b || {})])) out[key] = a[key] === undefined ? b[key] : lerp(a[key], b?.[key] ?? a[key], t);
    return out;
  }
  if (typeof a === 'number') return a + (b - a) * t;
  return a;
}

function ik(root, target, l1, l2, bend) {
  const dx = target[0] - root[0];
  const dy = target[1] - root[1];
  let d = Math.hypot(dx, dy) || 0.0001;
  const maxD = l1 + l2 - 0.01;
  const minD = Math.abs(l1 - l2) + 0.01;
  const clamped = Math.min(maxD, Math.max(minD, d));
  const base = Math.atan2(dy, dx);
  const a = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + clamped * clamped - l2 * l2) / (2 * l1 * clamped))));
  const ang = base + bend * a;
  const joint = [root[0] + l1 * Math.cos(ang), root[1] + l1 * Math.sin(ang)];
  const endAng = Math.atan2(target[1] - joint[1], target[0] - joint[0]);
  const end = [joint[0] + l2 * Math.cos(endAng), joint[1] + l2 * Math.sin(endAng)];
  return { joint, end };
}

// Fixed-length segments pointing at given targets (no IK): for poses where
// the joint's direction matters more than where the end lands.
function chain(root, jointTarget, endTarget, l1, l2) {
  const toward = (from, to, len) => { const a = Math.atan2(to[1] - from[1], to[0] - from[0]); return [from[0] + len * Math.cos(a), from[1] + len * Math.sin(a)]; };
  const joint = toward(root, jointTarget, l1);
  return { joint, end: toward(joint, endTarget, l2) };
}

export function solve(pose) {
  const hip = pose.hip;
  const tAng = Math.atan2(pose.sh[1] - hip[1], pose.sh[0] - hip[0]);
  const shoulder = [hip[0] + L.torso * Math.cos(tAng), hip[1] + L.torso * Math.sin(tAng)];
  const headAng = tAng + ((pose.head || 0) * Math.PI) / 180;
  const head = [shoulder[0] + (L.neck + L.head) * Math.cos(headAng), shoulder[1] + (L.neck + L.head) * Math.sin(headAng)];
  const legs = pose.legs.map((leg) => {
    const { joint: knee, end: ankle } = leg.kn ? chain(hip, leg.kn, leg.a, L.thigh, L.shin) : ik(hip, leg.a, L.thigh, L.shin, leg.k);
    const fa = ((leg.f || 0) * Math.PI) / 180;
    const toe = [ankle[0] + L.foot * Math.cos(fa), ankle[1] + L.foot * Math.sin(fa)];
    return { knee, ankle, toe };
  });
  const arms = pose.arms.map((arm) => {
    const target = arm.h || [shoulder[0] + arm.r[0], shoulder[1] + arm.r[1]];
    const { joint: elbow, end: hand } = arm.el ? chain(shoulder, [shoulder[0] + arm.el[0], shoulder[1] + arm.el[1]], target, L.upper, L.fore) : ik(shoulder, target, L.upper, L.fore, arm.e);
    return { elbow, hand };
  });
  return { hip, shoulder, head, legs, arms };
}

// ---------------------------------------------------------------------------
// Coach view: what works and what to think about on each move.
// work: body parts that light up (thigh0/shin0/arm0 = near side, 1 = far side,
// glute, torso). cue: [moving to finish, moving back]; holds use [hold, reminder].
// ---------------------------------------------------------------------------
const COACH = {
  'split-squat': [['thigh0', 'glute', 'thigh1'], 'Lower slowly', 'Drive up'],
  'glute-bridge': [['glute', 'thigh0'], 'Lift hips', 'Lower slowly'],
  'straight-calf': [['shin0'], 'Rise up', 'Lower slowly'],
  'side-leg-raise': [['glute', 'thigh0'], 'Lift leg', 'Lower slowly'],
  pushup: [['arm0', 'arm1', 'torso'], 'Lower chest', 'Push up'],
  'dead-bug': [['torso'], 'Reach long', 'Back in'],
  'front-plank': [['torso', 'glute'], 'Hold', 'Brace'],
  'reverse-lunge': [['thigh0', 'glute'], 'Step back', 'Drive up'],
  'hip-hinge': [['glute', 'thigh0'], 'Hinge', 'Stand tall'],
  'bent-calf': [['shin0', 'shin1'], 'Rise up', 'Lower slowly'],
  'step-down': [['thigh0', 'glute'], 'Lower slowly', 'Push up'],
  'side-plank': [['torso', 'glute'], 'Hold', 'Hips high'],
  'bird-dog': [['torso', 'glute'], 'Reach long', 'Back in'],
  squat: [['thigh0', 'thigh1', 'glute'], 'Sit down', 'Stand tall'],
  'goblet-squat': [['thigh0', 'thigh1', 'glute'], 'Sit down', 'Stand tall'],
  'bulgarian-split-squat': [['thigh0', 'glute'], 'Lower slowly', 'Drive up'],
  'step-up': [['thigh0', 'glute'], 'Step up', 'Lower slowly'],
  'forward-lunge': [['thigh0', 'glute'], 'Step forward', 'Push back'],
  'lateral-lunge': [['thigh0', 'thigh1', 'glute'], 'Sit to side', 'Push back'],
  'band-walk': [['glute'], 'Step out', 'Follow'],
  'wall-sit': [['thigh0', 'thigh1'], 'Hold', 'Thighs level'],
  'single-leg-squat': [['thigh0', 'glute'], 'Sit back', 'Stand up'],
  rdl: [['glute', 'thigh0', 'thigh1'], 'Hinge', 'Stand tall'],
  'kb-swing': [['glute', 'thigh0', 'thigh1'], 'Snap hips', 'Hinge back'],
  'hip-thrust': [['glute'], 'Drive hips up', 'Lower'],
  bridge: [['glute'], 'Lift hips', 'Lower'],
  'hamstring-bridge': [['thigh0', 'thigh1', 'glute'], 'Lift hips', 'Lower'],
  'nordic-curl': [['thigh0', 'thigh1'], 'Lower slowly', 'Push back up'],
  'copenhagen-plank': [['thigh0', 'torso'], 'Hold', 'Hips high'],
  clamshell: [['glute'], 'Open knee', 'Close slowly'],
  'tibialis-raise': [['shin0', 'shin1'], 'Toes up', 'Lower'],
  'pogo-hops': [['shin0', 'shin1'], 'Bounce', 'Bounce'],
  'single-leg-hop': [['shin0'], 'Bounce', 'Bounce'],
  'jump-squat': [['thigh0', 'thigh1', 'glute'], 'Jump', 'Land soft'],
  'split-jump': [['thigh0', 'thigh1', 'glute'], 'Jump', 'Land soft'],
  'box-jump': [['thigh0', 'thigh1', 'glute'], 'Jump', 'Land soft'],
  'skater-hop': [['glute', 'thigh0'], 'Bound', 'Stick it'],
  'a-march': [['glute', 'thigh1'], 'Drive knee', 'Switch'],
  'mountain-climber': [['torso', 'thigh0', 'thigh1'], 'Drive knees', 'Drive knees'],
  'hollow-hold': [['torso'], 'Hold', 'Low back down'],
  superman: [['glute', 'torso'], 'Lift', 'Lower'],
  'farmer-carry': [['torso'], 'Walk tall', 'Walk tall'],
  'pallof-press': [['torso'], 'Press out', 'Back in'],
};
COACH['pushup-a'] = COACH.pushup;
COACH['pushup-b'] = COACH.pushup;
export const coachFor = (id) => COACH[id] || null;

// Moves with a clear start -> finish get a ghost of the finish and a path
// arrow. Holds and alternating moves (walks, marches) would only confuse.
const SHOWS_PATH = new Set(['squat', 'lift', 'reach', 'swing']);

const f1 = (n) => n.toFixed(1);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]) || 1e-4;
const toward = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// A tapered limb: round ends of width w1 at a and w2 at b.
function cap(a, b, w1, w2) {
  if (a === b) b = [a[0] + 0.01, a[1]]; // a dot (head, hand, glute glow)
  const d = sub(b, a), l = len(d), n = [-d[1] / l, d[0] / l];
  const r1 = w1 / 2, r2 = w2 / 2;
  const p = (c, r, side) => `${f1(c[0] + n[0] * r * side)},${f1(c[1] + n[1] * r * side)}`;
  return `M${p(a, r1, 1)}L${p(b, r2, 1)}A${f1(r2)} ${f1(r2)} 0 0 0 ${p(b, r2, -1)}L${p(a, r1, -1)}A${f1(r1)} ${f1(r1)} 0 0 0 ${p(a, r1, 1)}Z`;
}
// Torso: narrower at the hips, fuller at the chest, round shoulders.
function torsoPath(hip, sh) {
  const d = sub(sh, hip), l = len(d), u = [d[0] / l, d[1] / l], n = [-u[1], u[0]];
  const at = (t, off) => `${f1(hip[0] + d[0] * t + n[0] * off)},${f1(hip[1] + d[1] * t + n[1] * off)}`;
  return `M${at(0, 7.5)}C${at(0.45, 8.5)} ${at(0.8, 11.5)} ${at(1, 9)}Q${at(1.18, 0)} ${at(1, -9)}C${at(0.75, -10.5)} ${at(0.4, -9)} ${at(0, -7.5)}A7.5 7.5 0 0 1 ${at(0, 7.5)}Z`;
}

// Every shape of the body, back to front. Each entry: [part, class, path from the solved pose].
function bodyParts(s) {
  const legs = s.legs.map((leg) => {
    const dir = sub(leg.toe, leg.ankle), dl = len(dir);
    const heel = [leg.ankle[0] - (dir[0] / dl) * 3, leg.ankle[1] - (dir[1] / dl) * 3 + 1];
    return [cap(s.hip, leg.knee, 14, 10.5), cap(leg.knee, leg.ankle, 10.5, 6), cap(heel, leg.toe, 7, 5)];
  });
  const arms = s.arms.map((arm) => [cap(s.shoulder, arm.elbow, 8.5, 7), cap(arm.elbow, arm.hand, 7, 5.5) + cap(arm.hand, arm.hand, 7.2, 7.2)]);
  const neck = toward(s.shoulder, s.head, 0.42);
  return [
    ['arm1u', 'fb-f', arms[1][0]], ['arm1f', 'fb-f', arms[1][1]],
    ['leg1t', 'fb-f', legs[1][0]], ['leg1s', 'fb-f', legs[1][1]], ['leg1f', 'fb-f', legs[1][2]],
    ['neck', 'fb-n', cap(s.shoulder, neck, 6, 5.5)], ['torso', 'fb-n', torsoPath(s.hip, s.shoulder)],
    ['leg0t', 'fb-n', legs[0][0]], ['leg0s', 'fb-n', legs[0][1]], ['leg0f', 'fb-n', legs[0][2]],
    ['head', 'fb-n', cap(s.head, s.head, 16, 16)],
    ['arm0u', 'fb-n', arms[0][0]], ['arm0f', 'fb-n', arms[0][1]],
  ];
}

// Glowing muscles, drawn over the body.
function workPath(s, part) {
  if (part === 'glute') return cap(s.hip, s.hip, 17, 17);
  if (part === 'torso') return cap(s.hip, s.shoulder, 9, 10);
  const i = Number(part.slice(-1));
  if (part.startsWith('thigh')) return cap(s.hip, s.legs[i].knee, 9, 7);
  if (part.startsWith('shin')) return cap(s.legs[i].knee, s.legs[i].ankle, 7, 4);
  if (part.startsWith('arm')) return cap(s.shoulder, s.arms[i].elbow, 6.5, 5);
  return '';
}

// The joint that travels furthest: the path arrow runs beside it.
function pathArrow(def) {
  const a = solve(def.start), b = solve(def.finish);
  const pts = (s) => [s.hip, s.head, ...s.legs.flatMap((l) => [l.knee, l.ankle]), ...s.arms.map((r) => r.hand)];
  const pa = pts(a), pb = pts(b);
  let best = 0, bi = 0;
  pa.forEach((p, i) => { const d = len(sub(pb[i], p)); if (d > best) { best = d; bi = i; } });
  if (best < 8) return '';
  const d = sub(pb[bi], pa[bi]), l = len(d), u = [d[0] / l, d[1] / l];
  const side = -u[1] > 0 ? 1 : -1, n = [-u[1] * side * 15, u[0] * side * 15];
  const A = [pa[bi][0] + n[0] + u[0] * 3, pa[bi][1] + n[1] + u[1] * 3], B = [pb[bi][0] + n[0] - u[0] * 3, pb[bi][1] + n[1] - u[1] * 3];
  const head = (p, v) => `M${f1(p[0] - v[0] * 5 + v[1] * 4)},${f1(p[1] - v[1] * 5 - v[0] * 4)}L${f1(p[0])},${f1(p[1])}L${f1(p[0] - v[0] * 5 - v[1] * 4)},${f1(p[1] - v[1] * 5 + v[0] * 4)}`;
  return `<g class="fb-a"><path d="M${f1(A[0])},${f1(A[1])}L${f1(B[0])},${f1(B[1])}" stroke-dasharray="3 4"/><path d="${head(B, u)}"/><path d="${head(A, [-u[0], -u[1]])}"/></g>`;
}

// Props: 'wall' | 'counter' | 'box' or { r: [x, y, w, h] } for any block.
const propRect = (p) => (p === 'wall' ? [140, 20, 8, 114] : p === 'counter' ? [140, 84, 34, 50] : p === 'box' ? [78, 110, 44, 24] : p?.r || null);
function propsMarkup(props) {
  return props.map(propRect).filter(Boolean).map((r) => `<rect class="fig-prop" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" rx="3"/>`).join('');
}

// Start -> (mid) -> finish. A mid pose lets jumps leave the ground.
function poseAt(def, t) {
  if (!def.mid) return lerp(def.start, def.finish, t);
  return t < 0.5 ? lerp(def.start, def.mid, t * 2) : lerp(def.mid, def.finish, t * 2 - 1);
}

// coach: light up the working muscles, show a ghost of the finish and a path arrow.
export function figureSvg(id, { coach = true } = {}) {
  const def = POSES[id];
  if (!def) return '';
  const poses = [def.start, def.mid, def.finish].filter(Boolean).map(solve);
  // Fit the view to the figure's highest point across the movement.
  const ys = poses.flatMap((s) => [s.head[1] - L.head, s.shoulder[1], ...s.arms.map((a) => a.hand[1]), ...s.legs.map((l) => l.knee[1]), ...s.legs.map((l) => l.ankle[1]), ...s.legs.map((l) => l.toe[1])]);
  const top = Math.min(GROUND - 100, Math.floor(Math.min(...ys) - 18));
  const height = GROUND + 8 - top;
  // A soft floor shadow under where the feet and hips travel.
  const xs = poses.flatMap((s) => [s.hip[0], ...s.legs.flatMap((l) => [l.toe[0], l.ankle[0]])]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, rx = (Math.max(...xs) - Math.min(...xs)) / 2 + 14;
  const info = coach && COACH[id];
  const path = info && SHOWS_PATH.has(def.tempo);
  const ghost = path ? `<g class="fb-g">${bodyParts(solve(def.finish)).map(([, , d]) => `<path d="${d}"/>`).join('')}</g>` : '';
  return `<svg class="figure" viewBox="0 ${top} 200 ${height}" role="img" aria-label="Animated demonstration">
    <ellipse class="fig-shadow" cx="${f1(cx)}" cy="${GROUND + 2}" rx="${f1(rx)}" ry="3.2"/>
    ${propsMarkup(def.props || [])}
    ${ghost}
    ${def.band ? '<line class="fig-band" data-part="band"/>' : ''}
    ${bodyParts(solve(def.start)).map(([part, cls]) => `<path class="${cls}" data-part="${part}"/>`).join('')}
    ${info ? info[0].map((w) => `<path class="fb-w" data-work="${w}"/>`).join('') : ''}
    ${path ? pathArrow(def) : ''}
    ${def.load ? `<g class="fig-load" data-part="load">${def.load === 'kb' ? '<path d="M-4.5 3 A4.5 4.5 0 0 1 4.5 3" fill="none" stroke-width="2.6"/><circle cx="0" cy="9" r="7"/>' : '<rect x="-7" y="-2.5" width="14" height="5" rx="2"/><rect x="-10" y="-5" width="5" height="10" rx="1.5"/><rect x="5" y="-5" width="5" height="10" rx="1.5"/>'}</g>` : ''}
  </svg>`;
}

// seconds (optional) makes holds pulse; otherwise muscles glow as the move goes.
export function drawFigure(svg, id, t, seconds) {
  const def = POSES[id];
  if (!def || !svg) return;
  const s = solve(poseAt(def, t));
  const q = (part) => svg.querySelector(`[data-part="${part}"]`);
  for (const [part, , d] of bodyParts(s)) q(part)?.setAttribute('d', d);
  const works = svg.querySelectorAll('[data-work]');
  if (works.length) {
    const glow = def.tempo === 'hold' ? 0.55 + 0.25 * Math.sin((seconds ?? 0) * 3) : 0.35 + 0.55 * t;
    for (const w of works) { w.setAttribute('d', workPath(s, w.dataset.work)); w.setAttribute('opacity', glow.toFixed(2)); }
  }
  if (def.load) {
    const h = s.arms[0].hand;
    q('load').setAttribute('transform', `translate(${h[0].toFixed(1)},${h[1].toFixed(1)})`);
  }
  if (def.band) {
    // 'knees': a loop around both knees; otherwise [x, y] anchor to the hands.
    const [a, b] = def.band === 'knees' ? [s.legs[0].knee, s.legs[1].knee] : [def.band, s.arms[0].hand];
    const band = q('band');
    band.setAttribute('x1', a[0]); band.setAttribute('y1', a[1]); band.setAttribute('x2', b[0]); band.setAttribute('y2', b[1]);
  }
}

// The cue for this moment of the rep: what to do next, in two or three words.
export function cueAt(id, seconds) {
  const info = COACH[id], def = POSES[id];
  if (!info || !def) return '';
  if (def.tempo === 'hold') return Math.floor(seconds / 3) % 2 ? info[2] : info[1];
  const a = phaseAt(def.tempo, seconds), b = phaseAt(def.tempo, seconds + 0.05);
  if (a >= 0.999) return info[2];
  if (a <= 0.001) return info[1];
  return b >= a ? info[1] : info[2];
}

export function phase(id, seconds) {
  const def = POSES[id];
  return def ? phaseAt(def.tempo, seconds) : 0;
}

export const hasFigure = (id) => Boolean(POSES[id]);
