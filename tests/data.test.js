// Saved data, undo, and what the lab says about a day: no browser needed.
const test = require('node:test'), assert = require('node:assert/strict');
const { DiningEngine } = require('../web/js/engine.js'), { DefaultLayouts } = require('../web/js/default-layout.js');
Object.assign(globalThis, { DiningEngine, DefaultLayouts });
const { Layout } = require('../web/js/layout.js'); globalThis.Layout = Layout; const { Lab } = require('../web/js/lab.js');
const { smallRoom, stackedRooms } = require('./helpers.js');

const copy = o => JSON.parse(JSON.stringify(o));
// a stand-in for the browser's storage; `room` = characters it can hold
function storage(start, room) {
    const m = new Map(Object.entries(start || {})), size = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
    return { m, getItem: k => m.has(k) ? m.get(k) : null, removeItem: k => { m.delete(k); },
        setItem: (k, v) => { const was = m.get(k); m.set(k, String(v)); if (size() > (room || Infinity)) { was == null ? m.delete(k) : m.set(k, was); const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } } };
}
function open(store) { // a freshly loaded page
    Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
    const L = Object.assign(Object.create(Layout), { data: null, settings: null, saveError: null, _listeners: [], _undo: [], _redo: [], _images: new Map(), _last: null });
    L.init(); return L;
}
const V2 = 'diningSim.layout.v2', V2SET = 'diningSim.settings.v2';
const v2 = () => ({ world: { width: 1000, height: 800, pxPerMeter: 40 }, image: { src: '../assets/floorplan.png', opacity: 0.4, visible: true },
    walls: [{ id: 'w1', kind: 'rect', x: 1, y: 2, w: 30, h: 40 }, { id: 'w2', kind: 'line', pts: [{ x: 0, y: 0 }, { x: 90, y: 0 }], thick: 30 }],
    stations: [{ id: 's1', name: 'Tacos', color: '#ff0000', x: 100, y: 100, w: 200, h: 40, servers: 3, serviceMean: 33, serviceSd: 4, isDishReturn: false, isDessert: false, queue: [{ x: 200, y: 180 }, { x: 200, y: 400 }], menu: [{ name: 'Bean taco', veg: 'vegan', gf: true, halal: false, pop: 4 }] },
        { id: 's2', name: 'Trays', color: '#00ff00', x: 500, y: 100, w: 90, h: 40, servers: 1, serviceMean: 8, serviceSd: 3, isDishReturn: true, menu: [], queue: [{ x: 540, y: 180 }, { x: 540, y: 300 }] }],
    tables: [{ id: 't1', x: 300, y: 500, w: 78, h: 78, seats: 6 }], entrances: [{ id: 'e1', x: 50, y: 600, name: 'North door', weight: 2 }], exits: [{ id: 'x1', x: 60, y: 700, name: 'Out' }] });
const hostile = () => ({ version: 3, floors: [null, 7, { id: '__proto__', name: { a: 1 }, width: 1e12, height: 'x', pxPerMeter: 0.0001, image: { src: 'javascript:alert(1)', opacity: 'NaN' },
    walls: [null, { kind: 'line', pts: [{ x: 1 }] }, { kind: 'line', pts: [{ x: '3', y: null }, { x: 1e300, y: -1e300 }], thick: -5 }, { id: 'a', x: 'abc', y: NaN, w: -4, h: Infinity }],
    stations: [{ id: 'a', name: '<img src=x onerror=alert(1)>', color: 'red;}', servers: 1e9, serviceMean: 'soon', serviceSd: -1, x: '12', closed: 'false', queue: 'none', menu: [{ name: 5, veg: 'fish', gf: 'false', pop: 1e9 }, 'soup'] }],
    tables: { length: 3 }, entrances: [{ id: 'a', weight: -3 }], exits: 'none' }],
    connectors: [{ ends: [{ floor: 'a' }] }, { ends: [{ floor: 'gone' }, { floor: 'a' }] }, 4] });

test('version 2: any change to the old layout is carried over, the untouched one is not', () => {
    const base = v2(); // what counts is that it is not the old starting layout
    const L = open(storage({ [V2]: JSON.stringify(base), [V2SET]: JSON.stringify({ openTime: '10:30', durationMin: 90, arrivalRates: [1, 2, 3], patienceMin: 6 }) })), f = L.data.floors[0];
    assert.equal(L.data.floors.length, 1);
    for (const [k, list] of [['walls', f.walls], ['stations', f.stations], ['tables', f.tables], ['entrances', f.entrances], ['exits', f.exits]]) for (const o of base[k]) {
        const n = list.find(q => q.id === o.id); assert.ok(n, k + ' ' + o.id + ' was lost');
        for (const p of Object.keys(o)) if (!/^is/.test(p)) assert.deepEqual(n[p], o[p], `${o.id}.${p}`);
    }
    assert.equal(f.stations[1].kind, 'dish'); assert.equal(f.pxPerMeter, 40); assert.equal(f.image.opacity, 0.4);
    assert.equal(L.settings.openTime, '10:30'); assert.deepEqual(L.settings.arrivalRates, [1, 2, 3]); assert.equal(L.settings.pDrink, 0.35);
    // files written by version 2, with and without settings, with no scale at all
    const { world, ...bare } = v2();
    for (const o of [{ layout: v2(), settings: {} }, v2(), bare]) { L.importJSON('\uFEFF' + JSON.stringify(o)); assert.equal(L.data.floors[0].stations[0].name, 'Tacos'); }
});

// the starting layout exactly as version 2 saved it, zipped
const OLD_START = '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';
test('version 2: the old starting layout is recognised, but one renamed dish makes it the user\'s own', () => {
    const d = JSON.parse(require('node:zlib').inflateSync(Buffer.from(OLD_START, 'base64')));
    assert.notEqual(open(storage({ [V2]: JSON.stringify(d) })).data.floors[0].stations.length, 0);
    assert.equal(Layout._isOldDefault(d), true);
    for (const edit of [c => { c.stations[0].menu[0].name = 'Bison burger'; }, c => { c.entrances[0].x += 1; }, c => { c.exits = []; }, c => { c.world.pxPerMeter = 41; }, c => { c.tables[0].seats = 2; }, c => { c.image.src = 'data:image/png;base64,AA'; }]) {
        const c = copy(d); edit(c); assert.equal(Layout._isOldDefault(c), false, String(edit));
    }
});

