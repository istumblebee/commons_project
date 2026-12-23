// Chairs, menus, validation messages, path finding: no running simulation needed.
const test = require('node:test'), assert = require('node:assert');
const { E, DefaultLayouts, build, smallRoom, stackedRooms, Solid } = require('./helpers.js');
const codes = L => E.validate(L).map(i => i.code);
const change = (L, f) => { f(L.floors[0], L); return L; };

test('chairSpots: count, spacing, sides and facing', () => {
    const table = (o) => ({ id: 't', x: 100, y: 100, w: 120, h: 60, rot: 0, shape: 'rect', seats: 0, sides: 'nesw', ...o });
    assert.equal(E.chairSpots(table({ seats: 4 }), 50).length, 4);
    assert.equal(E.chairSpots(table({ w: 35, h: 35, seats: 2 }), 50).length, 2);
    assert.ok(E.chairSpots(table({ seats: 99 }), 50).length < 99, 'never more than fit');
    const ns = E.chairSpots(table({ sides: 'ns' }), 50);
    assert.ok(ns.length >= 2 && ns.every(p => p.y < 2 || p.y > 3.2), 'only the named sides');
    for (const rot of [0, 30, 90]) for (const shape of ['rect', 'round']) {
        const t = table({ rot, shape, h: shape === 'round' ? 120 : 60 }), box = E.boxOf(t, 50), S = E.chairSpots(t, 50);
        S.forEach((p, i) => {
            assert.ok(shape === 'round' ? Math.hypot(p.x - box.cx, p.y - box.cy) > box.hw + 0.3 : E.sdBox(box, p.x, p.y) > 0.3);
            assert.ok((box.cx - p.x) * p.fx + (box.cy - p.y) * p.fy > 0, 'faces the table');
            for (const q of S.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 0.45);
        });
    }
});

test('who can eat what', () => {
    const [vegan, cheese, beef, halal] = [{ veg: 'vegan', gf: true }, { veg: 'vegetarian' }, { veg: 'meat' }, { veg: 'meat', halal: true, gf: true }];
    const ok = { omnivore: [1, 1, 1, 1], vegetarian: [1, 1, 0, 0], vegan: [1, 0, 0, 0], halal: [1, 1, 0, 1], glutenfree: [1, 0, 0, 1] };
    for (const d of E.DIETS) assert.deepEqual([vegan, cheese, beef, halal].map(i => +E.canEat(d, i)), ok[d], d);
});

test('people only take food that suits them', () => {
    const L = smallRoom(); L.floors[0].stations[0].menu = [build.dish('Steak', 'meat', { gf: false, halal: false, pop: 9 }), build.dish('Curry', 'vegan', { gf: false })];
    const sim = new E.Sim(L, { durationMin: 15, arrivalRates: [6], dietMix: { omnivore: 1, vegan: 1, glutenfree: 1 } }, { seed: 1 });
    while (!sim.done) { sim.step(0.2); for (const a of sim.agents) if (a.item) assert.ok(E.canEat(a.diet, a.item)); }
    const r = Object.fromEntries(sim.report().diets.map(d => [d.diet, d]));
    assert.equal(r.glutenfree.served, 0); assert.ok(r.glutenfree.hungry > 0); assert.ok(r.vegan.served > 0);
});

test('the shipped layouts have no errors or warnings', () => {
    for (const L of [DefaultLayouts.secondFloorOnly(), DefaultLayouts.commons()]) assert.deepEqual(E.validate(L).filter(i => i.level !== 'info'), []);
});

