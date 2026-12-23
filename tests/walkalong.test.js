// Salad bars: people start at one end, move along in single file and leave at the other.
const test = require('node:test'), assert = require('node:assert');
const { E, build, Audit, DefaultLayouts } = require('./helpers.js');
const { solidGround, everyoneHome, smooth } = require('./checks.js');

// a hall with one salad bar in the middle of the floor; the line starts before one of its ends
function saladRoom(o) {
    o = Object.assign({ x: 9, y: 4, w: 6, h: 0.9, q: [[8.2, 5.4], [8.2, 14]], mean: 50, sd: 15 }, o);
    const tables = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) tables.push(build.table(`t${r}${c}`, 12 + c * 3.4, 8.5 + r * 2.4, 2, 0.8, 6));
    const bar = build.station('bar', 'food', o.x, o.y, o.w, o.h, o.q, { style: 'walkalong', servers: 7, serviceMean: o.mean, serviceSd: o.sd, ...o.station });
    return build.layout([build.floor('ground', 28, 18, { tables, walls: o.walls || [], stations: [bar,
        build.station('dish', 'dish', 14, 16.9, 3, 0.8, [[15, 16], [22, 16]], { servers: 3, serviceMean: 4, serviceSd: 1 })],
    entrances: [build.door('in', 1, 9)], exits: [build.door('out', 1, 15)] })]);
}
const RUSH = { durationMin: 20, arrivalRates: [6, 9], pRestroom: 0, patienceMin: 30 };
const codes = L => E.validate(L).map(i => i.code);

// Watch every step: the order never changes, nobody goes backwards, all start at one end and leave past the other.
function watch(L, set, seed, dt, during) {
    const sim = new E.Sim(L, set, { seed }), A = new Audit(sim), bars = sim.stations.filter(s => s.track), was = new Map(), order = new Map(bars.map(s => [s, []]));
    const at = (s, a) => { const t = s.track; return [(a.x - t.x) * t.tx + (a.y - t.y) * t.ty, -(a.x - t.x) * t.fx - (a.y - t.y) * t.fy]; };
    let done = 0, facing = 0, seen = 0, pauses = 0;
    while (!sim.done) {
        if (during) during(sim);
        A.step(dt || 0.1);
        for (const s of bars) {
            const W = s.walkers.filter(a => a.along), old = order.get(s);
            const kept = old.filter(a => W.includes(a));
            assert.deepEqual(W.slice(0, kept.length).map(a => a.id), kept.map(a => a.id), 'same order as before');
            assert.deepEqual(old.slice(old.length - kept.length).map(a => a.id), kept.map(a => a.id), 'only ever the one in front leaves');
            for (const a of W) {
                const [u, out] = at(s, a), w = was.get(a); seen++;
                if (!w) assert.ok(u < 0.65, `#${a.id} started ${u.toFixed(2)} m along ${s.id}`);
                else { assert.ok(a.along.u >= w.u - 1e-9 && u >= w.real - (s.track.L < 0.1 ? 0.2 : 0.03), `#${a.id} went backwards: ${w.u.toFixed(3)} to ${a.along.u.toFixed(3)}, really ${w.real.toFixed(3)} to ${u.toFixed(3)}, ${out.toFixed(2)} m out`); if (a.along.u === w.u) pauses++; }
                assert.ok(Math.abs(out) < 0.6, `#${a.id} strayed ${out.toFixed(2)} m from the counter`);
                if (a.hx * s.track.fx + a.hy * s.track.fy > 0.6) facing++;
                was.set(a, { u: a.along.u, real: u, s, max: 0 });
            }
            order.set(s, W);
        }
        for (const [a, w] of was) if (!a.along) { // finished: at the far end, and never back among the others straight away
            if (!w.left) { w.left = sim.time; done++; assert.ok(w.u > w.s.track.L - 0.12 && w.real > w.s.track.L - 0.25, `#${a.id} left ${(w.s.track.L - w.real).toFixed(2)} m before the end`); }
            if (sim.time - w.left < 8 && a.floor === w.s.floor) w.max = Math.max(w.max, at(w.s, a)[0]);
            else { if (w.s.track.past && !w.ok) { w.ok = 1; assert.ok(w.max > w.s.track.L + 0.12, `#${a.id} never stepped past the end`); } was.delete(a); }
        }
    }
    A.result = A.summary();
    for (const s of bars) assert.equal(s.walkers.length, 0);
    return { A, sim, done, facing: facing / seen, pauses: pauses / seen };
}

