// Animated stick-figure demos. Each exercise has a start and finish pose; the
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
POSES['pushup-a'] = POSES.pushup;
POSES['pushup-b'] = POSES.pushup;

// Time spent in each phase (seconds): hold start, move to finish, hold finish, return.
const TEMPOS = {
  squat: [0.5, 1.6, 0.4, 1.2],
  lift: [0.5, 1.1, 0.7, 1.4],
  reach: [0.5, 1.4, 0.6, 1.4],
  hold: [1.6, 1.6, 1.6, 1.6],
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
    for (const key of Object.keys(a)) out[key] = lerp(a[key], b[key] ?? a[key], t);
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

export function solve(pose) {
  const hip = pose.hip;
  const tAng = Math.atan2(pose.sh[1] - hip[1], pose.sh[0] - hip[0]);
  const shoulder = [hip[0] + L.torso * Math.cos(tAng), hip[1] + L.torso * Math.sin(tAng)];
  const headAng = tAng + ((pose.head || 0) * Math.PI) / 180;
  const head = [shoulder[0] + (L.neck + L.head) * Math.cos(headAng), shoulder[1] + (L.neck + L.head) * Math.sin(headAng)];
  const legs = pose.legs.map((leg) => {
    const { joint: knee, end: ankle } = ik(hip, leg.a, L.thigh, L.shin, leg.k);
    const fa = ((leg.f || 0) * Math.PI) / 180;
    const toe = [ankle[0] + L.foot * Math.cos(fa), ankle[1] + L.foot * Math.sin(fa)];
    return { knee, ankle, toe };
  });
  const arms = pose.arms.map((arm) => {
    const target = arm.h || [shoulder[0] + arm.r[0], shoulder[1] + arm.r[1]];
    const { joint: elbow, end: hand } = ik(shoulder, target, L.upper, L.fore, arm.e);
    return { elbow, hand };
  });
  return { hip, shoulder, head, legs, arms };
}

const pt = (p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;

function propsMarkup(props) {
  return props.map((name) => {
    if (name === 'wall') return '<rect class="fig-prop" x="140" y="20" width="8" height="114" rx="1.5"/>';
    if (name === 'counter') return '<rect class="fig-prop" x="140" y="84" width="34" height="50" rx="2"/>';
    if (name === 'box') return '<rect class="fig-prop" x="78" y="110" width="44" height="24" rx="2"/>';
    return '';
  }).join('');
}

export function figureSvg(id) {
  const def = POSES[id];
  if (!def) return '';
  // Fit the view to the figure's highest point across the movement.
  const ys = [def.start, def.finish].flatMap((p) => {
    const s = solve(p);
    return [s.head[1] - L.head, s.shoulder[1], ...s.arms.map((a) => a.hand[1]), ...s.legs.map((l) => l.knee[1]), ...s.legs.map((l) => l.ankle[1]), ...s.legs.map((l) => l.toe[1])];
  });
  const top = Math.min(GROUND - 100, Math.floor(Math.min(...ys) - 18));
  const height = GROUND + 8 - top;
  return `<svg class="figure" viewBox="0 ${top} 200 ${height}" role="img" aria-label="Animated demonstration">
    <line class="fig-ground" x1="6" y1="${GROUND + 1}" x2="194" y2="${GROUND + 1}"/>
    ${propsMarkup(def.props)}
    <g class="fig-far"><polyline data-part="leg1"/><polyline data-part="arm1"/></g>
    <g class="fig-near"><line data-part="torso"/><polyline data-part="leg0"/><circle data-part="head" r="${L.head}"/><polyline data-part="arm0"/></g>
  </svg>`;
}

export function drawFigure(svg, id, t) {
  const def = POSES[id];
  if (!def || !svg) return;
  const s = solve(lerp(def.start, def.finish, t));
  const q = (part) => svg.querySelector(`[data-part="${part}"]`);
  q('torso').setAttribute('x1', s.hip[0]); q('torso').setAttribute('y1', s.hip[1]);
  q('torso').setAttribute('x2', s.shoulder[0]); q('torso').setAttribute('y2', s.shoulder[1]);
  q('head').setAttribute('cx', s.head[0]); q('head').setAttribute('cy', s.head[1]);
  s.legs.forEach((leg, i) => q(`leg${i}`).setAttribute('points', [s.hip, leg.knee, leg.ankle, leg.toe].map(pt).join(' ')));
  s.arms.forEach((arm, i) => q(`arm${i}`).setAttribute('points', [s.shoulder, arm.elbow, arm.hand].map(pt).join(' ')));
}

export function phase(id, seconds) {
  const def = POSES[id];
  return def ? phaseAt(def.tempo, seconds) : 0;
}

export const hasFigure = (id) => Boolean(POSES[id]);