test('validate() finds each problem', () => {
    const seal = f => f.walls.push(build.wall('w', 4, 0, 0.3, 14));
    const table = {
        'no-entrance': change(smallRoom(), f => { f.entrances = []; }),
        'no-exit': change(smallRoom(), f => { f.exits = []; }),
        'door-blocked': change(smallRoom(), f => f.walls.push(build.wall('w', -2, 2, 6.2, 6.5))),
        'station-unreachable': change(smallRoom(), seal),
        'no-food': change(smallRoom(), f => { f.stations.shift(); }),
        'no-dish': change(smallRoom(), f => { f.stations.pop(); }),
        'no-menu': change(smallRoom(), f => { f.stations[0].menu = []; }),
        'diet-gap': change(smallRoom(), f => { f.stations[0].menu = [build.dish('Steak', 'meat')]; }),
        'queue-blocked': change(smallRoom(), f => f.walls.push(build.wall('w', 9, 1.8, 0.3, 1.5))),
        'queue-short': build.layout([build.floor('t', 2.4, 1.9, { stations: [build.station('a', 'food', 1, 0.1, 1, 0.4, [[1.2, 1.2], [1.8, 1.2]])], entrances: [build.door('i', 0.5, 1.5)], exits: [build.door('o', 0.5, 1)] })]),
        'servers-dont-fit': change(smallRoom(), f => { f.stations[1].servers = 12; }),
        'seats-lost': change(smallRoom(), f => f.walls.push(build.wall('w', 4.5, 3.9, 2.2, 1))),
        'no-seats': change(smallRoom(), f => { f.tables = []; }),
        'connector-floors': change(smallRoom(), (f, L) => L.connectors.push(build.connector('c', 'stairs', ['ground', 1, 1, 1, 1, 's'], ['nowhere', 1, 1, 1, 1, 's']))),
        'connector-blocked': change(stackedRooms(2), f => f.walls.push(build.wall('w', 11.5, 3.5, 2.5, 4))),
        'floor-cut-off': change(stackedRooms(2), (f, L) => { L.connectors = []; }),
        'no-way-out': stackedRooms(2, { stairDir: 'up', elevator: false })
    };
    for (const [code, L] of Object.entries(table)) assert.ok(codes(L).includes(code), `${code} not in [${codes(L)}]`);
    assert.deepEqual(codes(smallRoom()), []);
    for (const L of Object.values(table)) for (const i of E.validate(L)) {
        assert.ok(i.msg && ['error', 'warn', 'info'].includes(i.level));
        assert.doesNotMatch(i.msg, /\b0 people|\b1 (people|chairs)|1 of \d+ servers fit\b|undefined|NaN/, i.msg);
    }
});

test('counts read as English', () => {
    // walls ever closer to the front of the line: nobody, one person, several
    const msgs = [7.1, 7.3, 7.6, 7.9, 8.2, 8.6, 9.5].map(x => E.validate(change(smallRoom(), f => f.walls.push(build.wall('w', x + 0.2, 1.9, 0.1, 0.8)))).filter(i => i.code === 'queue-blocked').map(i => i.msg)[0]).filter(Boolean);
    assert.ok(msgs.some(m => /right at the front\./.test(m)), msgs.join('\n'));
    assert.ok(msgs.some(m => /after 1 person\./.test(m)), msgs.join('\n'));
    assert.ok(msgs.some(m => /after [2-9] people\./.test(m)), msgs.join('\n'));
    const fit = E.validate(change(smallRoom(), f => { f.stations[1].w = 20; f.stations[1].servers = 3; })).find(i => i.code === 'servers-dont-fit');
    assert.match(fit.msg, /^Only 1 of 3 servers fits /);
});

test('paths go round walls and never through them', () => {
    const L = DefaultLayouts.secondFloorOnly(), g = new E.World(L).floors[0].grid, solid = new Solid(L), R = E.makeRng(3);
    let n = 0;
    for (let k = 0; k < 400; k++) {
        const p = g.legal(R.range(0, g.w), R.range(0, g.h), 0.1), q = g.legal(R.range(0, g.w), R.range(0, g.h), 0.1);
        const path = p && q && E.findPath(g, p.x, p.y, q.x, q.y); if (!path) continue;
        n++; let x = p.x, y = p.y;
        for (const w of path) { const d = Math.hypot(w.x - x, w.y - y), m = Math.ceil(d / 0.05); for (let i = 0; i <= m; i++) assert.ok(solid.at(0, x + (w.x - x) * i / (m || 1), y + (w.y - y) * i / (m || 1)).d > 0.1); x = w.x; y = w.y; }
    }
    assert.ok(n > 50);
});

test('things outside the plan are reported', () => {
    assert.ok(codes(change(smallRoom(), f => { f.stations[0].x = -900; })).includes('outside-plan'));
    assert.ok(codes(change(stackedRooms(2), (f, L) => { for (const e of L.connectors[0].ends) e.y = f.height + 200; })).includes('outside-plan'));
    for (const k of ['commons', 'secondFloorOnly']) assert.ok(!codes(DefaultLayouts[k]()).includes('outside-plan'));
});