// [one floor, two floors]: the built-in halls of edition 1 exactly as they were saved, zipped
const OLD_HALLS = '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';
const oldHalls = () => JSON.parse(require('node:zlib').inflateSync(Buffer.from(OLD_HALLS, 'base64')));
test('an unedited old built-in hall is replaced by the new one; an edited one is kept, and the new one is offered', () => {
    const KEY = 'diningSim.v3', now = JSON.stringify(Layout.preset('commons')), put = (layout, more) => storage({ [KEY]: JSON.stringify({ layout, settings: { patienceMin: 7 }, ...more }) });
    for (const old of oldHalls()) {
        const st0 = put(old), L = open(st0); assert.equal(JSON.stringify(L.data), now); assert.equal(L.hallReplaced, true); assert.equal(L.newHallAvailable, false); assert.equal(L.settings.patienceMin, 7); assert.equal(L.canUndo(), false); assert.equal(open(st0).hallReplaced, false); assert.equal(JSON.stringify(open(st0).data), now);
        const seen = copy(old); seen.floors[0].image.opacity = 0.2; seen.floors[0].image.visible = false; assert.equal(JSON.stringify(open(put(seen)).data), now);
        for (const edit of [l => { l.floors[0].name = 'Level 2'; }, l => { l.floors[0].tables[3].x += 1; }, l => { l.floors[0].stations[0].menu.pop(); }, l => { l.floors[0].stations[3].servers = 2; }, l => { l.floors[0].restrooms = [{ x: 1, y: 1, w: 200, h: 200 }]; }]) {
            const mine = copy(old); edit(mine); const st = put(mine); let M = open(st);
            assert.deepEqual(M.data.floors[0].tables, Layout.normalize(mine).floors[0].tables); assert.equal(M.data.floors[0].name, mine.floors[0].name); assert.equal(M.newHallAvailable, true, String(edit));
            M.data.floors[0].tables[0].x = 5; M.changed(); M = open(st); assert.equal(M.newHallAvailable, true); assert.equal(M.data.floors[0].tables[0].x, 5);     // still offered next time
            const other = open(st); other.dismissNewHall(); assert.equal(other.newHallAvailable, false); assert.equal(open(st).newHallAvailable, false); assert.equal(open(st).data.floors[0].tables[0].x, 5);
            M.loadPreset('commons'); assert.equal(M.newHallAvailable, false); assert.equal(open(st).newHallAvailable, false); assert.equal(JSON.stringify(open(st).data), now);
        }
        assert.equal(open(put(old, { hall: Layout.HALL })).newHallAvailable, false); assert.equal(open(put(old, { hall: Layout.HALL })).data.floors[0].id, 'fl-main');     // opened on purpose from a file
    }
    assert.equal(open(put(smallRoom())).newHallAvailable, false);     // somebody's own plan has nothing to do with the hall
    const v = open(storage({ [V2]: JSON.stringify(v2()) })); assert.equal(v.newHallAvailable, true);     // an edited version-2 hall
    for (const n of ['commons', 'secondFloor', 'twoFloor', '', undefined]) assert.ok(Layout.preset(n).floors.length);
    assert.equal(JSON.stringify(Layout.preset('no such name')), now);
});

test('the whole building starts with twice the crowd, and numbers somebody chose are left alone', () => {
    const one = Layout.defaultSettings().arrivalRates, two = one.map(v => v * 2), rates = L => L.settings.arrivalRates, KEY = 'diningSim.v3';
    const L = open(storage({})); assert.deepEqual(rates(L), two); assert.deepEqual(Layout.defaultSettings().arrivalRates, one);
    const was = L._snap(); L.loadPreset('secondFloor'); assert.deepEqual(rates(L), one); assert.deepEqual(L.startSettings().arrivalRates, one);
    L.undo(); assert.equal(L._snap(), was); assert.deepEqual(rates(L), two); assert.equal(L.data.floors.length, 2); assert.deepEqual(L.startSettings().arrivalRates, two); L.redo(); assert.deepEqual(rates(L), one); L.loadPreset('commons'); assert.deepEqual(rates(L), two);
    for (const mine of [one.map((v, i) => i ? v : 3), one.slice(1), two.map(v => v / 4), [5]]) { L.settings.arrivalRates = mine; L.changed('settings'); for (const n of ['secondFloor', 'commons']) { L.loadPreset(n); assert.deepEqual(rates(L), mine); } }
    L.settings.arrivalRates = one; L.settings.binMin = 30; L.loadPreset('commons'); assert.deepEqual(rates(L), one);     // the same numbers, but for another length of time
    L.importJSON(JSON.stringify({ layout: DefaultLayouts.commons(), settings: { arrivalRates: one } })); assert.deepEqual(rates(L), one);
    const start = r => open(storage({ [KEY]: JSON.stringify({ layout: oldHalls()[0], settings: { arrivalRates: r } }) })); assert.deepEqual(rates(start(one)), two); assert.deepEqual(rates(start([4, 4])), [4, 4]);
    const mine = oldHalls()[0]; mine.floors[0].name = 'Mine'; assert.deepEqual(rates(open(storage({ [KEY]: JSON.stringify({ layout: mine, settings: { arrivalRates: one } }) }))), one);
});

test('nothing in the built-in halls is lost by cleaning or by saving and loading', () => {
    const lost = (a, b, at) => { if (a && typeof a === 'object') return Object.keys(a).flatMap(k => b && typeof b === 'object' && k in b ? lost(a[k], b[k], at + '.' + k) : [at + '.' + k + ' is gone']); return a === b ? [] : [`${at}: ${a} became ${b}`]; };
    for (const make of [DefaultLayouts.commons, DefaultLayouts.secondFloorOnly]) {
        const raw = make(), clean = Layout.normalize(copy(raw)); assert.deepEqual(lost(raw, clean, '').filter(t => !/capacity: 0 became 1$/.test(t)), []);     // car size, which means nothing for stairs
        const st = storage({}), L = open(st); L.importJSON(JSON.stringify({ layout: raw })); assert.deepEqual(open(st).data, clean); L.importJSON(L.exportJSON()); assert.deepEqual(L.data, clean);
    }
    const kept = v => { const l = copy(DefaultLayouts.commons()); l.connectors[0].appeal = v; return Layout.normalize(l).connectors[0].appeal; };
    assert.deepEqual([1.25, 1, undefined, 9, 0, 'x'].map(kept), [1.25, undefined, undefined, 2, 0.5, undefined]);
});

