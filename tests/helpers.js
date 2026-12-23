// Shared by the Node tests: small layouts, and an auditor that watches every step.
const { DiningEngine } = require('../web/js/engine.js');
const { DefaultLayouts } = require('../web/js/default-layout.js');

const hyp = Math.hypot;
const SEATED = new Set(['eating', 'lingering']);

// ---------------------------------------------------------------- tiny layouts
// Everything here is drawn at 50 px per metre; arguments are in METRES.
const PPM = 50, m = v => v * PPM;
const rect = (x, y, w, h) => ({ x: m(x), y: m(y), w: m(w), h: m(h), rot: 0 });
const build = {
    floor: (id, w, h, o) => ({ id, name: id, width: m(w), height: m(h), pxPerMeter: PPM, image: { src: '', opacity: 1, visible: false },
        walls: [], stations: [], tables: [], entrances: [], exits: [], ...o }),
    wall: (id, x, y, w, h) => ({ id, kind: 'rect', ...rect(x, y, w, h) }),
    line: (id, thick, ...xy) => ({ id, kind: 'line', thick: m(thick), pts: xy.reduce((a, v, i) => (i % 2 ? a[a.length - 1].y = m(v) : a.push({ x: m(v), y: 0 }), a), []) }),
    table: (id, x, y, w, h, seats, o) => ({ id, ...rect(x, y, w, h), shape: 'rect', seats: seats || 0, sides: 'nesw', ...o }),
    door: (id, x, y, weight) => ({ id, name: id, x: m(x), y: m(y), weight: weight == null ? 1 : weight }),
    dish: (name, veg, o) => ({ name, veg: veg || 'vegan', gf: true, halal: true, pop: 1, ...o }),
    station: (id, kind, x, y, w, h, queue, o) => ({ id, name: id, color: '#888', kind, ...rect(x, y, w, h), servers: 1, serviceMean: 20, serviceSd: 4,
        closed: false, queue: queue.map(([a, b]) => ({ x: m(a), y: m(b) })), menu: kind === 'dish' ? [] : [build.dish('Food')], ...o }),
    connector: (id, kind, lower, upper, o) => ({ id, kind, name: id, dir: 'both', travelSec: 0, capacity: 6,
        ends: [lower, upper].map(([floor, x, y, w, h, side]) => ({ floor, ...rect(x, y, w, h), side })), ...o }),
    layout: (floors, connectors) => ({ version: 3, floors, connectors: connectors || [] })
};
// one plain room: door on the left, food at the top, dish return at the bottom, tables between
function smallRoom(o) {
    o = o || {};
    const tables = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) tables.push(build.table(`t${r}${c}`, 5 + c * 3.2, 5 + r * 2.4, 1.2, 0.8, 4));
    return build.layout([build.floor('ground', 20, 14, {
        walls: o.walls || [], tables,
        stations: [
            build.station('hot', 'food', 6, 0.4, 5, 0.8, [[7, 2.3], [14, 2.3]], { servers: 2, serviceMean: 25 }),
            build.station('dish', 'dish', 9, 12.8, 3, 0.8, [[10, 11.9], [16, 11.9]], { servers: 2, serviceMean: 6, serviceSd: 2 })
        ],
        entrances: [build.door('in', 1, 5)], exits: [build.door('out', 1, 9)]
    })]);
}
// `n` identical upper floors joined by stairs and (optionally) an elevator; food downstairs, seats upstairs
function stackedRooms(n, o) {
    o = Object.assign({ elevator: true, stairDir: 'both', stairW: 1.8 }, o);
    const floors = [], cons = [];
    for (let i = 0; i < n; i++) {
        const f = build.floor('f' + i, 20, 14);
        if (i === 0) {
            f.stations.push(build.station('hot', 'food', 6, 0.4, 5, 0.8, [[7, 2.3], [14, 2.3]], { servers: 3, serviceMean: 20 }));
            f.entrances.push(build.door('in', 1, 5)); f.exits.push(build.door('out', 1, 9));
        }
        if (i > 0 || n === 1) for (let c = 0; c < 6; c++) f.tables.push(build.table(`t${i}${c}`, 3 + (c % 3) * 3.2, 7 + Math.floor(c / 3) * 2.6, 1.2, 0.8, 4));
        if (i === n - 1) f.stations.push(build.station('dish', 'dish', 5, 0.4, 3, 0.8, [[6, 2.2], [11, 2.2]], { servers: 2, serviceMean: 6, serviceSd: 2 }));
        floors.push(f);
    }
    for (let i = 0; i + 1 < n; i++) {
        // odd and even flights sit side by side so that they never overlap on a floor
        const y = i % 2 ? 9.5 : 4.5;
        cons.push(build.connector('stairs' + i, 'stairs', ['f' + i, 14, y, 4, o.stairW, 'w'], ['f' + (i + 1), 14, y, 4, o.stairW, 'w'], { dir: o.stairDir }));
        if (o.elevator) cons.push(build.connector('lift' + i, 'elevator', ['f' + i, 17.8, i % 2 ? 12 : 1, 1.6, 1.6, 'w'], ['f' + (i + 1), 17.8, i % 2 ? 12 : 1, 1.6, 1.6, 'w']));
    }
    return build.layout(floors, cons);
}

