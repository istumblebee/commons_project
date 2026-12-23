// Restrooms: who goes, the door, the line outside, and floors.
const test = require('node:test'), assert = require('node:assert');
const { E, build, smallRoom, stackedRooms, Audit, DefaultLayouts } = require('./helpers.js');
const { solidGround, everyoneHome, smooth } = require('./checks.js');

const room = (id, kind, x, y, w, h, side, o) => ({ id, name: id, kind, x: x * 50, y: y * 50, w: w * 50, h: h * 50, rot: 0, side, doorAt: 0.5, stalls: 3, meanSec: 90, ...o });
const withRooms = (...r) => { const L = smallRoom(); L.floors[0].restrooms = r; return L; };
const S = { durationMin: 20, arrivalRates: [6], pRestroom: 0.5 };

// Every step: nobody appears or vanishes away from a door, and everyone who goes in comes out once.
function watch(L, set, seed, each) {
    const sim = new E.Sim(L, set, { seed }), A = new Audit(sim), was = new Map(), ins = new Map(), outs = new Map(); let order = null;
    while (!sim.done) {
        A.step(0.1); if (each) each(sim);
        for (const r of sim.restrooms) for (const a of r.inside) if (was.get(a) !== 'inside') {
            assert.equal(was.get(a), 'door', 'walks in through the door'); ins.set(a, (ins.get(a) || 0) + 1);
            assert.ok(Math.hypot(a.x - r.door.x, a.y - r.door.y) < 0.5);
        }
        for (const a of sim.agents) { if (was.get(a) === 'inside' && a.mode !== 'inside') { assert.equal(a.mode, 'door', 'and out again'); outs.set(a, (outs.get(a) || 0) + 1); } was.set(a, a.mode); }
    }
    A.result = A.summary();
    assert.deepEqual([...ins.keys()].map(a => a.id).sort(), [...outs.keys()].map(a => a.id).sort());
    for (const n of ins.values()) assert.equal(n, 1, 'once per visit');
    for (const r of sim.restrooms) { assert.equal(r.inside.length + r.line.members.length, 0); assert.equal(r.passing, null); }
    const used = sim.restrooms.reduce((n, r) => n + r.used, 0); assert.equal(used, ins.size);
    return { sim, A, used, who: [...ins.keys()] };
}

test('men, women and everyone: the right door, for about the right number of people', () => {
    const { sim, A, used } = watch(withRooms(room('men', 'men', 16.5, 4, 2, 2, 'w'), room('women', 'women', 16.5, 7, 2, 2, 'w'), room('all', 'all', 16.5, 10, 2, 2, 'w')), S, 1);
    solidGround(A); everyoneHome(A); smooth(A);
    const n = sim.stats.entered; assert.ok(Math.abs(used / n - 0.5) < 0.13, `${used} of ${n}`);
    assert.ok(sim.restrooms.every(r => r.used > 0));
    const R = sim.report().restrooms; assert.deepEqual(R.map(r => r.id), ['men', 'women', 'all']);
    for (const r of R) for (const k of ['name', 'kind', 'floor', 'used', 'wait', 'waitMax', 'maxLine']) assert.ok(r[k] != null, k);
});

test('doors on every side, off centre, and on a turned room', () => {
    for (const [side, o] of [['n', { doorAt: 0.1 }], ['e', { doorAt: 1 }], ['s', { doorAt: 0 }], ['w', { rot: 30 }], ['s', { rot: 90 }]]) {
        const { A, used } = watch(withRooms(room('wc', 'all', 1.6, 11, 2, 1.6, side, o)), { ...S, durationMin: 8 }, 2);
        solidGround(A); everyoneHome(A); assert.ok(used > 5, `door ${side} ${JSON.stringify(o)}: ${used}`);
    }
});