test('walk-along counters and restrooms: kept, cleaned, and filled in for older files', () => {
    const st = o => ({ x: 100, y: 100, w: 400, h: 50, queue: [{ x: 120, y: 200 }, { x: 120, y: 400 }], ...o }), norm = (s, r) => Layout.normalize({ floors: [{ width: 1000, height: 800, stations: s, restrooms: r }] }).floors[0];
    let f = norm([st({ style: 'walkalong', startEnd: 'right' }), st(), st({ style: 'buffet', startEnd: 3 })]);
    assert.deepEqual(f.stations.map(s => s.style + ' ' + s.startEnd), ['walkalong right', 'counter auto', 'counter auto']); assert.deepEqual(f.restrooms, []);
    f = norm([], [{ id: 'a', name: 'WC', kind: 'women', x: 1, y: 2, w: 200, h: 150, rot: 30, side: 'e', doorAt: 0.2, stalls: 6, meanSec: 170 }, { id: 'a', kind: 'x', side: 'up', doorAt: 9, stalls: 0, meanSec: 'long', w: -3 }, null, 5]);
    assert.deepEqual(f.restrooms[0], { id: 'a', name: 'WC', kind: 'women', x: 1, y: 2, w: 200, h: 150, rot: 30, side: 'e', doorAt: 0.2, stalls: 6, meanSec: 170 });
    const b = f.restrooms[1]; assert.equal(f.restrooms.length, 2); assert.notEqual(b.id, 'a'); assert.deepEqual([b.kind, b.side, b.doorAt, b.stalls, b.meanSec, b.name], ['all', 's', 1, 1, Layout.RESTROOM_SEC, 'Restroom']);
    const L = open(storage({})); L.loadPreset('commons'); for (const f of L.data.floors) f.restrooms = []; const names = ['men', 'women', 'all', 'men', 'all'].map(kind => { const r = L.makeRestroom({ x: 1, y: 1, w: 200, h: 150 }, 'n', { kind }); L.data.floors[0].restrooms.push(r); return r.name; });
    assert.deepEqual(names, ['Men\'s restroom', 'Women\'s restroom', 'Restroom', 'Men\'s restroom 2', 'Restroom 2']);
    const up = L.addFloor(); assert.deepEqual(up.restrooms, []); up.restrooms.push(L.makeRestroom({ x: 5, y: 5, w: 90, h: 90 })); L.changed();
    assert.deepEqual(Layout.normalize(copy(L.data)), L.data); L.importJSON(L.exportJSON()); assert.equal(L.data.floors.length, up ? L.data.floors.length : 0); assert.equal(L.floor(up.id).restrooms.length, 1);
    L.removeFloor(up.id); L.changed(); L.undo(); assert.equal(L.floor(up.id).restrooms.length, 1);
    const d = Layout.defaultSettings(); if ('pRestroom' in d) { assert.equal(Layout.cleanSettings({}).pRestroom, d.pRestroom); assert.equal(Layout.cleanSettings({ pRestroom: 0 }).pRestroom, 0); assert.equal(Layout.cleanSettings({ pRestroom: 4 }).pRestroom, 1); }
});

test('walk-along counters: left and right are as seen facing the counter, whichever way it is turned', () => {
    const f = { width: 2000, height: 2000, pxPerMeter: 50 }, near = (p, x, y) => assert.ok(Math.hypot(p.x - x, p.y - y) < 1, JSON.stringify([p, x, y]));
    const s = (q, o) => ({ x: 800, y: 900, w: 400, h: 50, rot: 0, startEnd: 'auto', queue: [q], ...o });
    // people below the counter look up the page: left is left
    let w = Layout.walkOf(f, s({ x: 850, y: 1000 })); assert.deepEqual([w.side, w.end], ['s', 'left']); near(w.start, 812.5, 971); near(w.stop, 1187.5, 971); assert.equal(w.len, 8);
    w = Layout.walkOf(f, s({ x: 850, y: 1000 }, { startEnd: 'right' })); near(w.start, 1187.5, 971);
    // people above it look down: left is on the right of the page
    w = Layout.walkOf(f, s({ x: 1100, y: 850 })); assert.deepEqual([w.side, w.end], ['n', 'left']); near(w.start, 1187.5, 879);
    // a line past the end still belongs to a long side
    assert.equal(Layout.walkOf(f, s({ x: 700, y: 960 })).side, 's'); assert.equal(Layout.walkOf(f, s({ x: 700, y: 890 })).side, 'n');
    // upright, by size or by turning
    w = Layout.walkOf(f, { ...s({ x: 1100, y: 1000 }), x: 900, y: 800, w: 50, h: 400 }); assert.deepEqual([w.side, w.end], ['e', 'left']); near(w.start, 971, 1187.5);
    w = Layout.walkOf(f, s({ x: 900, y: 800 }, { rot: 90 })); assert.deepEqual([w.side, w.end], ['s', 'left']); near(w.start, 954, 737.5);
    for (const side of 'ns') for (const end of ['left', 'right']) for (const how of [0, 1]) for (const rot of [0, 37]) {
        const q = s({ x: 0, y: 0 }, { rot, queue: Layout.walkLine(f, s({ x: 0, y: 0 }, { rot }), side, end, how) }), v = Layout.walkOf(f, q); assert.deepEqual([v.side, v.end], [side, end]); near(q.queue[0], v.front.x, v.front.y);
    }
});

test('normalize: broken and hostile files come out clean, and clean data comes out unchanged', () => {
    const n = Layout.normalize(hostile()), f = n.floors[0], s = f.stations[0];
    assert.deepEqual(Layout.normalize(copy(n)), n);
    assert.equal(n.connectors.length, 0); assert.notEqual(f.id, '__proto__'); assert.equal(f.image.src, ''); assert.equal(f.walls.length, 2);
    assert.equal(s.servers, 20); assert.equal(s.serviceMean, 45); assert.equal(s.closed, false); assert.equal(s.menu.length, 1); assert.equal(s.menu[0].gf, false); assert.equal(s.x, 12); assert.equal(s.color, '#4fc3f7');
    const ids = [f.id, ...['walls', 'stations', 'tables', 'entrances', 'exits'].flatMap(k => f[k].map(o => o.id))]; assert.equal(new Set(ids).size, ids.length);
    assert.doesNotMatch(JSON.stringify(n), /null/);
    for (const l of [...Object.values(DefaultLayouts).filter(f => typeof f === 'function').map(f => f()), smallRoom(), stackedRooms(4)]) { const c = Layout.normalize(l); assert.deepEqual(Layout.normalize(copy(c)), c); }
    for (const src of ['//evil.example/x.png', 'http://evil.example/x.png', 'javascript:alert(1)', '/\\evil', 7]) assert.equal(Layout.normalize({ floors: [{ image: { src } }] }).floors[0].image.src, '', src);
    for (const src of ['../assets/floorplan.png', 'plan.jpg', 'data:image/webp;base64,AA']) assert.equal(Layout.normalize({ floors: [{ image: { src } }] }).floors[0].image.src, src);
});