// ------------------------------------------------------------- exact obstacles
// Not the engine's grid: true signed distances to every wall, counter and table.
class Solid {
    constructor(layout) {
        const E = DiningEngine;
        this.floors = layout.floors.map(f => {
            const k = 1 / f.pxPerMeter, items = [];
            const box = (o, what) => { const b = E.boxOf(o, f.pxPerMeter); items.push({ what, r: hyp(b.hw, b.hh), cx: b.cx, cy: b.cy, sd: (x, y) => E.sdBox(b, x, y) }); };
            for (const w of f.walls || []) {
                if (w.kind !== 'line') { box(w, w.id); continue; }
                const half = (w.thick || 12) / 2 * k;
                for (let i = 1; i < w.pts.length; i++) {
                    const ax = w.pts[i - 1].x * k, ay = w.pts[i - 1].y * k, dx = w.pts[i].x * k - ax, dy = w.pts[i].y * k - ay, l2 = dx * dx + dy * dy || 1;
                    items.push({ what: w.id, r: Math.sqrt(l2) / 2 + half, cx: ax + dx / 2, cy: ay + dy / 2, sd: (x, y) => {
                        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)); return hyp(x - ax - dx * t, y - ay - dy * t) - half; } });
                }
            }
            for (const s of f.stations || []) box(s, s.id);
            for (const t of f.tables || []) {
                if (t.shape !== 'round') { box(t, t.id); continue; }
                const b = E.boxOf(t, f.pxPerMeter), R = Math.min(b.hw, b.hh);
                items.push({ what: t.id, r: R, cx: b.cx, cy: b.cy, sd: (x, y) => hyp(x - b.cx, y - b.cy) - R });
            }
            for (const c of layout.connectors || []) for (const e of c.ends) if (e.floor === f.id) box({ ...e, rot: 0 }, c.id);
            const cols = Math.ceil(f.width * k) + 1, rows = Math.ceil(f.height * k) + 1, cells = new Array(cols * rows);
            for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
                cells[r * cols + c] = items.filter(o => hyp(o.cx - c - 0.5, o.cy - r - 0.5) < o.r + 1.4 && o.sd(c + 0.5, r + 0.5) < 1.3);
            return { cols, cells };
        });
    }
    // distance to the nearest solid thing (capped at 0.5) and what it is
    at(floor, x, y) {
        const f = this.floors[floor], list = f.cells[Math.floor(y) * f.cols + Math.floor(x)];
        let d = 0.5, what = 'off the plan';
        if (!list) return { d: -1, what };
        for (const o of list) { const v = o.sd(x, y); if (v < d) { d = v; what = o.what; } }
        return { d, what };
    }
}

