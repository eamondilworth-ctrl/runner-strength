// Exercise library: every exercise the app has an animated demo for.
// Pure data (no DOM) so the importer and tests can use it too.
// Sessions A and B keep their own cues and progressions in app.js; their
// entries here only add a group and the names ChatGPT might use.

export const GROUPS = [
  { id: 'legs', name: 'Legs' },
  { id: 'hips', name: 'Hips & hamstrings' },
  { id: 'calves', name: 'Calves & feet' },
  { id: 'core', name: 'Core' },
  { id: 'power', name: 'Power & drills' },
];

export const LIBRARY = [
  // Sessions A and B
  { id: 'split-squat', name: 'Split squat', group: 'legs', aliases: ['split squat', 'static lunge'] },
  { id: 'reverse-lunge', name: 'Reverse lunge', group: 'legs', aliases: ['reverse lunge', 'backward lunge', 'rear lunge'] },
  { id: 'step-down', name: 'Step-down', group: 'legs', aliases: ['step-down', 'step down', 'eccentric step', 'lateral step-down', 'lateral step down'] },
  { id: 'glute-bridge', name: 'Single-leg glute bridge', group: 'hips', aliases: ['single-leg glute bridge', 'single leg glute bridge', 'single-leg bridge', 'single leg bridge'] },
  { id: 'hip-hinge', name: 'Single-leg hip hinge', group: 'hips', aliases: ['single-leg hip hinge', 'hip hinge', 'single-leg rdl', 'single leg rdl', 'single-leg romanian deadlift', 'single leg romanian deadlift', 'single leg deadlift', 'single-leg deadlift'] },
  { id: 'side-leg-raise', name: 'Side-lying leg raise', group: 'hips', aliases: ['side-lying leg raise', 'side lying leg raise', 'side leg raise', 'hip abduction', 'side-lying hip abduction', 'side lying hip abduction'] },
  { id: 'straight-calf', name: 'Straight-knee calf raise', group: 'calves', aliases: ['straight-knee calf raise', 'straight knee calf raise', 'standing calf raise', 'calf raise', 'single-leg calf raise', 'single leg calf raise', 'heel drop', 'eccentric heel drop', 'eccentric calf raise'] },
  { id: 'bent-calf', name: 'Bent-knee calf raise', group: 'calves', aliases: ['bent-knee calf raise', 'bent knee calf raise', 'soleus raise', 'seated calf raise', 'soleus calf raise'] },
  { id: 'dead-bug', name: 'Dead bug', group: 'core', aliases: ['dead bug', 'deadbug'] },
  { id: 'front-plank', name: 'Front plank', group: 'core', aliases: ['front plank', 'forearm plank', 'plank', 'high plank'] },
  { id: 'side-plank', name: 'Side plank', group: 'core', aliases: ['side plank'] },
  { id: 'bird-dog', name: 'Bird dog', group: 'core', aliases: ['bird dog', 'bird-dog'] },
  { id: 'pushup-a', name: 'Push-up', group: 'core', aliases: ['push-up', 'push up', 'pushup', 'press-up', 'press up', 'incline push-up', 'incline push up'] },

  // Legs
  { id: 'squat', name: 'Bodyweight squat', group: 'legs', kind: 'reps', aliases: ['bodyweight squat', 'air squat', 'squat', 'box squat', 'back squat', 'front squat', 'sit to stand'],
    cue: 'Feet hip-width, sit your hips back and down, then stand tall.', tip: 'Knees follow your toes; keep your whole foot on the floor.', why: 'Builds quads and glutes for climbs and late-race strength.' },
  { id: 'goblet-squat', name: 'Goblet squat', group: 'legs', kind: 'reps', aliases: ['goblet squat', 'dumbbell squat', 'kettlebell squat'],
    cue: 'Hold a weight at your chest, sit down between your knees, drive up.', tip: 'Keep elbows inside your knees and your chest proud.', why: 'Loaded squat that is easy to learn and kind to the back.' },
  { id: 'bulgarian-split-squat', name: 'Bulgarian split squat', group: 'legs', kind: 'reps', aliases: ['bulgarian split squat', 'rear-foot elevated split squat', 'rear foot elevated split squat', 'rfess', 'elevated split squat'],
    cue: 'Rear foot on a bench, lower straight down on the front leg.', tip: 'Most of your weight stays on the front foot; go slow on the way down.', why: 'Single-leg strength that carries straight over to the running stride.' },
  { id: 'step-up', name: 'Step-up', group: 'legs', kind: 'reps', aliases: ['step-up', 'step up', 'box step-up', 'box step up', 'step-up with knee drive', 'lateral step-up', 'lateral step up'],
    cue: 'Whole foot on the box, drive through it to stand tall, lift the other knee.', tip: 'Don\'t push off the back foot; the top leg does the work.', why: 'Hill-running strength with a running-like knee drive.' },
  { id: 'forward-lunge', name: 'Forward lunge', group: 'legs', kind: 'reps', aliases: ['forward lunge', 'walking lunge', 'lunge', 'front lunge', 'alternating lunge'],
    cue: 'Step forward, lower until both knees bend about 90°, push back up.', tip: 'Land heel first and keep your torso upright.', why: 'Strength and control when braking on each landing.' },
  { id: 'lateral-lunge', name: 'Lateral lunge', group: 'legs', kind: 'reps', aliases: ['lateral lunge', 'side lunge', 'cossack squat'],
    cue: 'Step wide to one side, sit back into that hip, other leg stays straight.', tip: 'Keep both feet pointing forward and the bent knee over the toes.', why: 'Side-to-side strength for hips and adductors; good for trails.' },
  { id: 'wall-sit', name: 'Wall sit', group: 'legs', kind: 'hold', aliases: ['wall sit', 'wall squat', 'wall-sit'],
    cue: 'Back flat on the wall, slide down until thighs are about level, hold.', tip: 'Knees over ankles; breathe steadily.', why: 'Quad endurance with no impact; useful when knees are cranky.' },
  { id: 'single-leg-squat', name: 'Single-leg box squat', group: 'legs', kind: 'reps', aliases: ['single-leg squat', 'single leg squat', 'single-leg box squat', 'single leg box squat', 'pistol squat', 'box pistol', 'single-leg sit to stand', 'single leg sit to stand'],
    cue: 'On one leg, sit back to a box or chair and stand up again.', tip: 'Arms forward for balance; use a higher box if the knee caves in.', why: 'Tests and builds single-leg control for each stride.' },

  // Hips & hamstrings
  { id: 'rdl', name: 'Romanian deadlift', group: 'hips', kind: 'reps', aliases: ['romanian deadlift', 'rdl', 'dumbbell rdl', 'deadlift', 'kettlebell deadlift', 'trap bar deadlift', 'stiff-leg deadlift', 'stiff leg deadlift'],
    cue: 'Soft knees, push your hips back and slide the weights down your legs.', tip: 'Flat back; stop when you feel the hamstrings, then squeeze the glutes to stand.', why: 'Hamstring and glute strength for a powerful push-off.' },
  { id: 'kb-swing', name: 'Kettlebell swing', group: 'hips', kind: 'reps', aliases: ['kettlebell swing', 'kb swing', 'russian swing', 'dumbbell swing'],
    cue: 'Hike the bell back between your legs, snap your hips to float it to chest height.', tip: 'It\'s a hip hinge, not a squat; arms just guide the bell.', why: 'Fast hip extension that builds power and posterior-chain stamina.' },
  { id: 'hip-thrust', name: 'Hip thrust', group: 'hips', kind: 'reps', aliases: ['hip thrust', 'barbell hip thrust', 'single-leg hip thrust', 'single leg hip thrust', 'bench hip thrust'],
    cue: 'Shoulders on a bench, drive hips up until your body is a flat table.', tip: 'Chin tucked, ribs down; pause and squeeze at the top.', why: 'Strongest glute builder for hip drive.' },
  { id: 'bridge', name: 'Glute bridge', group: 'hips', kind: 'reps', aliases: ['glute bridge', 'hip bridge', 'bridge', 'double-leg bridge', 'double leg bridge'],
    cue: 'On your back, feet flat, lift your hips until knees, hips and shoulders line up.', tip: 'Push through your heels; don\'t arch your lower back.', why: 'Wakes up the glutes; a good warm-up or easy-day option.' },
  { id: 'hamstring-bridge', name: 'Hamstring bridge', group: 'hips', kind: 'reps', aliases: ['hamstring bridge', 'heel-elevated bridge', 'heel elevated bridge', 'feet-elevated bridge', 'feet elevated bridge', 'single-leg hamstring bridge', 'single leg hamstring bridge', 'hamstring curl', 'slider hamstring curl', 'slider leg curl'],
    cue: 'Heels on a bench or step, legs nearly straight, lift your hips.', tip: 'Dig the heels down; keep hips level.', why: 'Hamstring strength without equipment.' },
  { id: 'nordic-curl', name: 'Nordic curl', group: 'hips', kind: 'reps', aliases: ['nordic curl', 'nordic hamstring curl', 'nordic', 'nordics', 'nordic hamstring'],
    cue: 'Kneel with ankles anchored, lower your body forward as slowly as you can.', tip: 'Hips stay straight; catch yourself with your hands and push back up.', why: 'Proven to cut hamstring strains; go easy, it causes soreness at first.' },
  { id: 'copenhagen-plank', name: 'Copenhagen plank', group: 'hips', kind: 'hold', sides: true, aliases: ['copenhagen plank', 'copenhagen', 'copenhagen side plank', 'copenhagen adduction', 'adductor plank'],
    cue: 'Side plank with your top leg on a bench, lift your hips in line.', tip: 'Start with the knee on the bench (short lever) before the ankle.', why: 'Inner-thigh (adductor) strength; helps groin and hip stability.' },
  { id: 'clamshell', name: 'Clamshell', group: 'hips', kind: 'reps', aliases: ['clamshell', 'clam shell', 'clams', 'banded clamshell'],
    cue: 'Lie on your side, knees bent, feet together; open the top knee.', tip: 'Don\'t let your top hip roll back.', why: 'Glute medius control to keep knees and hips stable.' },
  { id: 'band-walk', name: 'Lateral band walk', group: 'hips', kind: 'reps', aliases: ['lateral band walk', 'band walk', 'banded walk', 'monster walk', 'crab walk', 'banded side step', 'side step'],
    cue: 'Band around knees or ankles, slight squat, step sideways keeping tension.', tip: 'Toes forward; don\'t let your feet snap together.', why: 'Glute medius strength for a level pelvis while running.' },

  // Calves & feet
  { id: 'tibialis-raise', name: 'Tibialis raise', group: 'calves', kind: 'reps', aliases: ['tibialis raise', 'tib raise', 'toe raise', 'tib bar', 'tibialis anterior raise', 'wall tibialis raise'],
    cue: 'Lean your back on a wall, feet forward, lift your toes up and lower slowly.', tip: 'Walk the feet further out to make it harder.', why: 'Strengthens the shins; helps with shin splints.' },
  { id: 'pogo-hops', name: 'Pogo hops', group: 'calves', kind: 'reps', aliases: ['pogo hops', 'pogo jumps', 'pogos', 'pogo', 'ankle hops', 'ankling hops'],
    cue: 'Small, quick bounces off the balls of your feet with stiff ankles.', tip: 'Minimal knee bend; spend as little time on the ground as you can.', why: 'Builds springy calves and Achilles for better running economy.' },
  { id: 'single-leg-hop', name: 'Single-leg hops', group: 'calves', kind: 'reps', aliases: ['single-leg hop', 'single leg hop', 'single-leg pogo', 'single leg pogo', 'hop in place', 'hopping'],
    cue: 'Quick, low hops on one foot, landing softly on the ball of the foot.', tip: 'Start with a few; stop if your landing gets loud.', why: 'Prepares each leg for the load of running, one stride at a time.' },

  // Core
  { id: 'hollow-hold', name: 'Hollow hold', group: 'core', kind: 'hold', aliases: ['hollow hold', 'hollow body hold', 'hollow body', 'hollow rock'],
    cue: 'On your back, press your lower back down, lift shoulders and legs off the floor.', tip: 'Bend your knees or bring arms forward to make it easier.', why: 'Trunk stiffness that stops energy leaking when you run.' },
  { id: 'superman', name: 'Superman', group: 'core', kind: 'reps', aliases: ['superman', 'supermans', 'back extension', 'prone extension', 'swimmers'],
    cue: 'Lie face down, lift arms, chest and legs a little, pause, lower.', tip: 'Keep your neck long, looking at the floor.', why: 'Back and glute endurance for holding posture late in runs.' },
  { id: 'mountain-climber', name: 'Mountain climbers', group: 'core', kind: 'reps', aliases: ['mountain climber', 'mountain climbers', 'running plank'],
    cue: 'From a high plank, drive one knee to your chest, then switch.', tip: 'Hips stay low and steady; go slow to start.', why: 'Core control while the legs drive, like running.' },
  { id: 'pallof-press', name: 'Pallof press', group: 'core', kind: 'reps', aliases: ['pallof press', 'pallof', 'anti-rotation press', 'band press out'],
    cue: 'Side-on to a band anchor, press your hands straight out and resist the twist.', tip: 'Stand tall, ribs down; hold 2 seconds out front.', why: 'Anti-rotation strength to keep your trunk quiet.' },
  { id: 'farmer-carry', name: 'Farmer carry', group: 'core', kind: 'reps', aliases: ['farmer carry', 'farmers carry', "farmer's carry", 'farmer walk', 'farmers walk', "farmer's walk", 'suitcase carry'],
    cue: 'Hold heavy weights at your sides and walk tall with short steps.', tip: 'Shoulders down and back; don\'t lean. One hand = suitcase carry.', why: 'Grip, posture and trunk strength under load.' },

  // Power & drills
  { id: 'jump-squat', name: 'Jump squat', group: 'power', kind: 'reps', aliases: ['jump squat', 'squat jump', 'squat jumps', 'jump squats', 'countermovement jump'],
    cue: 'Quarter squat, swing the arms and jump; land softly and reset.', tip: 'Land quietly with knees over toes.', why: 'Leg power for faster strides and finishing kicks.' },
  { id: 'split-jump', name: 'Split jump', group: 'power', kind: 'reps', aliases: ['split jump', 'split jumps', 'jumping lunge', 'jumping lunges', 'lunge jump', 'split squat jump'],
    cue: 'From a lunge, jump and switch legs in the air, land in a lunge.', tip: 'Do them one at a time with a reset until you\'re steady.', why: 'Single-leg power with running-like leg switching.' },
  { id: 'box-jump', name: 'Box jump', group: 'power', kind: 'reps', aliases: ['box jump', 'box jumps'],
    cue: 'Swing your arms and jump onto the box, land softly, step down.', tip: 'Pick a low box; step down, don\'t jump down.', why: 'Explosive power with low landing impact.' },
  { id: 'skater-hop', name: 'Skater hops', group: 'power', kind: 'reps', aliases: ['skater hop', 'skater hops', 'skater jump', 'skater jumps', 'skaters', 'lateral bound', 'lateral bounds', 'speed skater'],
    cue: 'Bound sideways from one leg to the other, sticking each landing.', tip: 'Land softly with the knee over the toes; hold a beat.', why: 'Side-to-side power and ankle stability for trails and turns.' },
  { id: 'a-march', name: 'A-march', group: 'power', kind: 'reps', aliases: ['a-march', 'a march', 'a-skip', 'a skip', 'high knees', 'high knee march', 'marching', 'standing knee drive', 'knee drive', 'wall drill'],
    cue: 'Tall posture, drive one knee up with the toes pulled up, switch.', tip: 'Opposite arm drives with the knee; land under your hips.', why: 'Running-form drill for posture and knee drive.' },
];

// Exact library entry by id ('pushup-b' shares the push-up entry).
export const libraryEntry = (id) => LIBRARY.find((e) => e.id === id) || (id === 'pushup-b' ? LIBRARY.find((e) => e.id === 'pushup-a') : null);
