// Odd layouts and settings must never crash, leak people or trap them.
const test = require('node:test'), assert = require('node:assert');
const { E, build, smallRoom, stackedRooms, audit } = require('./helpers.js');
const { solidGround, everyoneHome } = require('./checks.js');
const S = { durationMin: 10, arrivalRates: [6] };
const change = (L, f) => { f(L.floors[0], L); return L; };
const st = f => f.stations;

const cases = {
    'no arrivals': [smallRoom(), { ...S, arrivalRates: [0] }, r => assert.equal(r.entered, 0)],
    'no rates at all': [smallRoom(), { ...S, arrivalRates: [] }, r => assert.equal(r.entered, 0)],
    '80 arrivals a minute': [smallRoom(), { durationMin: 6, arrivalRates: [80] }, r => assert.ok(r.entered > 300)],
    'no stations': [change(smallRoom(), f => { f.stations = []; }), S, r => assert.equal(r.hungryWhy.options, r.entered)],
    'every station closed': [change(smallRoom(), f => st(f).forEach(s => { s.closed = true; })), S, r => assert.equal(r.fed, 0)],
    'no dish return': [change(smallRoom(), f => { st(f).pop(); }), S, r => assert.ok(r.fed > 0)],
    'no seats': [change(smallRoom(), f => { f.tables = []; }), S, r => assert.equal(r.toGo, r.fed)],
    'no exit': [change(smallRoom(), f => { f.exits = []; }), S, r => assert.ok(r.fed > 0)],
    'no entrance': [change(smallRoom(), f => { f.entrances = []; }), S, r => assert.equal(r.entered, 0)],
    'one-way stairs down, elevator both ways': [stackedRooms(2, { stairDir: 'down' }), S, r => assert.ok(r.fed > 0)],
    'one-way stairs up, elevator both ways': [stackedRooms(2, { stairDir: 'up' }), S, r => assert.ok(r.fed > 0)],
    'upper floor cut off': [change(stackedRooms(2), (f, L) => { L.connectors = []; }), S, r => assert.equal(r.toGo, r.fed)],
    'a 4 x 3 m floor': [build.layout([build.floor('t', 4, 3, { stations: [build.station('a', 'food', 1, 0.1, 1, 0.4, [[1.5, 1.3], [3, 1.3]])], tables: [build.table('t', 2.5, 2, 0.7, 0.5, 2)], entrances: [build.door('i', 0.5, 2.5)], exits: [build.door('o', 0.5, 2)] })]), S, r => assert.ok(r.fed > 0)],
    'an empty floor': [build.layout([build.floor('t', 10, 8)]), S, r => assert.equal(r.entered, 0)],
    'a queue of one point': [change(smallRoom(), f => st(f).forEach(s => { s.queue.length = 1; })), S, r => assert.ok(r.fed > 0)],
    'no queue drawn': [change(smallRoom(), f => st(f).forEach(s => { s.queue = []; })), S, r => assert.ok(r.fed > 0)],
    'repeated queue points': [change(smallRoom(), f => { st(f)[0].queue = [7, 7, 10, 10].map(x => ({ x: x * 50, y: 115 })); }), S, r => assert.ok(r.fed > 0)],
    'instant service': [change(smallRoom(), f => st(f).forEach(s => { s.serviceMean = s.serviceSd = 0; })), S, r => assert.ok(r.fed > 0)],
    '20 servers': [change(smallRoom(), f => st(f).forEach(s => { s.servers = 20; })), S, r => assert.ok(r.fed > 0)],
    'no patience, no meal time, no diets': [smallRoom(), { ...S, patienceMin: 0, eatMinMin: 0, eatMaxMin: 0, dietMix: {} }, r => assert.ok(r.entered > 0)]
};
for (const [name, [layout, set, check]] of Object.entries(cases)) test(name, () => {
    const A = audit(layout, set, { seed: 1 });
    solidGround(A); everyoneHome(A); check(A.sim.report());
});

test('one-way stairs with no way back: reported, and the day still ends', () => {
    const L = stackedRooms(2, { stairDir: 'up', elevator: false });
    assert.ok(E.validate(L).some(i => i.code === 'no-way-out' && i.level === 'error'));
    const s = E.run(L, S, { seed: 1 });
    assert.ok(s.done); assert.equal(s.stats.left, s.stats.entered);
});