test('a line forms outside a busy one, in order; some find it too long', () => {
    let longest = 0;
    const { sim, A } = watch(withRooms(room('wc', 'all', 16.5, 5, 2, 2, 'w', { stalls: 1, meanSec: 100 })), { ...S, arrivalRates: [8], patienceMin: 6 }, 3, s => { longest = Math.max(longest, s.restrooms[0].line.members.length); });
    solidGround(A); everyoneHome(A);
    assert.ok(longest >= 3 && sim.report().restrooms[0].maxLine === longest); assert.ok(sim.report().restrooms[0].wait > 20);
    assert.ok(sim.report().thoughts.some(t => t.text === 'The line for the restroom is long'));
});

test('closed, walled in, wrong kind, or nobody needs to: nobody goes and everyone eats', () => {
    const boxed = withRooms(room('wc', 'all', 16.5, 5, 2, 2, 'w')); boxed.floors[0].walls.push(build.wall('w', 16.1, 4.5, 0.25, 3));
    assert.ok(E.validate(boxed).some(i => i.code === 'restroom-blocked' && i.level === 'warn' && /"wc"/.test(i.msg)));
    const shut = withRooms(room('wc', 'all', 16.5, 5, 2, 2, 'w', { closed: true }));
    for (const [L, set] of [[boxed, S], [shut, S], [withRooms(room('wc', 'all', 16.5, 5, 2, 2, 'w')), { ...S, pRestroom: 0 }], [smallRoom(), S]]) {
        const { A, sim, used } = watch(L, { ...set, durationMin: 8 }, 4);
        solidGround(A); everyoneHome(A); assert.equal(used, 0); assert.ok(sim.stats.fed > 20);
    }
    assert.deepEqual(E.validate(withRooms(room('wc', 'all', 16.5, 5, 2, 2, 'w'))), []);
    const thin = withRooms(room('wc', 'all', 16.5, 5, 2, 2, 'w')); thin.floors[0].walls.push(build.line('l', 0.16, 16.5, 3, 16.5, 9)); // the room's own front wall
    assert.deepEqual(E.validate(thin), []);
});

test('the same floor is preferred; another floor is used when it is the only one, step-free by elevator', () => {
    const wc = (id, x) => room(id, 'all', x, 11.5, 2, 1.6, 'n', { stalls: 6 });
    const both = stackedRooms(2); both.floors[0].restrooms = [wc('down', 5)]; both.floors[1].restrooms = [wc('up', 10)];
    let onFoot = 0, away = 0; const seen = new Set();
    let w = watch(both, { ...S, durationMin: 12 }, 5, s => { for (const a of s.agents) if (a.room && !seen.has(a)) { seen.add(a); a.floor === a.room.floor ? onFoot++ : away++; } });
    solidGround(w.A); everyoneHome(w.A); assert.ok(onFoot > away * 8, `${onFoot} stayed on the floor, ${away} did not`);
    const one = stackedRooms(2); one.floors[1].restrooms = [wc('up', 10)];
    w = watch(one, { ...S, durationMin: 12, pStepFree: 1 }, 6);
    solidGround(w.A); everyoneHome(w.A); assert.ok(w.used > 10); assert.equal(w.sim.connectors.filter(c => c.kind === 'stairs').reduce((n, c) => n + c.up + c.down, 0), 0);
});

test('restrooms do not change who arrives and what they like', () => {
    const first = p => { const s = new E.Sim(smallRoom(), { ...S, pRestroom: p }, { seed: 8 }), out = []; while (s.time < 300) { s.step(0.2); } for (const a of s.agents) out.push([a.id, a.diet, a.speed, a.eatT]); return out; };
    assert.deepEqual(first(0), first(1));
});

test('the real building with half of everyone going', () => {
    const { A, sim, used } = watch(DefaultLayouts.commons(), { durationMin: 15, arrivalRates: [12], pRestroom: 0.5 }, 9);
    solidGround(A); everyoneHome(A); smooth(A); assert.ok(used > 40); assert.ok(sim.restrooms.every(r => r.used > 0));
});
