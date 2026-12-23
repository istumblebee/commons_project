// Small made-up rooms that aim at one thing each.
const test = require('node:test'), assert = require('node:assert');
const { E, build, smallRoom, audit, Audit, DefaultLayouts } = require('./helpers.js');
const { solidGround, everyoneHome, smooth } = require('./checks.js');
const S = { durationMin: 15, arrivalRates: [5] };

test('a quiet room', () => {
    const A = audit(smallRoom(), { durationMin: 15, arrivalRates: [1.5] }, { seed: 1 });
    solidGround(A); everyoneHome(A); smooth(A);
    assert.ok(A.result.together > 0.9, `friends sit together: ${A.result.together}`);
});

test('two-way traffic through one 1 m doorway', () => {
    const A = audit(smallRoom({ walls: [build.wall('a', 3.6, 0, 0.2, 6.4), build.wall('b', 3.6, 7.4, 0.2, 6.6)] }), S, { seed: 2 });
    solidGround(A); everyoneHome(A);
    assert.ok(A.result.longestStuck < 30, A.longest);
});

test('a line follows a corner in order, and no line runs through furniture', () => {
    const L = smallRoom(); L.floors[0].stations[0].queue = [{ x: 350, y: 115 }, { x: 750, y: 115 }, { x: 750, y: 500 }];
    const A = audit(L, { durationMin: 20, arrivalRates: [12] }, { seed: 3 });
    solidGround(A); everyoneHome(A);
    assert.ok(A.sim.stations[0].maxLine > 10, 'the line got long enough to turn the corner');
    for (const lay of [L, DefaultLayouts.secondFloorOnly(), DefaultLayouts.commons()]) {
        const w = new E.World(lay), solid = new Audit(new E.Sim(lay, {}, {})).solid;
        for (const s of w.stations) for (let i = 0; i < s.line.xs.length; i++)
            assert.ok(solid.at(s.floor, s.line.xs[i], s.line.ys[i]).d > 0.15, `${s.id} line at ${i}`);
    }
});

test('grown lines neither scribble nor pile onto each other', () => {
    const w = new E.World(DefaultLayouts.secondFloorOnly());
    for (const s of w.stations) { // a line never comes back to itself
        const l = s.line;
        for (let i = 0; i < l.xs.length; i++) for (let k = i + 6; k < l.xs.length; k++) assert.ok(Math.hypot(l.xs[i] - l.xs[k], l.ys[i] - l.ys[k]) > 0.3, `${s.id} folds onto itself`);
    }
});

test('nobody stands in line where people are being served', () => {
    const L = smallRoom(); L.floors[0].stations[0].queue = [{ x: 350, y: 85 }, { x: 900, y: 85 }]; // hugging the counter
    const w = new E.World(L), s = w.stations[0];
    for (let d = 0; d < s.line.maxS; d += 0.1) { const p = s.line.at(s.line.place(d)); for (const q of s.spots) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 0.38); }
    everyoneHome(audit(L, S, { seed: 4 }));
});

test('with no line, students walk straight to a free counter', () => {
    const sim = new E.Sim(smallRoom(), { durationMin: 5, arrivalRates: [1], pGroup: 0 }, { seed: 2 }), seen = new Set();
    while (!sim.done) { sim.step(0.1); for (const a of sim.agents) if (a.state === 'inLine' && !a.stn.spots.some(p => p.who)) seen.add(a.id); }
    assert.equal(seen.size, 0);
});

test('a crowd that finds no table takes food to go instead of waiting for ever', () => {
    const L = smallRoom(); L.floors[0].tables.length = 1;
    const A = audit(L, S, { seed: 5 });
    solidGround(A); everyoneHome(A);
    assert.ok(A.sim.report().toGo > 5);
});
