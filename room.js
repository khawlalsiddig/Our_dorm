// room.js — draws the apartment living room as an isometric SVG,
// and lets you rearrange the furniture by dragging it.
//
// World units are centimetres:
//   x runs along the TV wall (from the back corner to the right),
//   y runs along the left wall (from the back corner towards the entrance),
//   z is height above the floor.
// The viewer stands at the entrance corner, so the entrance wall and the
// empty right wall are cut away.

const ROOM = { width: 420, depth: 420, height: 260 };
const WALL_THICKNESS = 12;
const FLOOR_THICKNESS = 14;
const SNAP = 5; // furniture moves in 5 cm steps
const KEY_STEP = 10; // arrow keys move furniture 10 cm
const LAYOUT_KEY = 'ourDorm.livingRoomLayout';
const SVG_NS = 'http://www.w3.org/2000/svg';
const COS30 = Math.cos(Math.PI / 6);

const COLORS = {
  wallBeige: '#ecdfc8',
  wallCap: '#f5eee2',
  wallEnd: '#d9c9ad',
  skirting: '#e0d0b4',
  stoneGrout: '#5b4434',
  stones: ['#8a6b52', '#9c7b5f', '#7a5c46', '#a88a6d', '#6f523f', '#b39675', '#937157'],
  floorTile: '#f7f5f0',
  floorGrout: '#e2ded5',
  floorSideFront: '#ddd7cc',
  floorSideRight: '#cbc4b8',
  doorWood: '#c19566',
  doorFrame: '#9c7046',
  bathroomDoor: '#efe8dc',
  bathroomFrame: '#d3c5ad',
  handle: '#d9d4c7',
  tallTable: '#e2cdaa',
  squareTable: '#d6bd96',
  tableHandle: '#8a7356',
  sofaBeige: '#d8c3a0',
  sofaBeigeCushion: '#e4d4b8',
  sofaOrange: '#e5843c',
  sofaOrangeCushion: '#ee9c5c',
  fridge: '#e9ecef',
  microwave: '#d5d9dd',
  airFryer: '#2b2b2e',
  tvFrame: '#16171b',
  tvScreen: '#26303f',
};

// ---------- Drawing helpers ----------

// Turns a 3D point (cm) into a 2D screen point.
function iso(x, y, z = 0) {
  return [(x - y) * COS30, (x + y) * 0.5 - z];
}

// Turns a movement on screen back into a movement on the floor.
function screenToFloorDelta(dx, dy) {
  return { x: (dx / COS30 + 2 * dy) / 2, y: (2 * dy - dx / COS30) / 2 };
}

function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (parent) parent.appendChild(node);
  return node;
}

function face(parent, points, fill, attrs = {}) {
  const screenPoints = points
    .map((p) => iso(...p).map((n) => n.toFixed(1)).join(','))
    .join(' ');
  return el('polygon', { points: screenPoints, fill, ...attrs }, parent);
}

// A flat rectangle lying on a vertical plane.
// axis 'x': the plane x = value, a1..a2 run along y (left wall, fronts facing right).
// axis 'y': the plane y = value, a1..a2 run along x (TV wall, fronts facing the entrance).
function planeRect(parent, axis, value, a1, a2, z1, z2, fill, attrs) {
  const points = axis === 'x'
    ? [[value, a1, z1], [value, a2, z1], [value, a2, z2], [value, a1, z2]]
    : [[a1, value, z1], [a2, value, z1], [a2, value, z2], [a1, value, z2]];
  return face(parent, points, fill, attrs);
}

// Mixes a colour towards another colour (amount 0..1).
function mix(hex, target, amount) {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(target.slice(1), 16);
  const channel = (shift) => {
    const from = (a >> shift) & 255;
    const to = (b >> shift) & 255;
    return Math.round(from + (to - from) * amount);
  };
  return '#' + ((1 << 24) | (channel(16) << 16) | (channel(8) << 8) | channel(0)).toString(16).slice(1);
}

