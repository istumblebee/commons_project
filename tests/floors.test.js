// Stairs and elevators.
const test = require('node:test'), assert = require('node:assert');
const { E, DefaultLayouts, stackedRooms, audit, Audit } = require('./helpers.js');
const { solidGround, everyoneHome, smooth } = require('./checks.js');

const S = { durationMin: 15, arrivalRates: [6] };

test('two floors, lunch rush', () => {
    const A = audit(DefaultLayouts.twoFloor(), { durationMin: 30, arrivalRates: [8, 11] }, { seed: 2 });
    solidGround(A); everyoneHome(A); smooth(A);
    const up = A.sim.connectors.reduce((n, c) => n + c.up, 0), down = A.sim.connectors.reduce((n, c) => n + c.down, 0);
    assert.ok(up > 20, `only ${up} went up`);
    assert.equal(up, down, 'everyone who went up came down');
});

test('three floors: friends, meals and dishes on different floors', () => {
    const A = audit(stackedRooms(3), S, { seed: 3 });
    solidGround(A); everyoneHome(A); smooth(A);
    assert.ok(A.sim.connectors.filter(c => c.kind === 'stairs').every(c => c.up > 5 && c.up === c.down));
});

test('step-free students only ever use the elevator', () => {
    const A = audit(stackedRooms(2), { ...S, pStepFree: 1 }, { seed: 4 });
    solidGround(A); everyoneHome(A);
    const [stairs, lift] = ['stairs', 'elevator'].map(k => A.sim.connectors.find(c => c.kind === k));
    assert.equal(stairs.up + stairs.down, 0);
    assert.ok(lift.up > 10 && lift.up === lift.down);
});

test('a step-free friend is never given a seat they cannot reach', () => {
    const A = audit(stackedRooms(2, { elevator: false }), { ...S, pStepFree: 0.5, pGroup: 1 }, { seed: 5 });
    solidGround(A); everyoneHome(A);
    assert.equal(A.sim.stats.forced, 0);
});

test('a small elevator never carries more than fit, and nobody is left behind', () => {
    const L = stackedRooms(2); L.connectors = L.connectors.filter(c => c.kind === 'elevator'); L.connectors[0].capacity = 2;
    const A = audit(L, S, { seed: 6 });
    solidGround(A); everyoneHome(A);
    assert.equal(A.result.liftOver, 0);
});

test('stairs one person wide: the two directions take turns', () => {
    const sim = new E.Sim(stackedRooms(2, { stairW: 0.9, elevator: false }), { ...S, pStepFree: 0 }, { seed: 7 }), A = new Audit(sim);
    const c = sim.connectors[0]; let mixed = 0;
    assert.equal(c.lanes, 1);
    while (!sim.done) { A.step(0.1); if (new Set(c.laneQ[0].map(a => a.ride.dir)).size > 1) mixed++; }
    A.result = A.summary();
    assert.equal(mixed, 0, 'people met head-on on narrow stairs');
    solidGround(A); everyoneHome(A);
});

test('people on wide stairs keep right and keep their distance', () => {
    const sim = new E.Sim(DefaultLayouts.twoFloor(), { durationMin: 20, arrivalRates: [14, 14] }, { seed: 8 });
    let riders = 0, close = 0;
    while (!sim.done) {
        sim.step(0.1);
        for (const c of sim.connectors) if (c.kind === 'stairs') for (const q of c.laneQ) {
            for (let i = 0; i < q.length; i++) {
                const a = q[i], e = c.ends.find(o => o.floor === a.floor); riders++;
                if (a.ride.t > 1.5 && a.ride.p > 0 && a.ride.p < 1) { // which side of the middle, seen in the direction of travel
                    const s = a.ride.end === c.ends.indexOf(e) ? -1 : 1;
                    const dx = e.n[0] * s, dy = e.n[1] * s, right = (a.x - e.edge.x) * -dy + (a.y - e.edge.y) * dx;
                    assert.ok(right > 0, `#${a.id} walks on the left of ${c.name}`);
                }
                if (i && q[i - 1].floor === a.floor && Math.hypot(q[i - 1].x - a.x, q[i - 1].y - a.y) < 0.3) close++;
            }
        }
    }
    assert.ok(riders > 1000);
    assert.ok(close / riders < 0.01, `${close} of ${riders} rider-steps too close`);
});
