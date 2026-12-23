// Changing things while it runs, repeatability, and step size.
const test = require('node:test'), assert = require('node:assert');
const { E, DefaultLayouts, smallRoom, stackedRooms, Audit } = require('./helpers.js');
const { solidGround, everyoneHome } = require('./checks.js');

for (const [name, layout, seed, k] of [['traced hall', DefaultLayouts.secondFloorOnly(), 1, 1.5], ['small room', smallRoom(), 2, 0.8], ['three floors', stackedRooms(3), 3, 0.8]])
    test(`servers, opening and arrivals changed at random mid-run: ${name}`, () => {
        const sim = new E.Sim(layout, { durationMin: 25, arrivalRates: [8 * k, 8 * k] }, { seed }), A = new Audit(sim), R = E.makeRng(seed);
        let next = 60, reopened = false;
        while (!sim.done) {
            A.step(0.1);
            if (sim.time > next && sim.time < 1500) {
                next = sim.time + R.range(4, 40);
                const s = R.pick(sim.stations), u = R();
                if (u < 0.45) sim.setServers(s.id, 1 + Math.floor(R() * 6));
                else if (u < 0.8) sim.setOpen(s.id, !s.open);
                else sim.settings.arrivalRates = [R() * 14 * k, R() * 14 * k];
            } else if (sim.time >= 1500 && !reopened) { reopened = true; for (const s of sim.stations) sim.setOpen(s.id, true); }
        }
        A.result = A.summary();
        solidGround(A); everyoneHome(A);
    });

test('the same seed gives the same day, another seed another day', () => {
    const go = seed => JSON.stringify(E.run(DefaultLayouts.commons(), { durationMin: 15, arrivalRates: [9] }, { seed }).report());
    assert.equal(go(5), go(5)); assert.notEqual(go(5), go(6));
});

test('two simulations at once do not disturb each other', () => {
    const mk = () => new E.Sim(smallRoom(), { durationMin: 8, arrivalRates: [6] }, { seed: 9 });
    const solo = mk(); while (!solo.done) solo.step(0.2);
    const a = mk(), b = new E.Sim(DefaultLayouts.secondFloorOnly(), {}, { seed: 1 });
    while (!a.done) { a.step(0.2); b.step(0.2); }
    assert.equal(JSON.stringify(a.report()), JSON.stringify(solo.report()));
});

test('step size hardly matters', () => {
    const avg = dt => { const o = { visit: 0, wait: 0, walk: 0, n: 0 }; for (const seed of [1, 2]) { const r = E.run(DefaultLayouts.secondFloorOnly(), { durationMin: 60, arrivalRates: [5, 8, 8, 5] }, { seed, dt }).report(); o.visit += r.avgVisit; o.wait += r.foodWait; o.walk += r.avgWalk; o.n += r.entered; } return o; };
    const a = avg(0.1), b = avg(0.2);
    assert.equal(a.n, b.n);
    assert.ok(Math.abs(a.visit / b.visit - 1) < 0.08, `visit ${a.visit} vs ${b.visit}`);
    assert.ok(Math.abs(a.walk / b.walk - 1) < 0.1, `walk ${a.walk} vs ${b.walk}`);
    assert.ok(Math.abs(a.wait / b.wait - 1) < 0.25, `wait ${a.wait} vs ${b.wait}`);
});