test('normalize: thin walls and tiny scales survive, floors stay small enough to simulate', () => {
    const w = Layout.normalize({ floors: [{ pxPerMeter: 50, walls: [{ x: 1, y: 1, w: 2.5, h: 100 }] }] }).floors[0].walls[0]; assert.equal(w.w, 2.5); // 5 cm
    for (const [width, height] of [[20000, 20000], [3125, 2600], [20000, 100], [100, 100]]) {
        const f = Layout.normalize({ floors: [{ width, height, pxPerMeter: 0.01 }] }).floors[0]; assert.equal(f.width, width);
        assert.ok(f.width * f.height / f.pxPerMeter ** 2 <= Layout.MAX_M2 + 1, `${width} x ${height}`);
    }
});

test('normalize: stairs listed upside down are turned over with their direction', () => {
    const l = stackedRooms(2, { stairDir: 'up', elevator: false }), c = l.connectors[0], low = c.ends[0].floor; c.ends.reverse(); c.dir = 'down';
    const n = Layout.normalize(l).connectors[0]; assert.equal(n.ends[0].floor, low); assert.equal(n.dir, 'up');
});

test('cleanSettings: nonsense becomes the default, and clean settings stay as they are', () => {
    const d = Layout.defaultSettings(), S = Layout.cleanSettings({ openTime: '99:99', durationMin: 1e9, binMin: 0, arrivalRates: ['3', null, -4, 'x', 1e9, NaN], dietMix: { vegan: 'lots', omnivore: Infinity }, pGroup: 7, walkSpeed: true, eatMaxMin: 1e6, patienceMin: '4' });
    assert.equal(S.openTime, d.openTime); assert.equal(S.durationMin, 1440); assert.equal(S.binMin, 1); assert.deepEqual(S.arrivalRates, [3, 0, 0, 0, 200, 0]);
    assert.deepEqual(S.dietMix, d.dietMix); assert.equal(S.pGroup, 1); assert.equal(S.walkSpeed, d.walkSpeed); assert.equal(S.eatMaxMin, 240); assert.equal(S.patienceMin, 4);
    for (const s of [S, d, null, 'x', [], { arrivalRates: {} }]) { const c = Layout.cleanSettings(s); assert.deepEqual(Layout.cleanSettings(copy(c)), c); }
    assert.deepEqual(Layout.cleanSettings(copy(d)), d);
});

test('opening a file that is not a layout says so and changes nothing', () => {
    const L = open(storage()), was = JSON.stringify(L.data);
    for (const t of ['', '{', 'null', '7', '[]', '{}', '"x"', '{"layout":"x"}', '{"layout":{}}', '{"floors":{}}', '{"world":{}}', '{"floors":[]}', '{"floors":[null]}', '{"layout":{"floors":[1]}}'])
        assert.throws(() => L.importJSON(t), e => /not a saved layout|no floors/.test(e.message), t);
    assert.equal(JSON.stringify(L.data), was); assert.equal(L.canUndo(), false);
});

test('a damaged autosave is set aside, and older work is used if there is any', () => {
    const st = storage({ 'diningSim.v3': '{"layout":{"floors":[{"na', [V2]: JSON.stringify(v2()) }), L = open(st);
    assert.equal(L.data.floors[0].stations[0].name, 'Tacos'); L.changed();
    assert.equal(st.m.get('diningSim.v3.damaged'), '{"layout":{"floors":[{"na');
});

test('undo and redo bring back pictures, floors and settings exactly', () => {
    const L = open(storage()), pic = 'data:image/png;base64,' + 'A'.repeat(5000), states = [L._snap()], step = (fn, w) => { fn(); L.changed(w); states.push(L._snap()); };
    step(() => { L.data.floors[0].image.src = pic; }); step(() => { L.addFloor('Up'); });
    step(() => { const [a, b] = L.data.floors; L.data.connectors.push(L.makeConnector('stairs', a.id, b.id, { x: 10, y: 10, w: 90, h: 90 }, 's')); });
    step(() => { L.settings.patienceMin = 3; }, 'settings'); step(() => { L.removeFloor(L.data.floors[1].id); }); assert.equal(L.data.connectors.length, 0);
    step(() => { L.data.floors[0].image.src = ''; });
    for (let i = states.length - 2; i >= 0; i--) { L.undo(); assert.equal(L._snap(), states[i], 'undo ' + i); }
    assert.equal(L.undo(), false);
    for (let i = 1; i < states.length; i++) { L.redo(); assert.equal(L._snap(), states[i], 'redo ' + i); }
    L.undo(); assert.equal(L.data.floors[0].image.src, pic);
    // pictures that no undo step needs any more are let go
    for (let i = 0; i < 120; i++) { L.data.floors[0].image.src = pic + i; L.changed(); } assert.ok(L._images.size <= 82, String(L._images.size));
    L.undo(); assert.equal(L.data.floors[0].image.src, pic + 118);
});

test('full or missing storage: the drawing is still saved, and the message is true', () => {
    const big = 'data:image/png;base64,' + 'A'.repeat(300000);
    let st = storage({}, 200000), L = open(st); L.data.floors[0].image.src = big; L.data.floors[0].tables[0].x = 1234; L.changed();
    assert.match(L.saveError, /picture is too big/); assert.equal(L.data.floors[0].image.src, big);
    assert.equal(open(st).data.floors[0].tables[0].x, 1234);
    // moving up from version 2 with a big picture: both copies do not fit, one does
    const old = v2(); old.image.src = big; st = storage({ [V2]: JSON.stringify(old) }, 400000); L = open(st); L.changed(); assert.equal(L.saveError, null); assert.equal(open(st).data.floors[0].image.src, big);
    const no = () => { throw new Error('denied'); }; L = open({ getItem: no, setItem: no, removeItem: no }); L.data.floors[0].name = 'X'; L.changed(); assert.match(L.saveError, /does not let/); assert.ok(L.undo());
});

test('two tabs: a change in one is followed by the other and can be undone there', () => {
    const st = storage(), a = open(st), b = open(st); let told = 0; b.on(() => told++);
    a.data.floors[0].name = 'From A'; a.changed(); b._follow(st.m.get('diningSim.v3')); assert.equal(b.data.floors[0].name, 'From A'); assert.equal(told, 1);
    b._follow(st.m.get('diningSim.v3')); assert.equal(told, 1); b._follow('{"layout":'); assert.equal(b.data.floors[0].name, 'From A');
    b.undo(); assert.notEqual(b.data.floors[0].name, 'From A');
});