// Light comes from the top-left: tops are brightest, right-facing sides darkest.
function tones(hex) {
  return { top: mix(hex, '#ffffff', 0.18), left: hex, right: mix(hex, '#000000', 0.16) };
}

// A solid box. Only the three faces the viewer can see are drawn.
function box(parent, { x, y, z = 0, w, d, h }, color) {
  const c = typeof color === 'string' ? tones(color) : color;
  const g = el('g', {}, parent);
  const x2 = x + w;
  const y2 = y + d;
  const z2 = z + h;
  const edge = { stroke: 'rgba(60, 40, 28, 0.25)', 'stroke-width': 0.8, 'stroke-linejoin': 'round' };
  face(g, [[x, y2, z], [x2, y2, z], [x2, y2, z2], [x, y2, z2]], c.left, edge);
  face(g, [[x2, y, z], [x2, y2, z], [x2, y2, z2], [x2, y, z2]], c.right, edge);
  face(g, [[x, y, z2], [x2, y, z2], [x2, y2, z2], [x, y2, z2]], c.top, edge);
  return g;
}

// A soft shadow on the floor under a piece of furniture.
function floorShadow(parent, { x, y, w, d }) {
  const s = 5;
  face(parent, [[x - s, y - s, 0], [x + w + s, y - s, 0], [x + w + s, y + d + s, 0], [x - s, y + d + s, 0]],
    'rgba(80, 60, 40, 0.12)');
}

