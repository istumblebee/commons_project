// Saved data, undo, and what the lab says about a day: no browser needed.
const test = require('node:test'), assert = require('node:assert/strict');
const { DiningEngine } = require('../web/js/engine.js'), { DefaultLayouts } = require('../web/js/default-layout.js');
Object.assign(globalThis, { DiningEngine, DefaultLayouts });
const { Layout } = require('../web/js/layout.js'), { Lab } = require('../web/js/lab.js');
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

test('normalize: broken and hostile files come out clean, and clean data comes out unchanged', () => {
    const n = Layout.normalize(hostile()), f = n.floors[0], s = f.stations[0];
    assert.deepEqual(Layout.normalize(copy(n)), n);
    assert.equal(n.connectors.length, 0); assert.notEqual(f.id, '__proto__'); assert.equal(f.image.src, ''); assert.equal(f.walls.length, 2);
    assert.equal(s.servers, 20); assert.equal(s.serviceMean, 45); assert.equal(s.closed, false); assert.equal(s.menu.length, 1); assert.equal(s.menu[0].gf, false); assert.equal(s.x, 12); assert.equal(s.color, '#4fc3f7');
    const ids = [f.id, ...['walls', 'stations', 'tables', 'entrances', 'exits'].flatMap(k => f[k].map(o => o.id))]; assert.equal(new Set(ids).size, ids.length);
    assert.doesNotMatch(JSON.stringify(n), /null/);
    for (const l of [DefaultLayouts.commons(), DefaultLayouts.twoFloor(), smallRoom(), stackedRooms(4)]) { const c = Layout.normalize(l); assert.deepEqual(Layout.normalize(copy(c)), c); }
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
    const L = open(storage({})); L.loadPreset('twoFloor'); const [a, b] = L.data.floors, r = { x: 9, y: 9, w: 99, h: 99 }, add = () => { const c = L.makeConnector('stairs', a.id, b.id, r, 's'); L.data.connectors.push(c); return c; };
    const x = add(); add(); L.data.connectors.splice(L.data.connectors.indexOf(x), 1); add(); const n = L.data.connectors.map(c => c.name); assert.equal(new Set(n).size, n.length);
});

// ---------------------------------------------------------------- lab
const SET = o => Layout.cleanSettings({ durationMin: 30, arrivalRates: [4, 4], ...o });
const day = (l, s, seed) => DiningEngine.run(l, s, { seed: seed || 101, dt: Lab.DT }).report();
const wordsOk = list => { for (const f of list) { const t = f.title + ' ' + f.detail; assert.doesNotMatch(t, /NaN|undefined|Infinity|null|\b1 (students|people|minutes|seconds|times|seats were)\b|^ | {2}/, t); assert.ok(f.detail.trim()); } return list; };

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
    for (let i = 1; i < fixes.length; i++) assert.ok(fixes[i - 1].saved >= fixes[i].saved);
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