test('single file from the start to the far end', () => {
    const { A, sim, done, facing, pauses } = watch(saladRoom(), RUSH, 1);
    solidGround(A); everyoneHome(A); smooth(A);
    assert.ok(done > 80, `${done} served`); assert.ok(facing > 0.95, `facing the counter ${facing}`); assert.ok(pauses > 0.3 && pauses < 0.95);
    const r = sim.report().stations[0];
    assert.equal(r.style, 'walkalong'); assert.equal(r.servers, sim.stations[0].spots.length);
    assert.ok(r.servers >= 9 && r.servers <= 11); assert.ok(r.util > 0.3 && r.util <= 1);
    assert.equal(sim.report().stations[1].style, 'counter');
});

const along = (w, h, rot, end) => { // a turned counter with the line before the end people start from
    const c = [14, 5], a = rot * Math.PI / 180, wide = w >= h, p = (u, v) => { const [x, y] = wide ? [u, v] : [v, u]; return [c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a)]; };
    const H = Math.max(w, h) / 2, D = Math.min(w, h) / 2, s = end;
    return { x: c[0] - w / 2, y: c[1] - h / 2, w, h, q: [p(s * (H + 0.6), D + 0.7), p(s * (H + 0.8), D + 2.5)], station: { rot } };
};
for (const [name, o] of Object.entries({ 'turned 90 degrees': along(3.2, 0.8, 90, 1), 'tall, not turned': along(0.8, 4, 0, -1), 'turned 30 degrees': along(4, 0.8, 30, -1), 'turned 200 degrees, other end': along(4, 0.8, 200, 1) }))
    test(`a counter that is ${name}`, () => {
        const L = saladRoom(o), { A, sim } = watch(L, { ...RUSH, durationMin: 8 }, 2), s = sim.stations[0];
        solidGround(A); everyoneHome(A);
        assert.ok(s.track.L > 2.5 && Math.hypot(s.front.x - s.track.x, s.front.y - s.track.y) < 1.8, 'starts at the end nearest the line');
    });

test('startEnd: left and right as seen by someone facing the counter', () => {
    const start = (startEnd, extra) => new E.World(saladRoom({ station: { startEnd }, ...extra })).stations[0].track;
    // people stand south of it and look north: left is west
    assert.ok(start('left').x < 10 && start('right').x > 14 && start('auto').x < 10);
    assert.ok(start('left').tx > 0.99 && start('right').tx < -0.99);
    const north = { y: 6, q: [[8.2, 5.4], [8.2, 1]] }; // now they look south: left is east
    assert.ok(start('left', north).x > 14 && start('right', north).x < 10 && start('auto', north).startEnd === 'right');
});

test('short counters: two people, one person, less than one', () => {
    for (const [w, fit] of [[1.3, 2], [0.7, 1], [0.35, 1]]) {
        const L = saladRoom({ w, q: [[8.4, 5.8], [8.4, 14]], mean: 15, sd: 4 }), { A, sim, done } = watch(L, { ...RUSH, durationMin: 6 }, 3);
        solidGround(A); everyoneHome(A);
        assert.equal(sim.stations[0].spots.length, fit); assert.ok(done > 10);
        assert.deepEqual(codes(L), ['walk-short']);
    }
});

test('validate() on walk-along counters', () => {
    const msg = (o, code) => { const i = E.validate(saladRoom(o)).find(q => q.code === code); assert.ok(i, `${code} not in ${codes(saladRoom(o))}`); assert.match(i.msg, /"bar"/); assert.doesNotMatch(i.msg, /undefined|NaN/); return i; };
    assert.deepEqual(codes(saladRoom()), [], 'servers do not matter');
    const wall = [build.wall('w', 8.9, 4.9, 1.1, 0.5)];
    assert.match(msg({ walls: wall, q: [[8.2, 6.2], [8.2, 14]] }, 'walk-start-blocked').msg, /left end.*They start \d+ feet \(\d(\.\d)? m\) further along/);
    msg({ walls: [build.wall('w', 13, 4.9, 2, 0.6)] }, 'walk-end-blocked');
    msg({ walls: [build.wall('w', 15.1, 3, 0.2, 3), build.wall('v', 10.5, 5.75, 4.8, 0.2)] }, 'walk-dead-end');
    msg({ q: [[14.5, 5.6], [20, 5.6]], station: { startEnd: 'left' } }, 'walk-line-far');
    msg({ walls: [build.wall('w', 8.9, 4.9, 6.2, 0.35), build.wall('v', 8.9, 3.1, 6.2, 0.9)], q: [[8.2, 6.4], [8.2, 14]] }, 'walk-no-room');
});