test('connector names stay unique after one is deleted', () => {
    const L = open(storage({})); if (L.data.floors.length < 2) L.addFloor(); const [a, b] = L.data.floors, r = { x: 9, y: 9, w: 99, h: 99 }, add = () => { const c = L.makeConnector('stairs', a.id, b.id, r, 's'); L.data.connectors.push(c); return c; };
    const x = add(); add(); L.data.connectors.splice(L.data.connectors.indexOf(x), 1); add(); const n = L.data.connectors.map(c => c.name); assert.equal(new Set(n).size, n.length);
});

// ---------------------------------------------------------------- lab
const SET = o => Layout.cleanSettings({ durationMin: 30, arrivalRates: [4, 4], ...o });
const day = (l, s, seed) => DiningEngine.run(l, s, { seed: seed || 101, dt: Lab.DT }).report();
const wordsOk = list => { for (const f of list) { const t = f.title + ' ' + f.detail; assert.doesNotMatch(t, /NaN|undefined|Infinity|null|(?<![\d.])1 (students|people|minutes|seconds|times|seats were)\b|^ | {2}/, t); assert.ok(f.detail.trim()); } return list; };

test('lab: without workers, or with workers that die, the results are the same and complete', async () => {
    const jobs = Lab.seeds(3).map(seed => ({ layout: smallRoom(), settings: SET({ durationMin: 10 }), seed })), want = jobs.map(j => day(j.layout, j.settings, j.seed));
    const slim = r => JSON.stringify(r);
    assert.deepEqual((await Lab.run(jobs)).map(slim), want.map(slim));
    for (const kind of ['throws', 'fails later', 'dies after one']) {
        globalThis.Worker = class { constructor() { if (kind === 'throws') throw new Error('blocked'); if (kind === 'fails later') setTimeout(() => this.onerror({})); }
            postMessage(j) { this.n = (this.n || 0) + 1; if (kind === 'dies after one') setTimeout(() => this.n > 1 ? this.onerror({}) : this.onmessage({ data: { report: day(j.layout, j.settings, j.seed) } })); } terminate() { this.over = true; } };
        const seen = []; assert.deepEqual((await Lab.run(jobs, (d, t) => seen.push(d + '/' + t))).map(slim), want.map(slim), kind); assert.deepEqual(seen, ['1/3', '2/3', '3/3']);
    }
    delete globalThis.Worker;
});

test('lab: cancelling stops every run, and edits during a run do not leak in', async () => {
    const l = smallRoom(), jobs = Lab.seeds(2).map(seed => ({ layout: l, settings: SET(), seed })), a = Lab.run(jobs), b = Lab.run(jobs); setTimeout(() => Lab.cancel(), 5);
    await assert.rejects(a, /cancelled/); await assert.rejects(b, /cancelled/);
    const s = SET({ durationMin: 10 }), want = day(smallRoom(), s, 101), run = Lab.run([{ layout: l, settings: s, seed: 101 }]); l.floors[0].stations = []; s.arrivalRates = [];
    assert.equal(JSON.stringify((await run)[0]), JSON.stringify(want)); assert.equal(Lab._active.size, 0);
});

test('lab: turning students away, stranding them or taking away seats never looks better', () => {
    const r = { entered: 100, fed: 100, hungry: 0, forced: 0, toGo: 0, avgWaitTotal: 300, seatWaitT: 0 }, p = o => Lab.pain({ ...r, ...o });
    assert.ok(p({ fed: 90, hungry: 10, avgWaitTotal: 90 }) > p({})); assert.ok(p({ fed: 90, forced: 10, avgWaitTotal: 90 }) > p({})); assert.ok(p({ toGo: 10, avgWaitTotal: 240 }) > p({}));
    assert.ok(p({ avgWaitTotal: 200 }) < p({})); assert.equal(Lab.pain({ ...r, entered: 0, fed: 0, avgWaitTotal: 0 }), 0);
    // for real: close the busier of two food stations, or remove most tables
    const two = f => { const l = smallRoom(), q = l.floors[0].stations; q.push({ ...copy(q[0]), id: 'cold', name: 'cold', x: 850, y: 100, w: 60, h: 250, servers: 1, serviceMean: 30, queue: [{ x: 790, y: 200 }, { x: 790, y: 400 }] }); if (f) f(l); return l; }, S = SET({ arrivalRates: [7, 7] });
    const avg = l => Lab.mean([101, 118].map(seed => day(l, S, seed))).pain, base = avg(two());
    for (const id of ['hot', 'cold']) assert.ok(avg(two(l => { l.floors[0].stations.find(s => s.id === id).closed = true; })) > base, 'closing ' + id);
    assert.ok(avg(two(l => { l.floors[0].tables.length = 3; })) > base, 'fewer tables');
});

test('lab: "spread out the rush" keeps the number of students, whatever the bars look like', () => {
    const total = s => { let n = 0; for (let t = 0; t < s.durationMin * 10; t++) n += (s.arrivalRates[Math.floor(t / 10 / s.binMin)] || 0) / 10; return n; };
    for (const o of [{}, { durationMin: 60 }, { durationMin: 100 }, { durationMin: 180, arrivalRates: [9, 2] }, { durationMin: 5, binMin: 60, arrivalRates: [3] }, { arrivalRates: [0] }]) {
        const s = Layout.cleanSettings({ ...o }), f = Lab.flatter(s, 0.35); assert.ok(Math.abs(total(f) - total(s)) < total(s) * 1e-3 + 1e-9, JSON.stringify(o));
    }
});

test('lab: findFixes ranks real gains first and never offers a server who does not fit', async () => {
    const l = smallRoom(), hot = l.floors[0].stations[0]; hot.servers = 1; hot.serviceMean = 40;
    const { base, fixes } = await Lab.findFixes(l, SET({ arrivalRates: [3, 3] }));
    assert.ok(base.entered > 50 && base.runs === 3); assert.match(fixes[0].id, /^(srv|fast):hot$/); assert.equal(fixes[0].sure, 'clear');
    const shown = f => f.sure === 'none' ? 0 : Math.round(f.saved * 10); for (let i = 1; i < fixes.length; i++) assert.ok(shown(fixes[i - 1]) >= shown(fixes[i]));
    for (const f of fixes) { if (f.sure === 'clear') assert.ok(f.saved > 0.15 && f.days.every(d => d > 0)); assert.ok(f.title && f.note); }
    hot.servers = 20; hot.w = 60; // room for about two
    assert.ok(!(await Lab.findFixes(l, SET({ arrivalRates: [3, 3] }))).fixes.some(f => f.id === 'srv:hot'));
});

