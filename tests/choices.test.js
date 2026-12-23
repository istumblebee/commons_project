// Where people decide to go: seats, floors, friends, dirty dishes.
const test = require('node:test'), assert = require('node:assert');
const { E, build, smallRoom, stackedRooms, DefaultLayouts } = require('./helpers.js');
const RUSH = { durationMin: 45, arrivalRates: [20, 30, 24] };

test('a table on the other side of a wall is as far away as the walk there', () => {
    // food at the top; a wall down the middle with its only gap at the bottom; tables on both sides of it
    const L = smallRoom(), F = L.floors[0]; F.walls.push(build.wall('w', 11.4, 1.3, 0.2, 10.2)); F.stations[0].queue = [{ x: 500, y: 115 }, { x: 250, y: 115 }]; F.stations[0].x = 400;
    F.tables = [build.table('behind', 12.2, 2.4, 1.2, 0.8, 4), build.table('behind2', 12.2, 5, 1.2, 0.8, 4), build.table('here', 6, 7.5, 1.2, 0.8, 4), build.table('here2', 9, 7.5, 1.2, 0.8, 4), build.table('here3', 3, 7.5, 1.2, 0.8, 4)];
    const sim = new E.Sim(L, { durationMin: 10, arrivalRates: [0.8], pGroup: 0, pDrink: 0, pSeconds: 0, pDessert: 0 }, { seed: 1 }), at = new Map();
    while (!sim.done) { sim.step(0.2); for (const a of sim.agents) if (a.state === 'eating') at.set(a.id, a.seat.table.id); }
    assert.ok(at.size >= 7); assert.deepEqual([...at.values()].filter(t => /behind/.test(t)), []);
});

// Watches one rush in the real building.
function day(settings, seed) {
    const sim = new E.Sim(DefaultLayouts.commons(), settings, { seed }), o = { dish: 0, dishStairs: 0, first: new Map(), changes: new Map(), sim }, floor = new Map(), was = new Map();
    while (!sim.done) {
        sim.step(0.2);
        for (const a of sim.agents) {
            const f = floor.get(a), w = was.get(a);
            if (f != null && f !== a.floor) { o.changes.set(a, (o.changes.get(a) || 0) + 1); if (a.stn && a.stn.kind === 'dish') o.dishStairs++; }
            if (a.stn && a.stn.kind === 'dish' && w !== a.stn) o.dish++;
            if (a.state === 'serving' && a.stn && a.stn.kind === 'food' && a.course === 'meal') o.first.set(a, a.stn.floor);
            floor.set(a, a.floor); was.set(a, a.stn);
        }
    }
    const parties = new Map(); for (const [a, f] of o.first) parties.set(a.party, (parties.get(a.party) || []).concat(f));
    o.groups = [...parties.values()].filter(p => p.length > 1); o.split = o.groups.filter(p => new Set(p).size > 1).length;
    return o;
}

test('friends get their food on one floor, dishes go back on the floor people eat on', () => {
    const o = day({ durationMin: 45, arrivalRates: [8, 14, 10] }, 1);
    assert.ok(o.groups.length > 60); assert.ok(o.split <= o.groups.length * 0.02, `${o.split} of ${o.groups.length} groups split up`);
    assert.ok(o.dish > 300); assert.ok(o.dishStairs <= o.dish * 0.01, `${o.dishStairs} of ${o.dish} carried dishes over the stairs`);
});

test('when every line is long, nobody runs up and down the stairs', () => {
    const o = day(RUSH, 2), n = o.sim.stats.entered, often = [...o.changes.values()].filter(k => k >= 4).length;
    assert.ok(o.sim.stations.some(s => s.balked > 20), 'there were long lines'); assert.ok(often <= n * 0.01, `${often} of ${n} changed floors four times or more`);
});

test('a friend with another diet still gets fed on the other floor, and so does everyone when a floor closes', () => {
    const L = stackedRooms(2), [f0, f1] = L.floors; f0.stations[0].menu = [build.dish('Steak', 'meat')];
    f1.stations.push({ ...f0.stations[0], id: 'veg', name: 'veg', menu: [build.dish('Salad')], queue: f0.stations[0].queue.map(p => ({ ...p })) }); f0.tables = [build.table('t', 5, 6, 6, 0.8, 24)];
    const go = (o, mid) => { const s = new E.Sim(L, { durationMin: 12, arrivalRates: [4], pGroup: 1, dietMix: { omnivore: 1, vegan: 1 }, ...o }, { seed: 3 }); while (!s.done) { s.step(0.2); if (mid) mid(s); } return s; };
    let s = go(); assert.equal(s.stats.hungry, 0); assert.ok(s.stats.dietServed.vegan > 8 && s.stats.dietServed.omnivore > 8);
    f0.stations[0].menu = [build.dish('Salad')];
    s = go({}, q => { if (q.time > 240) q.stations.find(z => z.id === f0.stations[0].id).open = false; }); assert.equal(s.stats.hungry, 0); assert.ok(s.stations.find(z => z.id === 'veg').served > 15);
});

test('dishes first, then the restroom', () => {
    const L = smallRoom(); L.floors[0].restrooms = [{ id: 'wc', name: 'wc', kind: 'all', x: 825, y: 250, w: 100, h: 100, rot: 0, side: 'w', doorAt: 0.5, stalls: 4, meanSec: 60 }];
    const s = new E.Sim(L, { durationMin: 15, arrivalRates: [5], pRestroom: 1 }, { seed: 4 }), logs = new Set(); while (!s.done) { s.step(0.2); for (const a of s.agents) logs.add(a.log); }
    let after = 0; for (const l of logs) { const i = l.findIndex(e => e.text === 'Headed for wc'), sat = l.findIndex(e => e.text === 'Sat down'), back = l.findIndex(e => e.text === 'Returned dishes'); if (i > sat && sat >= 0) { after++; assert.ok(back > sat && back < i, l.map(e => e.text).join(', ')); } }
    assert.ok(after > 20);
});

test('someone turned away by a full line says so', () => {
    const L = smallRoom(), F = L.floors[0]; F.stations[0].serviceMean = 60; F.stations[0].servers = 1; F.stations.push({ ...F.stations[0], id: 'other', name: 'other', x: 700, queue: [{ x: 800, y: 115 }, { x: 900, y: 115 }] });
    const s = new E.Sim(L, { durationMin: 15, arrivalRates: [12] }, { seed: 5 }), logs = new Map(); while (!s.done) { s.step(0.2); for (const a of s.agents) logs.set(a.id, a.log); }
    let turns = 0; for (const l of logs.values()) for (let i = 1; i < l.length; i++) if (/^Headed for (hot|other)/.test(l[i].text) && /^Headed for (hot|other)/.test(l[i - 1].text)) assert.fail('changed their mind without a word: ' + l.map(e => e.text).join(', ')); else if (/^(Skipped|No room)/.test(l[i].text)) turns++;
    assert.ok(turns > 5);
});
