// Lines keep real room between people, however they bend.
const test = require('node:test'), assert = require('node:assert');
const { E, build, smallRoom, DefaultLayouts } = require('./helpers.js');
const hyp = Math.hypot;
const lines = W => [...W.stations.filter(s => s.reachable).map(s => [s.name, s.line]), ...W.restrooms.map(r => [r.name, r.line]), ...W.connectors.flatMap(c => c.lines.map((l, i) => [c.name + ' ' + i, l]))].filter(e => e[1].xs.length > 1);
// the closest any two people in the same full line would stand
function closest(l) {
    let worst = 9;
    for (const gap of [0.55, 0.62, 0.7]) {
        const at = []; for (let s = l.place(0); s <= l.maxS && at.length < 90; s = l.next(s, gap)) at.push(l.at(s));
        for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) worst = Math.min(worst, hyp(at[i].x - at[j].x, at[i].y - at[j].y));
    }
    return worst;
}
const draw = (...q) => { const L = smallRoom(); L.floors[0].tables = [build.table('t', 3, 9, 3, 0.8, 8)]; L.floors[0].stations[0].queue = q.map(([x, y]) => ({ x: x * 50, y: y * 50 })); return L; };

test('nobody would stand on top of anybody in any line of the shipped plans', () => {
    for (const k of ['commons', 'secondFloorOnly']) for (const [name, l] of lines(new E.World(DefaultLayouts[k]()))) assert.ok(closest(l) > 0.44, `${k}, ${name}: ${closest(l).toFixed(2)} m`);
});

test('nor in a line drawn badly: hairpins, spirals, crossings, back over itself, random scribbles', () => {
    const R = E.makeRng(11), bad = [[[7, 2.3], [14, 2.3], [14, 2.5], [7, 2.5]], [[7, 2.3], [14, 2.3], [7, 2.3]], [[7, 2.3], [12, 2.3], [12, 6], [9, 6], [9, 1.6]], [[7, 2.3], [12, 2.3], [12, 5], [8, 5], [8, 3], [11, 3], [11, 4], [9, 4]], [[7, 2.3], [7.3, 2.6], [7, 2.9], [7.3, 3.2], [7, 3.5]]];
    for (let i = 0; i < 25; i++) bad.push([[7, 2.3], ...Array.from({ length: 2 + (R() * 5 | 0) }, () => [R.range(2, 18), R.range(2, 8)])]);
    for (const q of bad) { const w = new E.World(draw(...q)), l = w.stations[0].line; assert.ok(closest(l) > 0.4, `${JSON.stringify(q)}: ${closest(l).toFixed(2)} m`); assert.ok(l.places >= 6, `${JSON.stringify(q)}: room for ${l.places}`); }
});

test('a short straight line still grows far beyond where it was drawn', () => {
    const l = new E.World(draw([7, 2.3], [10, 2.3])).stations[0].line; assert.ok(l.places > 25, l.places + ' places');
});

test('people who have settled in a bent line keep their distance while it moves', () => {
    const sim = new E.Sim(draw([7, 2.3], [11, 2.3], [11, 3.1], [7, 3.1]), { durationMin: 15, arrivalRates: [9], patienceMin: 60 }, { seed: 2 }); let close = 0, n = 0, long = 0;
    while (!sim.done) {
        sim.step(0.1); const M = sim.stations[0].line.members; long = Math.max(long, M.length);
        for (let i = 0; i < M.length; i++) for (let j = 0; j < i; j++) if (M[i].lineOff < 0.1 && M[j].lineOff < 0.1) { n++; if (hyp(M[i].x - M[j].x, M[i].y - M[j].y) < 0.3) close++; }
    }
    assert.ok(long > 15 && n > 1e4); assert.ok(close / n < 1e-3, `${close} of ${n}`);
});