// Same random numbers every time, so the stone wall never changes.
function seededRandom(seed) {
  return function next() {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clickable(parent, panelName, label) {
  return el('g', {
    class: 'clickable',
    'data-panel': panelName,
    tabindex: 0,
    role: 'button',
    'aria-label': label,
  }, parent);
}

// ---------- The room itself (never moves) ----------

function drawFloor(parent) {
  const { width: W, depth: D } = ROOM;
  const T = WALL_THICKNESS;
  const F = FLOOR_THICKNESS;
  face(parent, [[-T, D, -F], [W, D, -F], [W, D, 0], [-T, D, 0]], COLORS.floorSideFront);
  face(parent, [[W, -T, -F], [W, D, -F], [W, D, 0], [W, -T, 0]], COLORS.floorSideRight);
  face(parent, [[0, 0, 0], [W, 0, 0], [W, D, 0], [0, D, 0]], COLORS.floorTile);

  // White ceramic tiles, 60 cm each.
  const grout = { stroke: COLORS.floorGrout, 'stroke-width': 1.2 };
  for (let x = 60; x < W; x += 60) {
    const [x1, y1] = iso(x, 0);
    const [x2, y2] = iso(x, D);
    el('line', { x1, y1, x2, y2, ...grout }, parent);
  }
  for (let y = 60; y < D; y += 60) {
    const [x1, y1] = iso(0, y);
    const [x2, y2] = iso(W, y);
    el('line', { x1, y1, x2, y2, ...grout }, parent);
  }
}

function drawWalls(parent) {
  const { width: W, depth: D, height: H } = ROOM;
  const T = WALL_THICKNESS;
  const F = FLOOR_THICKNESS;

  // Left wall (beige) and TV wall (base colour shows between the stones).
  face(parent, [[0, 0, 0], [0, D, 0], [0, D, H], [0, 0, H]], COLORS.wallBeige);
  planeRect(parent, 'x', 0, 0, D, 0, 8, COLORS.skirting);
  face(parent, [[0, 0, 0], [W, 0, 0], [W, 0, H], [0, 0, H]], COLORS.stoneGrout);
  drawStoneWall(parent);

  // Cut edges and tops of the walls.
  face(parent, [[-T, D, -F], [0, D, -F], [0, D, H], [-T, D, H]], COLORS.wallEnd);
  face(parent, [[W, -T, -F], [W, 0, -F], [W, 0, H], [W, -T, H]], mix(COLORS.stoneGrout, '#000000', 0.15));
  face(parent, [[0, 0, H], [0, D, H], [-T, D, H], [-T, -T, H]], COLORS.wallCap);
  face(parent, [[0, 0, H], [-T, -T, H], [W, -T, H], [W, 0, H]], COLORS.wallCap);
}

// Thin, rocky, brownish ceramic strips covering the whole TV wall.
function drawStoneWall(parent) {
  const rand = seededRandom(7);
  const g = el('g', {}, parent);
  let z = 0;
  while (z < ROOM.height) {
    const rowHeight = Math.min(4 + rand() * 4, ROOM.height - z);
    let x = -rand() * 30;
    while (x < ROOM.width) {
      const length = 16 + rand() * 40;
      const x1 = Math.max(x, 0);
      const x2 = Math.min(x + length, ROOM.width);
      if (x2 - x1 > 1) {
        const color = COLORS.stones[Math.floor(rand() * COLORS.stones.length)];
        planeRect(g, 'y', 0, x1, x2 - 0.7, z, z + rowHeight - 0.7, color);
      }
      x += length;
    }
    z += rowHeight;
  }
}

// A door on one of the walls, 90 cm wide, starting at a1.
function drawDoor(parent, axis, a1, color, frame) {
  const a2 = a1 + 90;
  const inset = mix(color, '#ffffff', 0.14);
  planeRect(parent, axis, 0, a1 - 6, a2 + 6, 0, 216, frame);
  planeRect(parent, axis, 0, a1, a2, 0, 210, color);
  planeRect(parent, axis, 0, a1 + 12, a2 - 12, 120, 196, inset);
  planeRect(parent, axis, 0, a1 + 12, a2 - 12, 18, 106, inset);
  planeRect(parent, axis, 0, a2 - 15, a2 - 6, 97, 102, COLORS.handle);
}

function drawTV(parent) {
  // Hangs in the middle of the stone wall, not too high.
  planeRect(parent, 'y', 0, 203, 327, 96, 170, COLORS.tvFrame);
  planeRect(parent, 'y', 0, 206, 324, 99, 167, COLORS.tvScreen);
  face(parent, [[290, 0, 167], [306, 0, 167], [272, 0, 99], [256, 0, 99]], 'rgba(255, 255, 255, 0.06)');
}

// ---------- Furniture ----------
// Each piece is drawn with its back-left corner at (0, 0); it is then
// moved into place, so the drawing never needs to know where it stands.

function drawTallTable(g) {
  box(g, { x: 0, y: 0, w: 160, d: 42, h: 80 }, COLORS.tallTable);
  const drawer = mix(COLORS.tallTable, '#ffffff', 0.1);
  planeRect(g, 'y', 42, 8, 77, 40, 72, drawer);
  planeRect(g, 'y', 42, 83, 152, 40, 72, drawer);
  planeRect(g, 'y', 42, 36, 49, 54, 57, COLORS.tableHandle);
  planeRect(g, 'y', 42, 111, 124, 54, 57, COLORS.tableHandle);
}

// The fridge front faces into the room. It needs a power outlet,
// so it usually stands near the entrance or in a corner of the right wall.
function drawFridgeAndMicrowave(g) {
  const fridge = clickable(g, 'fridge', 'Fridge: see what is shared');
  el('title', {}, fridge).textContent = 'Fridge';
  box(fridge, { x: 0, y: 0, w: 52, d: 52, h: 84 }, COLORS.fridge);
  planeRect(fridge, 'x', 52, 40, 44, 38, 72, '#9aa1a8');
  planeRect(fridge, 'x', 52, 10, 17, 60, 67, COLORS.sofaOrange);
  planeRect(fridge, 'x', 52, 21, 27, 68, 74, '#a8d2f0');

  // The microwave sits on top of the fridge.
  box(g, { x: 6, y: 3, z: 84, w: 36, d: 46, h: 27 }, COLORS.microwave);
  planeRect(g, 'x', 42, 7, 36, 89, 106, '#2b3036');
  planeRect(g, 'x', 42, 39, 46, 89, 106, '#aab0b7');
}

function drawSquareTableWithAirFryer(g) {
  const size = 70;
  const legH = 38;
  const leg = 5;
  for (const [lx, ly] of [[0, 0], [size - leg, 0], [0, size - leg], [size - leg, size - leg]]) {
    box(g, { x: lx, y: ly, w: leg, d: leg, h: legH }, COLORS.squareTable);
  }
  box(g, { x: 0, y: 0, z: legH, w: size, d: size, h: 7 }, COLORS.squareTable);

  // The dorm's one air fryer, visiting this apartment for now.
  const fryer = clickable(g, 'airfryer', 'Air fryer: see where it is');
  el('title', {}, fryer).textContent = 'Air fryer';
  box(fryer, { x: 20, y: 18, z: 45, w: 30, d: 32, h: 32 }, COLORS.airFryer);
  planeRect(fryer, 'y', 50, 25, 45, 50, 60, '#4a4a50');
  planeRect(fryer, 'y', 50, 32, 37, 66, 70, '#ff9a3c');
}

function drawOrangeSofa(g) {
  // Single sofa, back on the right, facing into the room.
  const base = COLORS.sofaOrange;
  box(g, { x: 0, y: 0, w: 77, d: 85, h: 40 }, base);
  box(g, { x: 0, y: 0, z: 40, w: 55, d: 18, h: 22 }, base);
  box(g, { x: 0, y: 18, z: 40, w: 55, d: 49, h: 9 }, COLORS.sofaOrangeCushion);
  box(g, { x: 0, y: 67, z: 40, w: 55, d: 18, h: 22 }, base);
  box(g, { x: 55, y: 0, z: 40, w: 22, d: 85, h: 46 }, base);
}

function drawBeigeSofa(g) {
  // Two-seater facing the TV.
  const base = COLORS.sofaBeige;
  box(g, { x: 0, y: 0, w: 170, d: 85, h: 40 }, base);
  box(g, { x: 0, y: 0, z: 40, w: 18, d: 62, h: 22 }, base);
  box(g, { x: 18, y: 2, z: 40, w: 67, d: 60, h: 9 }, COLORS.sofaBeigeCushion);
  box(g, { x: 85, y: 2, z: 40, w: 67, d: 60, h: 9 }, COLORS.sofaBeigeCushion);
  box(g, { x: 152, y: 0, z: 40, w: 18, d: 62, h: 22 }, base);
  box(g, { x: 0, y: 62, z: 40, w: 170, d: 23, h: 46 }, base);
}

// Placeholder resident: a Sudanese girl with thick, black, curly,
// shoulder-length hair, baby blue pajamas and a dark blue 1 L water bottle.
function drawResident(g) {
  const [sx, sy] = iso(15, 15); // she stands in the middle of a 30 x 30 cm spot
  const body = el('g', { transform: `translate(${sx.toFixed(1)} ${sy.toFixed(1)})` }, g);
  const skin = '#a8704d';
  const hair = '#17110e';
  const pj = '#a8d2f0';
  const pjShade = '#8dbde3';
  body.innerHTML = `
    <title>Resident (placeholder art)</title>
    <ellipse cx="0" cy="0" rx="24" ry="6" fill="rgba(60,40,30,0.18)"/>
    <g fill="${hair}">
      <circle cx="0" cy="-112" r="31"/>
      <circle cx="-29" cy="-100" r="13"/><circle cx="29" cy="-100" r="13"/>
      <circle cx="-30" cy="-87" r="11"/><circle cx="30" cy="-87" r="11"/>
      <circle cx="-25" cy="-78" r="9"/><circle cx="25" cy="-78" r="9"/>
    </g>
    <path d="M-14 -50 L-15 -9 L-3 -9 L-1 -50 Z" fill="${pj}"/>
    <path d="M1 -50 L3 -9 L15 -9 L14 -50 Z" fill="${pjShade}"/>
    <path d="M-14.5 -48 L-15 -10 M14.5 -48 L15 -10" stroke="#ffffff" stroke-width="1.2"/>
    <ellipse cx="-9" cy="-5" rx="10" ry="5" fill="#f6efe6"/>
    <ellipse cx="9" cy="-5" rx="10" ry="5" fill="#ece3d6"/>
    <rect x="-5" y="-94" width="10" height="12" fill="${skin}"/>
    <path d="M-20 -84 Q-25 -62 -22 -45 L22 -45 Q25 -62 20 -84 Q0 -90 -20 -84 Z" fill="${pj}"/>
    <path d="M20 -84 Q25 -62 22 -45 L12 -45 Q16 -64 14 -86 Z" fill="${pjShade}"/>
    <path d="M-8 -87 L0 -77 L8 -87" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
    <circle cx="0" cy="-70" r="1.4" fill="#ffffff"/><circle cx="0" cy="-60" r="1.4" fill="#ffffff"/>
    <path d="M-20 -83 Q-28 -70 -27 -57 L-20 -56 Q-20 -68 -15 -78 Z" fill="${pj}"/>
    <circle cx="-24" cy="-53" r="4.5" fill="${skin}"/>
    <rect x="17" y="-92" width="12" height="38" rx="4" fill="#1e3566"/>
    <rect x="18.5" y="-98" width="9" height="7" rx="2" fill="#13213f"/>
    <rect x="17" y="-78" width="12" height="7" fill="#2c4a86"/>
    <path d="M20 -83 Q27 -76 25 -66 L19 -66 Q19 -74 15 -79 Z" fill="${pjShade}"/>
    <circle cx="23" cy="-65" r="4.5" fill="${skin}"/>
    <circle cx="0" cy="-112" r="23" fill="${skin}"/>
    <ellipse cx="-8" cy="-109" rx="3" ry="4" fill="#1a1210"/>
    <ellipse cx="8" cy="-109" rx="3" ry="4" fill="#1a1210"/>
    <circle cx="-7" cy="-110.5" r="1.1" fill="#ffffff"/><circle cx="9" cy="-110.5" r="1.1" fill="#ffffff"/>
    <path d="M-12 -116 Q-8 -118 -4 -116 M4 -116 Q8 -118 12 -116" stroke="${hair}" stroke-width="1.4" fill="none" stroke-linecap="round"/>
    <ellipse cx="-14" cy="-101" rx="4" ry="2.4" fill="#c96a5a" opacity="0.45"/>
    <ellipse cx="14" cy="-101" rx="4" ry="2.4" fill="#c96a5a" opacity="0.45"/>
    <path d="M-4.5 -99 Q0 -95.5 4.5 -99" stroke="#5a3222" stroke-width="1.4" fill="none" stroke-linecap="round"/>
    <g fill="${hair}">
      <circle cx="-17" cy="-129" r="10"/><circle cx="-4" cy="-136" r="11"/>
      <circle cx="10" cy="-134" r="10"/><circle cx="21" cy="-124" r="9"/>
      <circle cx="-23" cy="-118" r="8"/><circle cx="25" cy="-112" r="7"/>
      <circle cx="-26" cy="-106" r="7"/><circle cx="27" cy="-98" r="7"/>
      <circle cx="-27" cy="-96" r="7"/>
    </g>
    <g fill="#2c211b">
      <circle cx="-6" cy="-139" r="3"/><circle cx="12" cy="-137" r="2.6"/><circle cx="-19" cy="-131" r="2.4"/>
    </g>
  `;
}

// Everything that stands on the floor. w and d are the footprint in cm.
const FURNITURE = [
  { id: 'tallTable', label: 'Tall table', w: 160, d: 42, draw: drawTallTable, start: { x: 185, y: 0 } },
  { id: 'fridge', label: 'Fridge and microwave', w: 52, d: 52, draw: drawFridgeAndMicrowave, start: { x: 0, y: 350 } },
  { id: 'squareTable', label: 'Square table', w: 70, d: 70, draw: drawSquareTableWithAirFryer, start: { x: 200, y: 160 } },
  { id: 'orangeSofa', label: 'Orange sofa', w: 77, d: 85, draw: drawOrangeSofa, start: { x: 335, y: 140 } },
  { id: 'beigeSofa', label: 'Beige sofa', w: 170, d: 85, draw: drawBeigeSofa, start: { x: 150, y: 290 } },
  { id: 'resident', label: 'Resident', w: 30, d: 30, draw: drawResident, start: { x: 105, y: 80 }, fixed: true, noShadow: true },
];

// ---------- Layout: where each piece stands ----------

function loadLayout() {
  const layout = {};
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(LAYOUT_KEY)) || {};
  } catch {
    saved = {};
  }
  for (const item of FURNITURE) {
    const pos = saved[item.id];
    const valid = pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) && !item.fixed;
    layout[item.id] = valid ? clampToRoom(item, pos) : { ...item.start };
  }
  // If a saved spot is now blocked (for example in front of a door), use the starting spot.
  for (const item of FURNITURE) {
    const spot = footprint(item, layout[item.id]);
    const blocked = DOOR_CLEARANCE.some((zone) => overlaps(spot, zone))
      || FURNITURE.some((other) => other !== item && overlaps(spot, footprint(other, layout[other.id])));
    if (blocked && !item.fixed) layout[item.id] = { ...item.start };
  }
  return layout;
}

