// Stairs and elevators.
const test = require('node:test'), assert = require('node:assert');
const { E, DefaultLayouts, build, stackedRooms, audit, Audit } = require('./helpers.js');
const { solidGround, everyoneHome, smooth } = require('./checks.js');

const S = { durationMin: 15, arrivalRates: [6] };

test('the real building, lunch rush', () => {
    const A = audit(DefaultLayouts.commons(), { durationMin: 25, arrivalRates: [14, 20] }, { seed: 2 });
    solidGround(A); everyoneHome(A); smooth(A);
    const up = A.sim.connectors.reduce((n, c) => n + c.up, 0), down = A.sim.connectors.reduce((n, c) => n + c.down, 0);
    assert.ok(up > 20 && down > 20, `${up} went up, ${down} down`);
    assert.ok(A.result.detour < 1.1 && A.result.detour95 < 1.35, `detours ${A.result.detour} / ${A.result.detour95}`);
});

test('three floors: friends, meals and dishes on different floors', () => {
    const A = audit(stackedRooms(3), S, { seed: 3 });
    solidGround(A); everyoneHome(A); smooth(A);
    for (const k of [0, 1]) { // some take the elevator one way and the stairs the other
        const C = A.sim.connectors.filter(c => c.id.endsWith(k)), n = d => C.reduce((m, c) => m + c[d], 0);
        assert.ok(C.find(c => c.kind === 'stairs').up > 5); assert.equal(n('up'), n('down'));
    }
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
    const sim = new E.Sim(DefaultLayouts.commons(), { durationMin: 20, arrivalRates: [14, 14] }, { seed: 8 });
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

// ground floor with the door on the left, food and seats upstairs, two flights equally far away or not
const twins = (gap, o2) => { const L = stackedRooms(2, { elevator: true }), [f0, f1] = L.floors;
    L.connectors = L.connectors.filter(c => c.kind === 'elevator').concat([4.5, 4.5 + gap].map((y, i) => build.connector('s' + i, 'stairs', ['f0', 14, y, 4, 1.6, 'w'], ['f1', 14, y, 4, 1.6, 'w'], i ? o2 : {})));
    f0.entrances[0].y = f0.exits[0].y = 50 * (5.3 + gap / 2); f1.tables = [build.table('t', 3, 5 + gap / 2, 1.2, 0.8, 4), build.table('u', 6, 5 + gap / 2, 1.2, 0.8, 4), build.table('v', 9, 5 + gap / 2, 1.2, 0.8, 4), build.table('w', 3, 8 + gap / 2, 4, 0.8, 14)];
    return L; };
const trips = (L, set, seed) => { // also: nobody changes their mind on the way
    const s = new E.Sim(L, { ...S, ...set }, { seed: seed || 1 }), was = new Map(); let flips = 0;
    while (!s.done) { s.step(0.2); for (const a of s.agents) { const w = was.get(a); if (a.via && w && w[0] === a.floor && w[1] === a.dest && w[2] !== a.via.conn) flips++; if (a.via) was.set(a, [a.floor, a.dest, a.via.conn]); else was.delete(a); } }
    assert.equal(s.stats.forced, 0); return Object.assign(Object.fromEntries(s.connectors.map(c => [c.id, c.up + c.down])), { flips }); };

test('stairs that are about as handy share the traffic, a clear shortest way keeps most of it', () => {
    const near = trips(twins(3)), far = trips(twins(6.5));
    assert.ok(Math.min(near.s0, near.s1) > 0.25 * (near.s0 + near.s1), JSON.stringify(near));
    assert.equal(near.flips + far.flips, 0);
    const L = twins(6.5); L.floors[0].entrances[0].y = L.floors[0].exits[0].y = 50 * 5; L.floors[0].stations[0].queue = [{ x: 350, y: 115 }, { x: 500, y: 115 }]; for (const t of L.floors[1].tables) t.y -= 50 * 4;
    const one = trips(L); assert.ok(one.s0 > one.s1 * 2, JSON.stringify(one));
});

test('appeal draws people, one-way and step-free rules still hold', () => {
    const plain = trips(twins(3)), drawn = trips(twins(3, { appeal: 1.25 }));
    assert.ok(drawn.s1 > plain.s1 * 1.15, `${plain.s1} then ${drawn.s1}`);
    const s = new E.Sim(twins(3, { appeal: 4, dir: 'up' }), S, { seed: 2 }); while (!s.done) s.step(0.2);
    const c = s.connectors.find(q => q.id === 's1'); assert.ok(c.up > 5); assert.equal(c.down, 0);
    const lift = trips(twins(3, { appeal: 4 }), { pStepFree: 1 }); assert.equal(lift.s0 + lift.s1, 0); assert.ok(lift.lift0 > 10);
});

test('flights that do not quite meet: people cross the landing instead of jumping', () => {
    const L = stackedRooms(2, { elevator: false }); L.connectors[0].ends[0].w = 50 * 2; L.connectors[0].ends[1].w = 50 * 2; L.connectors[0].ends[1].x = 50 * 13; L.connectors[0].ends[0].x = 50 * 16; // flights 1 m and more apart
    L.connectors[0].ends[1].side = 'w'; L.connectors[0].ends[0].side = 'e'; L.floors[0].entrances[0].x = 50; L.connectors[0].ends[0].x = 50 * 15.5; L.connectors[0].ends[1].x = 50 * 11;
    const A = audit(L, { ...S, pStepFree: 0 }, { seed: 3 });
    solidGround(A); everyoneHome(A); assert.ok(A.sim.connectors[0].up > 20);
});
