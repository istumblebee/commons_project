// Chairs against a wall or boxed in: people shuffle in along the row.
const test = require('node:test'), assert = require('node:assert');
const { E, build, smallRoom, Audit, Solid, DefaultLayouts } = require('./helpers.js');
const { solidGround, everyoneHome } = require('./checks.js');
const lost = L => E.validate(L).filter(i => i.code === 'seats-lost');

test('every chair on the shipped plans can be used', () => {
    for (const L of [DefaultLayouts.commons(), DefaultLayouts.secondFloorOnly()]) {
        const w = new E.World(L), chairs = w.floors.reduce((n, f) => n + f.chairs.length, 0);
        assert.equal(w.seats.length, chairs); assert.deepEqual(lost(L), []);
        assert.ok(w.seats.filter(s => s.slide).length >= 20);
    }
});

test('a slide never touches a table, wall or counter (true distances), and starts on open floor', () => {
    const L = DefaultLayouts.secondFloorOnly(), w = new E.World(L), solid = new Solid(L), g = w.floors[0].grid;
    for (const s of w.seats) if (s.slide) {
        const l = s.slide, n = l.xs.length - 1;
        assert.ok(l.len < 7 && Math.hypot(l.xs[n] - s.x, l.ys[n] - s.y) < 1e-6);
        assert.ok(g.cost[g.idx(l.xs[0], l.ys[0])] > 0 && w.reach[0].has(g.comp[g.idx(l.xs[0], l.ys[0])]));
        for (let i = 0; i <= n; i++) {
            const c = solid.at(0, l.xs[i], l.ys[i]); assert.ok(c.d > E.BODY - 0.005, `${s.table.id}: ${c.d.toFixed(3)} m from ${c.what}`);
            if (i) assert.ok(Math.hypot(l.xs[i] - l.xs[i - 1], l.ys[i] - l.ys[i - 1]) < 0.08);
        }
        for (let d = 0; d <= s.tuck; d += 0.02) assert.ok(solid.at(0, s.x + s.fx * d, s.y + s.fy * d).d > E.BODY - 0.03);
    }
});

test('chairs with no honest way in are still reported', () => {
    // walled off on both ends; a gap too narrow for a body; behind a wall that runs between chair and table
    const behind = (gap, ...more) => { const L = smallRoom(); L.floors[0].tables = [build.table('t', 6, 5, 6, 0.8, 0, { sides: 'n' })]; L.floors[0].walls.push(build.wall('w', 5.5, 4.8 - gap, 7, 0.2), ...more); return L; };
    assert.equal(lost(behind(0.64)).length, 0);
    assert.equal(lost(behind(0.64, build.wall('a', 5.6, 4, 0.2, 2), build.wall('b', 12.2, 4, 0.2, 2))).length, 1);
    assert.equal(lost(behind(0.3)).length, 1);
});

// Only rows that need sliding, so that they fill up.
const ROWS = ['tb-36', 'tb-37', 'tb-38', 'tb-50', 'tb-51', 'tb-59', 'tb-60', 'tb-62', 'tb-77', 'tb-78'];
for (const [name, keep, seed] of [['the long table by the wall', ['tb-78'], 1], ['all the boxed-in tables', ROWS, 2]]) test(`sliding in and out, step by step: ${name}`, () => {
    const L = DefaultLayouts.secondFloorOnly(), F = L.floors[0]; F.tables = F.tables.filter(t => keep.includes(t.id));
    const sim = new E.Sim(L, { durationMin: 40, arrivalRates: [4, 4, 4] }, { seed }), A = new Audit(sim), was = new Map(); let ins = 0, outs = 0, climbed = 0, meet = 0, jerk = 0;
    while (!sim.done) {
        A.step(0.1);
        for (const a of sim.agents) {
            const w = was.get(a);
            if (a.mode === 'slide' && (!w || w.slide !== a.slide)) { a.slide.out ? outs++ : ins++; for (const o of a.slide.seat.slide.past) if (o.who && o.who.state === 'eating' && !a.party.members.includes(o.who)) climbed++; }
            // sitting down and getting up: no sudden speed
            if (w && a.floor === w.floor && (a.mode === 'slide' || a.state === 'eating')) { const v = Math.hypot(a.x - w.x, a.y - w.y) / 0.1; if (v > 1) jerk++; }
            if (w && w.slide && !a.slide && a.state === 'eating') assert.ok(Math.hypot(a.x - a.seat.x, a.y - a.seat.y) < 0.06, 'lands on the chair');
            was.set(a, { slide: a.slide, x: a.x, y: a.y, floor: a.floor });
        }
        const M = sim.sliders[0]; for (let i = 0; i < M.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(M[i].x - M[j].x, M[i].y - M[j].y) < 0.35) meet++;
    }
    A.result = A.summary();
    solidGround(A); everyoneHome(A);
    assert.ok(ins > 15 && ins === outs, `${ins} in, ${outs} out`);
    assert.equal(meet, 0, 'two people in the same place in a row'); assert.equal(jerk, 0);
    assert.ok(A.result.slideClear > E.BODY - 0.02, `${A.result.slideClear}`);
});

test('the inner chairs go first', () => {
    const L = DefaultLayouts.secondFloorOnly(), F = L.floors[0]; F.tables = F.tables.filter(t => t.id === 'tb-78');
    const sim = new E.Sim(L, { durationMin: 20, arrivalRates: [3], pGroup: 0, eatMinMin: 60, eatMaxMin: 60 }, { seed: 3 }); let depth = [];
    while (depth.length < 8 && !sim.done) { sim.step(0.2); for (const a of sim.agents) if (a.mode === 'slide' && !a.slide.seen) { a.slide.seen = 1; depth.push(a.seat.slide.past.filter(o => o.who && o.who !== a && o.who.state === 'eating').length); } }
    assert.ok(depth.length >= 6); assert.ok(depth.filter(n => n > 0).length <= 2, `climbed over ${depth}`);
});

test('step-free students are not asked to squeeze in', () => {
    const L = DefaultLayouts.secondFloorOnly(), F = L.floors[0]; F.tables = F.tables.filter(t => ['tb-78', 'tb-36'].includes(t.id));
    const sim = new E.Sim(L, { durationMin: 15, arrivalRates: [3], pStepFree: 1 }, { seed: 4 });
    while (!sim.done) { sim.step(0.2); assert.equal(sim.sliders[0].length, 0); }
    assert.equal(sim.stats.left, sim.stats.entered);
});