function saveLayout() {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // Saving is a nice extra; the room still works without it.
  }
}

function clampToRoom(item, { x, y }) {
  return {
    x: Math.min(Math.max(x, 0), ROOM.width - item.w),
    y: Math.min(Math.max(y, 0), ROOM.depth - item.d),
  };
}

function footprint(item, pos = layout[item.id]) {
  return { x: pos.x, y: pos.y, w: item.w, d: item.d };
}

function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.d && b.y < a.y + a.d;
}

// Space kept free in front of each door, so furniture never blocks one.
const DOOR_CLEARANCE = [
  { x: 0, y: 8, w: 60, d: 102 }, // bedroom door, left wall
  { x: 0, y: 122, w: 60, d: 102 }, // bathroom door, left wall
  { x: 8, y: 0, w: 102, d: 60 }, // bedroom door, TV wall
];

function fitsAt(item, pos) {
  const spot = footprint(item, pos);
  return FURNITURE.every((other) => other === item || !overlaps(spot, footprint(other)))
    && DOOR_CLEARANCE.every((zone) => !overlaps(spot, zone));
}

// Tries to move a piece; if it would bump into something, it slides along it.
function tryMove(item, wantedX, wantedY) {
  const snapped = clampToRoom(item, {
    x: Math.round(wantedX / SNAP) * SNAP,
    y: Math.round(wantedY / SNAP) * SNAP,
  });
  const current = layout[item.id];
  const options = [snapped, { x: snapped.x, y: current.y }, { x: current.x, y: snapped.y }];
  const next = options.find((pos) => fitsAt(item, pos));
  if (next) layout[item.id] = next;
}