test('lab: findings read well and are true for odd days', () => {
    const room = f => { const l = smallRoom(); if (f) f(l.floors[0], l); return l; }, find = (l, s) => { const r = Lab.mean([day(l, SET(s))]); return { r, F: wordsOk(Lab.findings(r, SET(s))), all: Lab.findings(r, SET(s)).map(f => f.title + '. ' + f.detail).join('\n') }; };
    assert.equal(find(room(), { arrivalRates: [0] }).F[0].title, 'Nobody came in');
    let q = find(room(f => { f.stations.shift(); })); assert.match(q.all, /No food station was open/); assert.doesNotMatch(q.all, /No real bottlenecks/);
    q = find(room(f => { f.stations[0].menu[0].veg = 'meat'; f.stations[0].menu[0].halal = false; })); assert.match(q.all, /Vegetarian, Vegan and Halal students have no option/);
    q = find(room(f => { f.tables = []; })); assert.match(q.all, /nowhere to sit/); assert.doesNotMatch(q.all, /Seating is not/);
    q = find(room(f => { f.tables.length = 2; }), { arrivalRates: [8, 8] }); assert.ok(q.r.toGo > 0); assert.match(q.all, /couldn't find a seat right away.*took the food to go/);
    q = find(room(f => { f.stations[0].servers = 1; f.stations[0].serviceMean = 60; }), { arrivalRates: [8, 8] }); assert.match(q.all, /hot can't keep up\. Its one server is flat out between/); assert.match(q.all, /because of the lines/); assert.doesNotMatch(q.all, /only one place/);
    for (const s of [{ durationMin: 5, arrivalRates: [1] }, { durationMin: 5, arrivalRates: [40] }, { openTime: '23:50' }, { dietMix: { vegan: 1 } }]) find(room(), s);
});

test('lab: averages do not invent things', () => {
    const one = day(smallRoom(), SET()), quiet = copy(one), hot = quiet.stations[0]; Object.assign(hot, { served: 0, wait: 0, waitP90: 0 });
    assert.equal(Lab.mean([one, quiet]).stations[0].wait, one.stations[0].wait);
    const m = Lab.mean([one, one, { ...one, hungry: 1, hungryWhy: { lines: 1 } }]), F = Lab.findings(m, SET()).map(f => f.detail).join(' '); assert.doesNotMatch(F, /Nobody left hungry/);
    // two separate rushes are not one long one
    const r = copy(one), b = (util, line) => ({ util, line, served: 5 }); Object.assign(r.stations[0], { wait: 200, waitP90: 300, bins: [b(0.9, 5), b(0.95, 5), b(0.1, 0), b(0.1, 0), b(0.9, 6)] }); r.time = 4400;
    assert.match(Lab.findings(r, SET({ openTime: '11:00' })).map(f => f.detail).join(' '), /between 11:00 AM and 11:30 AM, and again between 12:00 PM and 12:13 PM/);
    assert.deepEqual([0, 1, 49, 60, 90, 596, 600].map(s => Lab.mins(s)), ['0 seconds', '1 second', '49 seconds', '1 minute', '1.5 minutes', '9.9 minutes', '10 minutes']);
});

test('lab: red is for problems that hit many students, and red cards come first', () => {
    const one = day(smallRoom(), SET()), tone = (entered, hungry) => Lab.findings({ ...copy(one), entered, fed: entered - hungry, hungry, hungryWhy: { lines: hungry } }, SET()).find(f => /left hungry because/.test(f.title)).tone;
    assert.deepEqual([[900, 1], [900, 4], [900, 5], [900, 26], [900, 27], [900, 300], [20, 1]].map(a => tone(...a)), ['info', 'info', 'warn', 'warn', 'bad', 'bad', 'warn']);
    // a long amber line costs more minutes than a small red problem, and still comes second
    const r = copy(one); Object.assign(r, { entered: 100, fed: 95, hungry: 5, hungryWhy: { lines: 5 } }); Object.assign(r.stations[0], { served: 95, wait: 400, waitP90: 470, bins: [{ util: 0.95, line: 9, served: 60 }] });
    const F = Lab.findings(r, SET()), rank = { bad: 0, warn: 1, good: 2, info: 3 }; assert.equal(F[0].tone, 'bad'); assert.ok(F.find(f => f.tone === 'warn').score > F[0].score);
    for (let i = 1; i < F.length; i++) assert.ok(rank[F[i - 1].tone] < rank[F[i].tone] || F[i - 1].tone === F[i].tone && F[i - 1].score >= F[i].score);
});

test('lab: a floor nobody uses is pointed out, with a reason only when it is true', () => {
    const r = copy(day(smallRoom(), SET())), food = r.stations.find(s => s.kind === 'food'); food.floor = 0;
    Object.assign(r, { seats: 200, peakSeated: 40, seatWaiters: 0, toGo: 0, floors: [{ id: 'a', name: 'Main', seats: 120, door: true, peak: 60, sat: 98 }, { id: 'b', name: 'Upstairs', seats: 80, door: false, peak: 3, sat: 2 }] });
    const get = o => { const q = { ...copy(r), ...o }; return wordsOk(Lab.findings(q, SET())).find(f => /Upstairs/.test(f.title)); };
    let f = get(); assert.equal(f.tone, 'info'); assert.equal(f.title, 'Upstairs: hardly anyone sits there');
    assert.equal(f.detail, 'It has 40% of the seats, but only 2% of the times a student sat down were there. There were always free seats closer to the food: at the busiest moment 40 of 200 seats in the whole hall were in use.');
    assert.doesNotMatch(get({ peakSeated: 118 }).detail, /always free/); assert.doesNotMatch(get({ seatWaiters: 9 }).detail, /always free/);
    assert.match(get({ stations: r.stations.map(s => ({ ...s, floor: 1 })) }).detail, /free seats on the other floors/);
    const floors = (i, o) => ({ floors: r.floors.map((g, k) => k === i ? { ...g, ...o } : g) });
    assert.match(get(floors(1, { sat: 0 })).title, /nobody sits/); assert.equal(get(floors(1, { door: true })), undefined); assert.equal(get(floors(1, { sat: 30 })), undefined); assert.equal(get(floors(1, { seats: 8 })), undefined);
    const m = Lab.mean([r, { ...copy(r), peakSeated: 60, floors: r.floors.map(g => ({ ...g, sat: g.sat + 2, peak: g.peak + 2 })) }]); assert.equal(m.floors[1].sat, 3); assert.equal(m.floors[1].peak, 4); assert.equal(m.peakSeatedMax, 60);
});

test('lab: a walk-along counter gets ideas and findings that make sense for one', async () => {
    const l = smallRoom(), hot = l.floors[0].stations[0]; Object.assign(hot, { style: 'walkalong', name: 'Salad bar', serviceMean: 150, serviceSd: 30, x: 300, y: 130, queue: [{ x: 310, y: 220 }, { x: 60, y: 220 }] });
    const s = SET({ arrivalRates: [6, 6] }), base = Lab.mean([day(l, s)]); for (const q of base.stations) if (q.id === 'hot') q.style = 'walkalong';
    const q = base.stations.find(x => x.id === 'hot'); Object.assign(q, { served: 100, wait: 300, waitP90: 420, maxLine: 12, bins: [{ util: 0.9, line: 8, served: 40 }, { util: 0.95, line: 9, served: 40 }] });
    const ideas = Lab.ideas(l, base); assert.ok(!ideas.some(i => i.id.startsWith('srv:hot'))); assert.ok(ideas.some(i => i.id === 'fast:hot' && /Salad bar 25% faster/.test(i.title)));
    const both = ideas.find(i => i.id === 'side:hot'); assert.ok(both); const [a, b] = ['hot', 'hot-b'].map(id => both.layout.floors[0].stations.find(x => x.id === id));
    assert.deepEqual([a.x, a.y, a.w, a.h, a.serviceMean], [b.x, b.y, b.w, b.h, b.serviceMean]); assert.notEqual(Layout.walkOf(l.floors[0], a).side, Layout.walkOf(l.floors[0], b).side); assert.equal(l.floors[0].stations.length, 2);
    assert.equal(Lab.bothSides(copy(both.layout), 'hot'), null);     // not twice
    hot.y = 5; assert.equal(Lab.bothSides(copy(l), 'hot'), null);     // no room between the counter and the wall
    const F = wordsOk(Lab.findings(base, s)), t = F.find(f => f.stationId === 'hot'); assert.match(t.detail, /^It is full of people serving themselves between 11:00 AM and 11:30 AM\./); assert.doesNotMatch(JSON.stringify(F.filter(f => f.stationId === 'hot')), /server|serving spot/);
});

test('lab: restroom lines are averaged and reported, and reports without restrooms still work', () => {
    const one = copy(day(smallRoom(), SET())), wc = (o) => ({ id: 'w', name: 'Women\'s restroom', kind: 'women', floor: 0, used: 20, wait: 200, waitMax: 400, maxLine: 6, ...o });
    assert.doesNotMatch(JSON.stringify(Lab.findings(Lab.mean([{ ...one, restrooms: undefined }]), SET())), /restroom/);
    const m = Lab.mean([{ ...one, restrooms: [wc()] }, { ...one, restrooms: [wc({ used: 60, wait: 100, waitMax: 500, maxLine: 10 })] }, { ...one, restrooms: undefined }]).restrooms[0];
    assert.equal(m.wait, 125); assert.equal(m.waitMax, 500); assert.equal(Math.round(m.used), 27);
    const f = wordsOk(Lab.findings({ ...one, restrooms: [wc()] }, SET())).find(f => /restroom/.test(f.title)); assert.equal(f.title, 'Women\'s restroom gets a long line'); assert.equal(f.detail, '20 students went there and waited 3.3 minutes on average, up to 6.7 minutes. Longest line: 6 people.');
    assert.ok(!Lab.findings({ ...one, restrooms: [wc({ wait: 20, maxLine: 3 })] }, SET()).some(f => /restroom/.test(f.title)));
});

test('lab: the floor is named when another floor has something similar, and only then', () => {
    const F = names => names.map(name => ({ name })), st = (name, floor) => ({ name, floor }), n = (floors, list, i, wc) => Lab.named({ floors: F(floors), stations: list, restrooms: wc }, list[i]), two = ['First floor (part estimate)', 'Level 2'];
    const L = [st('Garden (salad)', 0), st('Salad Bar', 1), st('Grill', 1), st('Dish Return (first floor)', 0), st('Dish Return', 1), st('Drinks South', 1), st('Ice Cream South', 0)];
    assert.deepEqual(L.map((_, i) => n(two, L, i)), ['Garden (salad) on the first floor', 'Salad Bar on Level 2', 'Grill', 'Dish Return (first floor)', 'Dish Return on Level 2', 'Drinks South', 'Ice Cream South']);
    assert.equal(n(['Main floor'], [st('Drinks', 0), st('Drinks', 0)], 0), 'Drinks');
    assert.equal(Lab.named({ floors: F(two), stations: L, restrooms: [st("Men's restroom", 0), st("Men's restroom", 1)] }, st("Men's restroom", 1)), "Men's restroom on Level 2");
    const l = DefaultLayouts.commons(), r = copy(DiningEngine.run(l, SET({ durationMin: 5, arrivalRates: [2] }), { seed: 3 }).report()), q = r.stations.find(s => s.name === 'Salad Bar');
    Object.assign(r, { entered: 200, fed: 200 }); Object.assign(q, { served: 90, wait: 400, waitP90: 470, maxLine: 9, bins: [{ util: 0.95, line: 9, served: 60 }] });
    assert.match(Lab.findings(r, SET()).find(f => f.stationId === q.id && f.tone === 'warn').title, /^Salad Bar on the second floor can't keep up$/);
});

test('lab: every station that cannot keep up gets a fix, and equal gains follow the order of the problems', async () => {
    const l = smallRoom(), f = l.floors[0], hot = f.stations[0];
    for (let i = 0; i < 7; i++) f.stations.push({ ...copy(hot), id: 'x' + i, name: 'Stand ' + i, w: i === 6 ? 30 : 250, servers: 1 });     // the last one has room for one server only
    f.stations.push({ ...copy(hot), id: 'salad', name: 'Salad', style: 'walkalong', serviceMean: 90 });
    const base = Lab.mean([day(l, SET())]), slow = [{ util: 0.9, line: 5, served: 20 }, { util: 0.9, line: 5, served: 20 }];
    base.stations.forEach((s, i) => Object.assign(s, { open: true, style: s.id === 'salad' ? 'walkalong' : 'counter', servers: s.id === 'hot' || s.id === 'dish' ? 2 : 1, served: 40 + i, wait: 100 + i * 10, waitP90: 300, bins: slow }));
    Object.assign(base.stations.find(s => s.id === 'hot'), { served: 900, wait: 80 });      // a longer total wait, but it keeps up
    base.stations.find(s => s.id === 'x3').waitP90 = 600;     // the only red one
    const late = Lab.findings(base, SET()).filter(q => /can't keep up/.test(q.title)).map(q => q.stationId), ideas = Lab.ideas(l, base);
    assert.equal(late.length, 9); assert.equal(late[0], 'x3'); assert.ok(!late.includes('hot'));
    for (const id of late) assert.ok(ideas.some(i => i.must && i.stationId === id), id);
    assert.ok(ideas.some(i => i.id === 'fast:x6') && !ideas.some(i => i.id === 'srv:x6'));     // no room for one more: speed it up
    const rank = Lab.worstFirst(base); assert.deepEqual(late.map(id => rank.get(id)), late.map((_, i) => i));
    // a slow computer drops only what is optional
    const kept = Lab._fitTime(ideas, 3, { ms: 60000, wide: 1 }); assert.deepEqual(kept, ideas.filter(i => i.must)); assert.equal(Lab._fitTime(ideas, 3, { ms: 10, wide: 3 }).length, ideas.length);
});

test('lab: equal gains are listed with the bigger problem first, and unchanged days are not run twice', async () => {
    const l = smallRoom(), f = l.floors[0]; f.stations[0].name = 'Big'; f.stations.push({ ...copy(f.stations[0]), id: 'cold', name: 'Small', x: 650, queue: [{ x: 700, y: 115 }, { x: 960, y: 115 }] });
    const real = Lab.run, settings = SET(), asked = []; let r0 = null;
    const save = by => { const r = copy(r0); r.avgWaitTotal = Math.max(0, r.avgWaitTotal - by * 60); return r; };
    try {
        r0 = copy(day(l, settings)); r0.avgWaitTotal = 600; r0.hungry = r0.forced = r0.toGo = r0.seatWaitT = 0; r0.fed = r0.entered;
        r0.stations.forEach(s => Object.assign(s, { wait: { hot: 200, cold: 120 }[s.id] || 0, waitP90: 300, served: 50, bins: [{ util: 0.9, line: 5, served: 50 }] }));
        Lab.run = async jobs => { asked.push(jobs.length); return jobs.map(j => { const a = j.layout.floors[0].stations; const r = a[0].servers > 2 ? save(1.01) : a.find(s => s.id === 'cold').servers > 2 ? save(1.04) : copy(r0); r.stations.forEach((s, i) => { s.servers = a[i].servers; }); return r; }); };
        Lab._last = null; Lab._pace = { ms: 1, wide: 1 }; await Lab.day(l, settings, 3);
        const { fixes } = await Lab.findFixes(l, settings, null, 3);
        assert.deepEqual(fixes.slice(0, 2).map(x => x.id), ['srv:hot', 'srv:cold']); assert.ok(fixes[0].saved < fixes[1].saved);
        assert.deepEqual(asked, [3, fixes.length * 3]);     // the plain days came from Lab.day
        l.floors[0].stations[0].serviceMean++; await Lab.day(l, settings, 3); assert.equal(asked.length, 3);
    } finally { Lab.run = real; Lab._last = null; }
});

test('switching how people are served keeps the pace, and switching back restores the numbers', () => {
    const l = Layout.preset('commons'), all = l.floors.flatMap(f => f.stations.map(s => [f, s])), nums = s => [s.servers, s.serviceMean, s.serviceSd];
    const [f, bar] = all.find(([, s]) => s.name === 'Salad Bar'), was = nums(bar), hour = Layout.perHour(f, bar);
    assert.ok(hour > 120 && hour < 220); const r = Layout.setStyle(f, bar, 'counter');
    assert.equal(bar.style, 'counter'); assert.ok(bar.servers >= 2 && bar.serviceMean >= 20 && bar.serviceMean <= 90); assert.ok(Math.abs(r.after - hour) < hour * 0.1, r.after + ' / ' + hour); assert.equal(r.back, false);
    assert.equal(Layout.setStyle(f, bar, 'counter'), null);
    const kept = Layout.normalize(copy(l)).floors.flatMap(x => x.stations).find(s => s.id === bar.id); assert.deepEqual(kept.other, { servers: was[0], serviceMean: was[1], serviceSd: was[2] });     // survives a save
    bar.servers = 3; assert.equal(Layout.setStyle(f, bar, 'walkalong').back, true); assert.deepEqual(nums(bar), was);
    Layout.setStyle(f, bar, 'counter'); assert.equal(bar.servers, 3);     // and what was typed there is remembered too
    for (const [g, s] of all) if (s.style === 'counter' && s.kind !== 'dish') {
        const old = nums(s), len = Layout.walkOf(g, s).len; Layout.setStyle(g, s, 'walkalong');
        assert.ok(s.serviceMean >= 30 && s.serviceMean <= 1.6 * (45 + 7 * len) + 1 && Number.isInteger(s.serviceMean), s.name + ' ' + s.serviceMean); Layout.setStyle(g, s, 'counter'); assert.deepEqual(nums(s), old);
    }
    assert.equal(Layout.normalize(copy(Layout.preset('commons'))).floors[0].stations[0].other, undefined);
    assert.deepEqual(Layout.normalize({ floors: [{ stations: [{ other: { servers: 1e9, serviceMean: 'x' } }, { other: 5 }] }] }).floors[0].stations.map(s => s.other), [{ servers: 20, serviceMean: 45, serviceSd: 12 }, undefined]);
});

test('lengths: feet and inches first, and either kind can be typed', () => {
    const near = (t, m, unit) => assert.ok(Math.abs(Layout.parseLen(t, unit) - m) < 0.0006, t + ' -> ' + Layout.parseLen(t, unit));
    for (const [t, m] of [['10', 3.048], ['10 ft', 3.048], ["5'6", 1.6764], ['5\u2032 6\u2033', 1.6764], ['5 ft 6 in', 1.6764], ['5 feet 6 inches', 1.6764], ['66 in', 1.6764], ['1.7 m', 1.7], ['1,7 m', 1.7], ['1.7m', 1.7], ['170 cm', 1.7], ['2 meters', 2], ['5.5', 1.6764]]) near(t, m);
    near('6', 0.1524, 'in'); near('3', 3, 'm'); near("1'", 0.3048, 'in');
    for (const t of ['', 'abc', '5 x', '-3', "'", '3 4']) assert.equal(Layout.parseLen(t), undefined, t);
    assert.equal(Layout.feet(1.6764), '5\u2032 6\u2033'); assert.equal(Layout.feet(3.048), '10\u2032'); assert.equal(Layout.feet(0.3047), '1\u2032');
    for (let inch = 1; inch < 900; inch += 7) near(Layout.feet(inch * 0.0254), inch * 0.0254);
});