test('something in the way at the start, a dead end, no room at all: it still works', () => {
    for (const o of [{ walls: [build.wall('w', 8.9, 4.9, 1.1, 0.5)], q: [[8.2, 6.2], [8.2, 14]] },
        { walls: [build.wall('w', 15.1, 3, 0.2, 3), build.wall('v', 10.5, 5.75, 4.8, 0.2)] },
        { walls: [build.wall('w', 8.9, 4.9, 6.2, 0.35), build.wall('v', 8.9, 3.1, 6.2, 0.9)], q: [[8.2, 6.4], [8.2, 14]] }]) {
        const { A, done } = watch(saladRoom(o), { ...RUSH, durationMin: 8, arrivalRates: [4] }, 4);
        solidGround(A); everyoneHome(A); assert.ok(done > 8);
    }
});

test('expected waits match real ones, and one person alone takes serviceMean', () => {
    for (const [w, mean, sd] of [[10.5, 90, 30], [5, 50, 15], [0.7, 20, 5]]) {
        const go = (set, each) => { const s = new E.Sim(saladRoom({ w, mean, sd, ...(w < 1 && { q: [[8.4, 5.8], [8.4, 16]] }) }), { pGroup: 0, pSeconds: 0, pRestroom: 0, patienceMin: 999, eatMinMin: 4, eatMaxMin: 6, ...set }, { seed: 5 }); while (!s.done) { s.step(0.1); each(s, s.stations[0]); } return s; };
        const alone = new Map(); go({ durationMin: 240, binMin: 240, arrivalRates: [0.25] }, (s, b) => { for (const a of b.walkers) if (a.along) { const t = alone.get(a) || [s.time, 0]; t[1] = s.time; alone.set(a, t); } });
        const T = [...alone.values()].map(([a, b]) => b - a), avg = T.reduce((a, b) => a + b, 0) / T.length;
        assert.ok(Math.abs(avg / mean - 1) < 0.15, `${avg.toFixed(0)} s alone, should be ${mean}`);
        const said = new Map(); let guess = 0, real = 0;
        go({ durationMin: 40, binMin: 20, arrivalRates: [6, 2] }, (s, b) => {
            for (const a of b.line.members) if (!said.has(a)) said.set(a, s.expectedWait(b) - s.perPerson(b));
            for (const a of b.walkers) if (said.get(a) > 0) { guess += said.get(a); real += s.time - a.joinT; said.set(a, 0); } });
        assert.ok(Math.abs(guess / real - 1) < 0.15, `${w} m: said ${guess.toFixed(0)}, was ${real.toFixed(0)}`);
    }
});

test('closing and opening it, and asking for servers, while people are along it', () => {
    let next = 200, closed = 0;
    const { A, sim } = watch(saladRoom(), { ...RUSH, durationMin: 18 }, 6, 0.1, s => {
        const b = s.stations[0];
        if (s.time > next) { next += 100; const n = b.spots.length, W = b.walkers.length; s.setServers('bar', 2); assert.equal(b.spots.length, n); s.setOpen('bar', !b.open); assert.equal(b.walkers.length, W, 'those already there finish'); if (!b.open) { assert.equal(b.line.members.length, 0); closed++; } else assert.ok(b.open); }
    });
    solidGround(A); everyoneHome(A); assert.ok(closed > 2); assert.ok(sim.report().stations[0].util <= 1);
});

test('the traced salad bar in a rush, walked from its east end to its west end', () => {
    const { A, sim } = watch(DefaultLayouts.secondFloorOnly(), { durationMin: 25, arrivalRates: [9, 12] }, 7), s = sim.stations.find(q => q.id === 'st-salad');
    solidGround(A); everyoneHome(A);
    assert.ok(s.track.tx < -0.99 && s.track.L > 9 && s.served > 50);
});