// ---------- Drawing order ----------
// Pieces further back must be drawn first so nearer ones cover them.

function mustDrawBefore(a, b) {
  const aLeft = a.x - (a.y + a.d);
  const aRight = a.x + a.w - a.y;
  const bLeft = b.x - (b.y + b.d);
  const bRight = b.x + b.w - b.y;
  if (aRight <= bLeft || bRight <= aLeft) return false; // they never cover each other
  return a.x + a.w <= b.x || a.y + a.d <= b.y;
}

function sortForDrawing(entries) {
  const remaining = [...entries];
  const ordered = [];
  while (remaining.length) {
    let index = remaining.findIndex((a) => remaining.every((b) => b === a || !mustDrawBefore(b.box, a.box)));
    if (index === -1) {
      // Fallback (should not happen): nearest-to-the-back first.
      const depth = (e) => e.box.x + e.box.w / 2 + e.box.y + e.box.d / 2;
      index = remaining.reduce((best, e, i) => (depth(e) < depth(remaining[best]) ? i : best), 0);
    }
    ordered.push(remaining.splice(index, 1)[0]);
  }
  return ordered;
}

// ---------- Building the scene ----------

const svg = document.querySelector('#room');
svg.setAttribute('viewBox', '-390 -290 780 740');
const scene = el('g', {}, svg);