// --------------------------------------------------------------------- auditor
class Audit {
    constructor(sim, o) {
        this.sim = sim; this.o = o || {};
        this.solid = new Solid(sim.layout);
        this.clean = new DiningEngine.World(sim.layout);      // same map, nobody in it
        this.prev = new Map(); this.gone = new Set();
        this.m = {
            steps: 0, walkSec: 0, walkM: 0, minClear: 1, inside: 0, tight: 0, crossed: 0, teleports: 0, fast: 0, maxStep: 0,
            reversals: 0, turns: 0, stops: 0, stuckSec: 0, longestStuck: 0, frozen: 0,
            overlapSec: 0, deepSec: 0, minPair: 9, seatedOverlapSec: 0, lineSwap: 0, lineTight: 0, lineOff: 0, lineOffMax: 0, lineHopeless: 0, linesTouch: 0, cutThrough: 0,
            idleSec: 0, needSec: 0, onSeatSec: 0, trips: 0, detour: 0, detourMax: 0, long: 0, leaks: 0, together: 0, parties: 0, stairTight: 0, floorJump: 0, liftOver: 0, spin: 0, slideSteps: 0, slideClear: 1, doorSteps: 0
        };
        this.byKind = {}; this.examples = {}; this.det = [];
        this.seatTable = new Map();
    }
    hit(key, a, extra) {
        const e = this.examples[key] || (this.examples[key] = []);
        if (e.length < (this.o.examples || 6)) e.push(`t=${this.sim.time.toFixed(1)} ${a ? `#${a.id} ${a.state}/${a.mode} f${a.floor} (${a.x.toFixed(2)},${a.y.toFixed(2)})` : ''} ${extra || ''}`);
    }
    tally(group, key, n) { const g = this.byKind[group] || (this.byKind[group] = {}); g[key] = (g[key] || 0) + n; }

    invariants() { // nothing leaked, nothing double-booked
        const S = this.sim, bad = (why, a) => { this.m.leaks++; this.hit('leaks', a, why); };
        const alive = new Set(S.agents);
        for (const s of S.seats) if (s.who) { if (!alive.has(s.who)) bad('seat held by someone who left', s.who); else if (s.who.seat !== s) bad('seat holder does not know it', s.who); }
        const inLine = new Map();
        const lines = [...S.stations.map(s => [s.line, s]), ...S.connectors.flatMap(c => (c.lines || []).map(l => [l, c])), ...S.restrooms.map(r => [r.line, r])];
        for (const [l, owner] of lines) for (const a of l.members) {
            if (inLine.has(a)) bad('in two lines', a); inLine.set(a, l);
            if (!alive.has(a)) bad(`ghost in line at ${owner.id}`, a); else if (a.line !== l) bad('line member does not know it', a);
        }
        for (const s of S.stations) for (const p of [...s.spots, ...(s.extra || [])]) if (p.who) {
            if (!alive.has(p.who)) bad(`ghost at counter ${s.id}`, p.who); else if (p.who.spot !== p) bad('spot holder does not know it', p.who);
            if (p.who.state !== 'serving' && p.who.state !== 'toCounter') bad('spot held but not being served', p.who);
        }
        // walk-along counters: one after another, always forwards
        for (const s of S.stations) if (s.track) {
            if (s.walkers.length > s.spots.length) bad(`${s.walkers.length} people along ${s.id}`);
            if (s.walkers.length !== s.spots.filter(p => p.who).length) bad(`places and people along ${s.id} differ`);
            s.walkers.forEach((a, i) => {
                if (!alive.has(a)) bad(`ghost along ${s.id}`, a);
                if (a.stn !== s || (a.state !== 'serving' && a.state !== 'toCounter')) bad(`not really along ${s.id}`, a);
                const w = i && s.walkers[i - 1]; if (a.along && w && (!w.along || w.along.u - a.along.u < 0.55)) bad(`too close to the person ahead along ${s.id}`, a);
            });
        }
        // restrooms: everyone inside is known to be inside, once, and never more than fit
        const inRoom = new Map();
        for (const r of S.restrooms) {
            if (r.inside.length > r.stalls) bad(`${r.inside.length} in ${r.id}, room for ${r.stalls}`);
            for (const a of [...r.inside, ...(r.passing ? [r.passing] : [])]) { if (inRoom.has(a) || !alive.has(a)) bad(`ghost in ${r.id}`, a); inRoom.set(a, r); if (r.kind !== 'all' && r.kind !== a.wcKind) bad(`wrong door ${r.id}`, a); }
        }
        const sliding = new Set(S.sliders.flat());
        const riding = new Set();
        for (const c of S.connectors) {
            for (const q of c.laneQ || []) for (const a of q) riding.add(a);
            if (c.car) { for (const a of c.car.riders) riding.add(a); if (c.car.riders.length > c.capacity) { this.m.liftOver++; this.hit('liftOver', null, c.id); } }
        }
        for (const a of S.agents) {
            if (!isFinite(a.x + a.y + a.vx + a.vy + a.hx + a.hy)) bad('position is not a number', a);
            if (a.seat && a.seat.who !== a) bad('thinks it has a seat', a);
            if (SEATED.has(a.state) && !a.seat) bad('eating without a seat', a);
            if (a.line && inLine.get(a) !== a.line) bad('thinks it is in line', a);
            if ((a.mode === 'line' || a.mode === 'lift') && !a.line) bad('waiting in no line', a);
            if (a.mode === 'ride' && !riding.has(a)) bad('riding nothing', a);
            if ((a.mode === 'slide') !== sliding.has(a) || (a.mode === 'slide' && a.slide.seat.who !== a)) bad('sliding nowhere', a);
            if ((a.mode === 'inside' || a.mode === 'door') && (a.state !== 'restroom' || inRoom.get(a) !== a.room)) bad('in no restroom', a);
            if (a.state === 'gettingUp' && a.mode !== 'slide') bad('getting up from nothing', a);
            if ((a.state === 'serving' || a.state === 'toCounter') && (!a.spot || a.spot.who !== a)) bad('served at no counter', a);
            if (a.state === 'leaving' && a.seat) bad('leaving with a seat', a);
        }
        if (S.stats.entered !== S.stats.left + S.agents.length) bad(`entered ${S.stats.entered} != left ${S.stats.left} + inside ${S.agents.length}`);
    }

    step(dt) {
        const S = this.sim, M = this.m, P = this.prev;
        S.step(dt);
        M.steps++;
        this.invariants();
        const foot = [];
        for (const a of S.agents) {
            let p = P.get(a);
            const seated = SEATED.has(a.state), wants = a.mode === 'walk' && !seated && a.state !== 'looking' && a.state !== 'deciding' && a.state !== 'serving' && !(a.state === 'waitSeat' && !a.path);
            if (!p) { p = { x: a.x, y: a.y, floor: a.floor, state: a.state, mode: a.mode, ax: a.x, ay: a.y, at: S.time, sx: a.x, sy: a.y, st: S.time, stuck: 0, dir: null, moving: false, dest: null, len: 0 }; P.set(a, p); }
            const jump = hyp(a.x - p.x, a.y - p.y), move = `${p.state}/${p.mode}>${a.state}/${a.mode}`;
            if (a.floor === p.floor) {
                if (jump > M.maxStep) M.maxStep = jump;
                const cap = Math.max(a.speed, 0.6) * dt;
                if (jump > cap * 2 + 0.02) { M.teleports++; this.tally('teleports', move, 1); this.hit('teleports', a, `jump ${jump.toFixed(2)} m, ${move}`); }
                else if (jump > cap * 1.35 + 0.01) { M.fast++; this.tally('fast', move, 1); this.hit('fast', a, `${(jump / dt).toFixed(2)} m/s, ${move}`); }
            } else if (jump > 1.0) { M.floorJump++; this.hit('floorJump', a, `${jump.toFixed(2)} m`); }
            if (a.mode === 'door') { // only ever in the doorway
                const r = a.room, dx = a.x - r.door.x, dy = a.y - r.door.y, u = dx * r.n[0] + dy * r.n[1], v = Math.abs(dx * r.t[0] + dy * r.t[1]);
                M.doorSteps++; if (u < -0.45 || u > 1 || v > (u < 0.2 ? 0.12 : 0.6)) { M.inside++; this.hit('inside', a, `beside the door of ${r.id}`); }
            }
            if (a.mode !== 'ride' && a.mode !== 'inside' && a.mode !== 'door') {
                // ---- walls and furniture
                const c = this.solid.at(a.floor, a.x, a.y);
                if (c.d < M.minClear) { M.minClear = c.d; this.worst = `t=${S.time.toFixed(1)} #${a.id} ${a.state} at ${c.what} f${a.floor} (${a.x.toFixed(2)},${a.y.toFixed(2)})`; }
                if (c.d < 0.005) { M.inside++; this.hit('inside', a, c.what); }
                if (c.d < 0.14) { M.tight++; this.tally('tight', c.what + ' ' + a.state, 1); }
                if (a.floor === p.floor && p.mode !== 'ride' && p.mode !== 'door' && jump > 0.02) for (let q = 1, n = Math.ceil(jump / 0.03); q < n; q++)
                    if (this.solid.at(a.floor, p.x + (a.x - p.x) * q / n, p.y + (a.y - p.y) * q / n).d < 0) { M.crossed++; this.hit('crossed', a, move); break; }
                if (a.mode === 'slide') { M.slideSteps++; if (c.d < M.slideClear) M.slideClear = c.d; } else if (!seated) foot.push(a);
            }
            if (wants) {
                const v = jump / dt;
                M.walkSec += dt; M.walkM += jump;
                // ---- hesitation and jitter, on a 0.5 s scale
                if (S.time - p.st >= 0.5 - 1e-6) {
                    const dx = a.x - p.sx, dy = a.y - p.sy, l = hyp(dx, dy);
                    if (l > 0.06) {
                        if (p.dir) {
                            const cos = (dx * p.dir[0] + dy * p.dir[1]) / l, ang = Math.acos(Math.max(-1, Math.min(1, cos)));
                            M.turns += ang;
                            if (cos < -0.5) { M.reversals++; this.tally('reversals', a.state, 1); this.hit('reversals', a); }
                        }
                        p.dir = [dx / l, dy / l];
                    }
                    p.sx = a.x; p.sy = a.y; p.st = S.time;
                }
                if (v < 0.08) { if (p.moving) { p.moving = false; M.stops++; this.tally('stops', a.state, 1); } } else if (v > 0.45) p.moving = true;
                // ---- stuck: less than 0.25 m of progress in 4 s
                if (hyp(a.x - p.ax, a.y - p.ay) > 0.25) { p.ax = a.x; p.ay = a.y; p.at = S.time; p.stuck = 0; }
                else if (S.time - p.at > 4) {
                    M.stuckSec += dt; this.tally('stuck', a.state, dt);
                    const T = S.time - p.at; if (T > M.longestStuck) { M.longestStuck = T; this.longest = `t=${S.time.toFixed(1)} #${a.id} ${a.state} f${a.floor} (${a.x.toFixed(2)},${a.y.toFixed(2)}) lost=${a.lost} stn=${a.stn && a.stn.id}`; }
                    if (T > 30 && !p.stuck) { p.stuck = 1; M.frozen++; this.hit('frozen', a, `lost=${a.lost} stn=${a.stn && a.stn.id}`); }
                }
                if (v > 0.2) { // body facing the way it moves
                    const f = (a.hx * (a.x - p.x) + a.hy * (a.y - p.y)) / jump; if (f < -0.3) M.spin += dt;
                }
            } else { p.ax = a.x; p.ay = a.y; p.at = S.time; p.sx = a.x; p.sy = a.y; p.st = S.time; p.dir = null; p.moving = false; p.stuck = 0; }
            // ---- detours: one trip = same goal, same floor, on foot
            const goal = a.mode === 'walk' && !a.via && (a.state === 'toSeat' || a.state === 'leaving' || a.state === 'browsing') ? a.dest : null;
            if (p.dest && (p.dest !== goal || a.floor !== p.df)) {
                if (hyp(p.x - p.dest.x, p.y - p.dest.y) < 1.3 && p.df === p.dest.floor) {
                    const w = DiningEngine.findPath(this.clean.floors[p.df].grid, p.dx, p.dy, p.x, p.y);
                    if (w) { let L = 0, x = p.dx, y = p.dy; for (const q of w) { L += hyp(q.x - x, q.y - y); x = q.x; y = q.y; }
                        if (L > 3) { const r = p.len / L; M.trips++; M.detour += r; this.det.push(r); if (r > M.detourMax) M.detourMax = r; if (r > 1.6) { M.long++; this.hit('long', a, `${p.len.toFixed(1)} m walked, ${L.toFixed(1)} m needed, ${p.state}`); } } }
                }
                p.dest = null;
            }
            if (goal && !p.dest && goal.floor === a.floor) { p.dest = goal; p.df = a.floor; p.dx = a.x; p.dy = a.y; p.len = 0; } else if (p.dest) p.len += jump;
            // ---- friends together
            if (a.state === 'eating' && p.state !== 'eating' && a.course === 'meal') {
                const seen = this.seatTable.get(a.party) || []; seen.push(a.seat.table); this.seatTable.set(a.party, seen);
            }
            p.x = a.x; p.y = a.y; p.floor = a.floor; p.state = a.state; p.mode = a.mode;
        }
        for (const a of P.keys()) if (a.state === 'gone') P.delete(a);
        // ---- people in people
        foot.sort((a, b) => a.floor - b.floor || a.x - b.x);
        for (let i = 0; i < foot.length; i++) for (let j = i + 1; j < foot.length; j++) {
            const a = foot[i], b = foot[j];
            if (b.floor !== a.floor || b.x - a.x > 0.3) break;
            const d = hyp(a.x - b.x, a.y - b.y);
            if (d >= 0.3) continue;
            M.overlapSec += dt; if (d < M.minPair) M.minPair = d;
            const k = [a.state + '/' + a.mode, b.state + '/' + b.mode].sort().join(' + ');
            this.tally('overlap', k, dt);
            if (d < 0.2) { M.deepSec += dt; this.tally('deep', k, dt); this.hit('deep', a, `${d.toFixed(2)} m from #${b.id} ${b.state}/${b.mode}`); }
        }
        this.lines(dt, foot);
        // ---- standing on somebody's chair
        if (M.steps % 5 === 0) for (const s of S.seats) if (s.who && SEATED.has(s.who.state)) for (const a of foot) if (a.floor === s.floor && hyp(a.x - s.x, a.y - s.y) < 0.25) {
            M.onSeatSec += dt * 5; this.tally('onSeat', a.state, dt * 5); }
    }

    lines(dt, foot) {
        const S = this.sim, M = this.m, all = [];
        for (const s of S.stations) all.push([s.line, s, s.floor]);
        for (const c of S.connectors) (c.lines || []).forEach((l, k) => c.kind === 'elevator' && all.push([l, c, c.ends[k].floor]));
        for (const r of S.restrooms) all.push([r.line, r, r.floor]);
        const seg = [];
        for (const [l, owner, floor] of all) {
            const Q = l.members;
            for (let i = 0; i < Q.length; i++) {
                const a = Q[i], p = l.at(a.lineS), off = hyp(p.x - a.x, p.y - a.y);
                if (off > M.lineOffMax) M.lineOffMax = off;
                if (off > 0.5 && this.sim.time - (a.line === l && a.joinT || 0) > 2) { M.lineOff += dt; this.hit('lineOff', a, `${off.toFixed(2)} m from place at ${owner.id}`); }
                if (!i) continue;
                const b = Q[i - 1];
                if (a.lineS < b.lineS - 1e-6) { M.lineSwap++; this.hit('lineSwap', a, owner.id); }
                if (a.lineS - b.lineS < 0.4) M.lineTight += dt;
                if (hyp(a.x - b.x, a.y - b.y) < 1) seg.push({ a, b, floor, owner });
            }
            if (owner.spots && !owner.track && owner.open && Q.length) {
                const free = owner.spots.filter(p => !p.who || p.who.state === 'toCounter').length;
                M.idleSec += Math.min(free, Q.length + owner.spots.filter(p => p.who && p.who.state === 'toCounter').length) * dt; M.needSec += owner.spots.length * dt;
            }
        }
        // two lines on top of each other
        for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) {
            const p = seg[i], q = seg[j];
            if (p.owner === q.owner || p.floor !== q.floor) continue;
            if (hyp(p.a.x - q.a.x, p.a.y - q.a.y) < 0.42) { M.linesTouch += dt; this.tally('linesTouch', [p.owner.id, q.owner.id].sort().join('+'), dt); }
        }
        // walkers slipping between two people in line
        const was = this.was || new Map(), now = new Map();
        for (const a of foot) if (a.mode === 'walk') {
            const w = was.get(a); now.set(a, { x: a.x, y: a.y, floor: a.floor });
            if (!w || w.floor !== a.floor) continue;
            for (const s of seg) if (s.floor === a.floor && s.a !== a && s.b !== a && Math.abs(s.a.x - a.x) < 1.2 && Math.abs(s.a.y - a.y) < 1.2) {
                const cr = (px, py) => (s.b.x - s.a.x) * (py - s.a.y) - (s.b.y - s.a.y) * (px - s.a.x);
                const c1 = cr(w.x, w.y), c2 = cr(a.x, a.y);
                if (c1 * c2 >= 0) continue;
                const t = c1 / (c1 - c2), ix = w.x + (a.x - w.x) * t, iy = w.y + (a.y - w.y) * t, L = hyp(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
                const u = ((ix - s.a.x) * (s.b.x - s.a.x) + (iy - s.a.y) * (s.b.y - s.a.y)) / L / L;
                if (u > 0 && u < 1) { M.cutThrough++; this.tally('cutThrough', `${s.owner.id} by ${a.state}`, 1); }
            }
        }
        this.was = now;
    }
    run(dt, until) { while (!this.sim.done && this.sim.time < (until || Infinity)) this.step(dt); return this.summary(); }
    summary() {
        const M = this.m, hours = M.walkSec / 3600 || 1, mins = M.walkSec / 60 || 1;
        let par = 0, tog = 0;
        for (const [p, t] of this.seatTable) if (t.length > 1) { par++; if (t.every(x => x === t[0])) tog++; }
        this.det.sort((a, b) => a - b);
        const r = v => +v.toFixed(3);
        return {
            people: this.sim.stats.entered, walkMin: r(mins), minClear: r(M.minClear), insideSolid: M.inside, tightSteps: M.tight, crossedSolid: M.crossed, teleports: M.teleports, tooFast: M.fast,
            reversalsPerMin: r(M.reversals / mins), degPerM: r(M.turns * 57.3 / (M.walkM || 1)), stopsPerMin: r(M.stops / mins), stuckPct: r(M.stuckSec / (M.walkSec || 1) * 100), longestStuck: r(M.longestStuck), frozen: M.frozen,
            overlapSecPerHour: r(M.overlapSec / hours), deepSecPerHour: r(M.deepSec / hours), minPair: r(M.minPair), backwardsPct: r(M.spin / (M.walkSec || 1) * 100),
            lineSwaps: M.lineSwap, lineTightSec: r(M.lineTight), lineOffSec: r(M.lineOff), linesTouchSec: r(M.linesTouch), cutThrough: M.cutThrough, idlePct: r(M.idleSec / (M.needSec || 1) * 100),
            onSeatSec: r(M.onSeatSec), trips: M.trips, detour: r(M.detour / (M.trips || 1)), detour95: r(this.det[Math.floor(this.det.length * 0.95)] || 0), detourMax: r(M.detourMax), longTrips: M.long,
            together: par ? r(tog / par) : 1, floorJump: M.floorJump, liftOver: M.liftOver, leaks: M.leaks, slideClear: r(M.slideClear), slideSteps: M.slideSteps, doorSteps: M.doorSteps, forced: this.sim.stats.forced
        };
    }
}
const audit = (layout, settings, o) => { const A = new Audit(new DiningEngine.Sim(layout, settings, { seed: (o && o.seed) || 1 }), o); A.result = A.run((o && o.dt) || 0.1, o && o.until); return A; };

module.exports = { E: DiningEngine, DefaultLayouts, build, smallRoom, stackedRooms, Solid, Audit, audit };