drawFloor(scene);
drawWalls(scene);
// Two bedroom doors meet in the back-left corner;
// the bathroom is on the left wall, right after the bedroom door.
drawDoor(scene, 'x', 14, COLORS.doorWood, COLORS.doorFrame);
drawDoor(scene, 'x', 128, COLORS.bathroomDoor, COLORS.bathroomFrame);
drawDoor(scene, 'y', 14, COLORS.doorWood, COLORS.doorFrame);
drawTV(scene);

const furnitureLayer = el('g', {}, scene);
let layout = loadLayout();
let drag = null;

function renderFurniture() {
  const focusedId = document.activeElement?.closest?.('[data-item]')?.dataset.item;
  furnitureLayer.replaceChildren();

  const shadows = el('g', {}, furnitureLayer);
  const entries = FURNITURE.map((item) => ({ item, box: footprint(item) }));
  for (const { item, box: spot } of entries) {
    if (!item.noShadow) floorShadow(shadows, spot);
  }

  for (const { item, box: spot } of sortForDrawing(entries)) {
    const [sx, sy] = iso(spot.x, spot.y);
    const attrs = { transform: `translate(${sx.toFixed(1)} ${sy.toFixed(1)})` };
    if (!item.fixed) {
      const dragging = drag && drag.moved && drag.item === item;
      Object.assign(attrs, {
        class: dragging ? 'movable dragging' : 'movable',
        'data-item': item.id,
        tabindex: 0,
        'aria-label': `${item.label}. Drag it, or use the arrow keys, to move it.`,
      });
    }
    item.draw(el('g', attrs, furnitureLayer));
  }

  if (focusedId) furnitureLayer.querySelector(`[data-item="${focusedId}"]`)?.focus();
}

renderFurniture();

// ---------- Moving furniture with the mouse or a finger ----------

function svgPoint(event) {
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  return point.matrixTransform(svg.getScreenCTM().inverse());
}

svg.addEventListener('pointerdown', (event) => {
  const target = event.target.closest('[data-item]');
  if (!target || event.button !== 0) return;
  const item = FURNITURE.find((f) => f.id === target.dataset.item);
  drag = { item, pointerId: event.pointerId, start: svgPoint(event), startPos: { ...layout[item.id] }, moved: false };
});

window.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const now = svgPoint(event);
  const dx = now.x - drag.start.x;
  const dy = now.y - drag.start.y;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 4) return; // a small wobble is still a click
    drag.moved = true;
  }
  event.preventDefault();
  const delta = screenToFloorDelta(dx, dy);
  tryMove(drag.item, drag.startPos.x + delta.x, drag.startPos.y + delta.y);
  renderFurniture();
});

function endDrag(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const wasMoved = drag.moved;
  drag = null;
  if (wasMoved) {
    saveLayout();
    renderFurniture();
    // A drag should not also count as a click on the fridge or air fryer.
    window.addEventListener('click', swallowClick, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallowClick, { capture: true }), 0);
  }
}

function swallowClick(event) {
  event.stopPropagation();
  event.preventDefault();
}

window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

// ---------- Moving furniture with the keyboard ----------

svg.addEventListener('keydown', (event) => {
  const target = event.target.closest('[data-item]');
  if (!target) return;
  const moves = {
    ArrowRight: [KEY_STEP, 0],
    ArrowLeft: [-KEY_STEP, 0],
    ArrowUp: [0, -KEY_STEP],
    ArrowDown: [0, KEY_STEP],
  };
  const move = moves[event.key];
  if (!move) return;
  event.preventDefault();
  const item = FURNITURE.find((f) => f.id === target.dataset.item);
  const pos = layout[item.id];
  tryMove(item, pos.x + move[0], pos.y + move[1]);
  saveLayout();
  renderFurniture();
});

// ---------- Reset ----------

document.querySelector('#reset-layout')?.addEventListener('click', () => {
  layout = Object.fromEntries(FURNITURE.map((item) => [item.id, { ...item.start }]));
  saveLayout();
  renderFurniture();
});
