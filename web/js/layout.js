// layout.js - the current layout + settings: loading, migration, undo, saving.
// See docs/ARCHITECTURE.md for the schema.
'use strict';

const Layout = {
    KEY: 'diningSim.v3',
    OLD_LAYOUT_KEY: 'diningSim.layout.v2', OLD_SETTINGS_KEY: 'diningSim.settings.v2',

    data: null, settings: null,
    saveError: null,        // set when the browser refused to autosave
    // The built-in hall was redrawn in edition 2. Someone who never changed the old one gets the new
    // one. Anyone who did change it keeps their work, and newHallAvailable is true until they load the
    // new hall (File menu) or dismissNewHall() is called.
    // hallReplaced is true on the one visit when the old hall was swapped for the new one.
    HALL: 2, newHallAvailable: false, hallReplaced: false,
    _listeners: [], _undo: [], _redo: [], _images: new Map(), _last: null,

    // ---------- lifecycle ----------
    init() {
        const text = this._get(this.KEY), saved = this._parse(text);
        this.data = null; this.settings = this.defaultSettings(); this.newHallAvailable = this.hallReplaced = false;
        if (saved && saved.layout) try { this.data = this.normalize(saved.layout); this.settings = this.cleanSettings(saved.settings); } catch (e) { this.data = null; }
        if (!this.data) {
            if (text) try { localStorage.setItem(this.KEY + '.damaged', text); } catch (e) { /* no room to keep it */ }
            const old = this._parse(this._get(this.OLD_LAYOUT_KEY)), oldSet = this._parse(this._get(this.OLD_SETTINGS_KEY));
            if (oldSet) this.settings = this.cleanSettings(oldSet);
            // the version-2 starting layout has been redrawn, so only carry it over if it was changed in any way
            if (this._looksOld(old) && !this._isOldDefault(old)) try { this.data = this.normalize(old); } catch (e) { this.data = null; }
        }
        else if (!(saved.hall >= this.HALL)) { if (this._isOldHall(this.data)) { this.data = null; this.hallReplaced = true; } }
        if (!this.data) { this.data = this.preset('commons'); this.settings = this.ratesFor('commons', this.settings); }
        else if (!(saved && saved.hall >= this.HALL)) this.newHallAvailable = this._fromHall(this.data);
        this._last = this._snap();
        if (this.hallReplaced) { this.save(); this.saveError = null; }
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('storage', e => { if (e.key === this.KEY && e.newValue) this._follow(e.newValue); });
    },
    // The page is open in another tab and something was changed there. Take it over, as a
    // step that can be undone, so that the two tabs never overwrite each other's work.
    _follow(text) {
        const o = this._parse(text), was = [this.data, this.settings]; if (!o || !o.layout) return;
        try { this.data = this.normalize(o.layout); this.settings = this.cleanSettings(o.settings); } catch (e) { [this.data, this.settings] = was; return; }
        for (const f of this.data.floors) if ((o.noPicture || []).includes(f.id)) { const mine = was[0].floors.find(g => g.id === f.id); if (mine) f.image.src = mine.image.src; }
        const now = this._snap(); if (now === this._last) { [this.data, this.settings] = was; return; }
        this._record(now);
        for (const fn of this._listeners) fn('undo');
    },
    on(fn) { this._listeners.push(fn); },

    // Call after every finished edit. Records undo, saves, and tells listeners.
    // what: 'layout' (default) or 'settings'
    changed(what) {
        const now = this._snap();
        if (now !== this._last) this._record(now);
        this.save();
        for (const fn of this._listeners) fn(what || 'layout');
    },
    _record(now) {
        this._undo.push(this._last); if (this._undo.length > 80) this._undo.shift();
        this._redo.length = 0; this._last = now;
        if (this._images.size > 12) { const used = this._undo.join() + now; for (const k of [...this._images.keys()]) if (!used.includes(k)) this._images.delete(k); }
    },
    canUndo() { return this._undo.length > 0; },
    canRedo() { return this._redo.length > 0; },
    undo() { return this._swap(this._undo, this._redo); },
    redo() { return this._swap(this._redo, this._undo); },
    _swap(from, to) {
        if (!from.length) return false;
        to.push(this._last); this._last = from.pop();
        const s = JSON.parse(this._last);
        for (const f of s.layout.floors) f.image.src = this._images.get(f.image.src) || '';
        this.data = s.layout; this.settings = s.settings;
        this.save();
        for (const fn of this._listeners) fn('undo');
        return true;
    },
    _snap() { // images are kept aside so undo history stays small
        const layout = { ...this.data, floors: this.data.floors.map(f => {
            const src = f.image.src || '';
            const key = src.length < 200 ? src : 'img:' + src.length + ':' + this._hash(src);
            if (src) this._images.set(key, src);
            return { ...f, image: { ...f.image, src: key } };
        }) };
        return JSON.stringify({ layout, settings: this.settings });
    },

    _get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
    _parse(text) { try { return text ? JSON.parse(text) : null; } catch (e) { return null; } },
    save() {
        let full = false; this.saveError = null;
        const put = (layout, noPicture) => {
            try { localStorage.setItem(this.KEY, JSON.stringify({ layout, settings: this.settings, noPicture, hall: this.newHallAvailable ? this.HALL - 1 : this.HALL })); return true; }
            catch (e) { full = full || /quota/i.test(e && e.name || ''); return false; }
        };
        if (put(this.data)) return true;
        const old = full && this._get(this.OLD_LAYOUT_KEY); // the version-2 copy is no longer needed
        if (old) { try { localStorage.removeItem(this.OLD_LAYOUT_KEY); if (put(this.data)) return true; localStorage.setItem(this.OLD_LAYOUT_KEY, old); } catch (e) { /* nothing more to win here */ } }
        if (full) { // pictures take nearly all the space: leave out the biggest ones rather than lose the drawing
            const slim = { ...this.data, floors: this.data.floors.map(f => ({ ...f })) }, gone = [];
            for (const f of slim.floors.slice().sort((a, b) => b.image.src.length - a.image.src.length)) {
                if (f.image.src.length < 1000) break;
                f.image = { ...f.image, src: '' }; gone.push(f.id);
                if (put(slim, gone)) { this.saveError = 'A plan picture is too big for the browser to remember. Everything else is saved. Use Save file to keep the picture too.'; return false; }
            }
        }
        this.saveError = full ? 'This layout is too big for the browser to remember. Use Save file to keep it.' : 'This browser does not let the page remember your work. Use Save file to keep it.';
        return false;
    },
    exportJSON() { return JSON.stringify({ layout: this.data, settings: this.settings }, null, 1); },
    importJSON(text) {
        const o = this._parse(String(text).replace(/^\uFEFF/, '')), raw = o && (o.layout || (Array.isArray(o.floors) || this._looksOld(o) ? o : null));
        if (!raw || typeof raw !== 'object' || !(Array.isArray(raw.floors) || this._looksOld(raw))) throw new Error('That file is not a saved layout.');
        const data = this.normalize(raw), settings = o.settings ? this.cleanSettings(o.settings) : this.settings;
        this.data = data; this.settings = settings;
        this.changed();
    },
    // 'commons' = the whole building, 'secondFloor' = only the floor traced from the plan
    preset(name) { return this.normalize(name === 'secondFloor' && DefaultLayouts.secondFloorOnly ? DefaultLayouts.secondFloorOnly() : DefaultLayouts.commons()); },
    loadPreset(name) { this.data = this.preset(name); this.settings = this.ratesFor(name, this.settings); this.newHallAvailable = false; this.changed(); },
    // The whole building gets twice the crowd of the one floor. Only numbers nobody has touched are changed.
    ratesFor(name, s) {
        const d = this.defaultSettings(), one = d.arrivalRates, two = one.map(v => v * 2), is = r => JSON.stringify(r) === JSON.stringify(s.arrivalRates);
        return s.binMin === d.binMin && (is(one) || is(two)) ? { ...s, arrivalRates: name === 'secondFloor' ? one : two } : s;
    },
    // What "back to the defaults" means for the layout on screen.
    startSettings() { return this.ratesFor(['fl-first', 'fl-main'].every(id => this.floor(id)) ? 'commons' : 'secondFloor', this.defaultSettings()); },
    dismissNewHall() { if (this.newHallAvailable) { this.newHallAvailable = false; this.save(); } },

    // ---------- settings ----------
    defaultSettings() { return JSON.parse(JSON.stringify(DiningEngine.DEFAULT_SETTINGS)); },
    cleanSettings(s) {
        const d = this.defaultSettings(), out = { ...d }, N = this._num; s = s && typeof s === 'object' ? s : {};
        const max = { durationMin: 1440, binMin: 120, eatMinMin: 240, eatMaxMin: 240, walkSpeed: 3, patienceMin: 120 }, min = { durationMin: 5, binMin: 1, walkSpeed: 0.3, patienceMin: 0.5, eatMinMin: 0.5, eatMaxMin: 0.5 };
        for (const k of Object.keys(d)) if (typeof d[k] === 'number') out[k] = N(s[k], d[k], min[k] || 0, max[k] || 1);     // the rest are shares from 0 to 1
        const t = /^(\d{1,2}):(\d{2})$/.exec(s.openTime || ''); if (t && t[1] < 24 && t[2] < 60) out.openTime = s.openTime;
        if (Array.isArray(s.arrivalRates) && s.arrivalRates.length) out.arrivalRates = s.arrivalRates.slice(0, 1440).map(v => N(v, 0, 0, 200));
        const m = s.dietMix && typeof s.dietMix === 'object' ? s.dietMix : null;
        if (m) for (const k of Object.keys(d.dietMix)) out.dietMix[k] = N(m[k], 0, 0, 1000);
        if (!Object.values(out.dietMix).some(v => v > 0)) out.dietMix = this.defaultSettings().dietMix;
        return out;
    },

    // ---------- schema ----------
    uid(p) { this._n = (this._n || 0) + 1; return (p || 'id') + '-' + Date.now().toString(36) + this._n.toString(36); },
    // a number between lo and hi, or d when v is not one. Text such as "12" counts; true, null and lists do not.
    _num(v, d, lo, hi) { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? +v : NaN; return isFinite(n) ? Math.min(hi == null ? Infinity : hi, Math.max(lo == null ? -Infinity : lo, n)) : d; },
    _hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h; },

    // The simulator lays a fine grid over every floor, so a floor may be 40,000 square metres
    // at most (200 x 200 m). This is the smallest scale that keeps to it.
    MAX_M2: 40000,
    minScale(w, h) { return Math.max(3, Math.ceil(Math.sqrt(w * h / this.MAX_M2) * 100) / 100); },

    // Accepts version 2 or 3 (or a slightly broken file) and returns a clean version 3.
    // Never throws away anything drawn, and returns its own output unchanged.
    normalize(raw) {
        const N = this._num, list = a => Array.isArray(a) ? a.filter(o => o && typeof o === 'object') : [];
        let floors = raw && list(raw.floors), conns = raw && raw.connectors;
        if (this._looksOld(raw)) {
            const w = raw.world || {};
            floors = [{ ...raw, id: 'floor-1', name: 'Main floor', width: w.width, height: w.height, pxPerMeter: w.pxPerMeter }]; conns = [];
        }
        if (!floors || !floors.length) throw new Error('This layout has no floors.');
        const seen = new Set(['', '__proto__']);
        const id = (o, p) => { let i = o.id != null ? String(o.id) : this.uid(p); while (seen.has(i)) i = this.uid(p); seen.add(i); return i; };
        const text = (v, d) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 200) : '') || d;
        const yes = v => v === true || v === 1 || v === 'true', at = v => N(v, 0, -1e5, 1e5);
        const pt = p => ({ x: at(p.x), y: at(p.y) });
        const rect = o => ({ x: at(o.x), y: at(o.y), w: N(o.w, 50, 0.01, 4e4), h: N(o.h, 50, 0.01, 4e4), rot: N(o.rot, 0, -1e4, 1e4) });
        const src = v => typeof v === 'string' && (/^data:image\//i.test(v) || /^(\.\.?\/)*\w[\w./ -]*$/.test(v)) ? v : '';     // pictures inside the file or next to the page, never from another site
        const color = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : '#4fc3f7';
        const out = { version: 3, floors: [], connectors: [] };
        floors.forEach((f, i) => {
            const im = f.image || {}, width = N(f.width, 3125, 100, 20000), height = N(f.height, 2600, 100, 20000);
            out.floors.push({
                id: id(f, 'floor'), name: text(f.name, 'Floor ' + (i + 1)),
                width, height, pxPerMeter: Math.max(this.minScale(width, height), N(f.pxPerMeter, 50, 3, 500)),
                image: { src: src(im.src), opacity: N(im.opacity, 0.85, 0, 1), visible: im.visible !== false },
                walls: list(f.walls).map(w => {
                    const o = w.kind === 'line' ? { id: id(w, 'wall'), kind: 'line', pts: list(w.pts).map(pt), thick: N(w.thick, 12, 0.01, 4e4) } : { id: id(w, 'wall'), kind: 'rect', ...rect(w) };
                    if (w.stairwell) o.stairwell = String(w.stairwell);
                    return o;
                }).filter(w => w.kind === 'rect' || w.pts.length > 1),
                stations: list(f.stations).map(s => ({
                    id: id(s, 'st'), name: text(s.name, 'Station'), color: color(s.color),
                    kind: ['food', 'drinks', 'dessert', 'dish'].includes(s.kind) ? s.kind : yes(s.isDishReturn) ? 'dish' : yes(s.isDessert) ? 'dessert' : /drink|coffee|beverage/i.test(s.name || '') ? 'drinks' : 'food',
                    ...rect(s), servers: Math.round(N(s.servers, 1, 1, 20)),
                    style: s.style === 'walkalong' ? 'walkalong' : 'counter', startEnd: ['left', 'right'].includes(s.startEnd) ? s.startEnd : 'auto',
                    serviceMean: N(s.serviceMean, 45, 1, 3600), serviceSd: N(s.serviceSd, 12, 0, 3600), closed: yes(s.closed),
                    ...(s.other && typeof s.other === 'object' ? { other: { servers: Math.round(N(s.other.servers, 1, 1, 20)), serviceMean: N(s.other.serviceMean, 45, 1, 3600), serviceSd: N(s.other.serviceSd, 12, 0, 3600) } } : {}),     // the numbers from before the style was switched
                    queue: list(s.queue).map(pt),
                    menu: list(s.menu).map(m => ({ name: text(m.name, 'Item'), veg: ['vegan', 'vegetarian', 'meat'].includes(m.veg) ? m.veg : 'meat', gf: yes(m.gf), halal: yes(m.halal), pop: N(m.pop, 1, 0.1, 10) }))
                })),
                tables: list(f.tables).map(t => {
                    const o = { id: id(t, 'tb'), ...rect(t), shape: t.shape === 'round' ? 'round' : 'rect', seats: Math.round(N(t.seats, 0, 0, 1000)) };
                    if (typeof t.sides === 'string' && /^[nesw]+$/.test(t.sides)) o.sides = t.sides;
                    return o;
                }),
                entrances: list(f.entrances).map(e => ({ id: id(e, 'in'), name: text(e.name, 'Entrance'), ...pt(e), weight: N(e.weight, 1, 0, 1e6) })),
                exits: list(f.exits).map(e => ({ id: id(e, 'out'), name: text(e.name, 'Exit'), ...pt(e) })),
                restrooms: list(f.restrooms).map(r => ({
                    id: id(r, 'wc'), name: text(r.name, 'Restroom'), kind: ['men', 'women'].includes(r.kind) ? r.kind : 'all', ...rect(r),
                    side: ['n', 'e', 's', 'w'].includes(r.side) ? r.side : 's', doorAt: N(r.doorAt, 0.5, 0, 1),
                    stalls: Math.round(N(r.stalls, 4, 1, 100)), meanSec: N(r.meanSec, this.RESTROOM_SEC, 5, 3600)
                }))
            });
        });
        const at0 = new Map(out.floors.map((f, i) => [f.id, i]));
        for (const c of list(conns)) {
            const ends = list(c.ends).slice(0, 2).map(e => { const r = rect(e); delete r.rot; return { floor: String(e.floor), ...r, side: ['n', 'e', 's', 'w'].includes(e.side) ? e.side : 's' }; });
            if (ends.length !== 2 || ends.some(e => !at0.has(e.floor)) || ends[0].floor === ends[1].floor) continue;
            let dir = ['up', 'down'].includes(c.dir) ? c.dir : 'both'; const lift = c.kind === 'elevator';
            if (at0.get(ends[0].floor) > at0.get(ends[1].floor)) { ends.reverse(); dir = { up: 'down', down: 'up' }[dir] || 'both'; }     // always [lower, upper]
            out.connectors.push({ id: id(c, 'cn'), kind: lift ? 'elevator' : 'stairs', name: text(c.name, lift ? 'Elevator' : 'Stairs'), dir,
                travelSec: N(c.travelSec, 0, 0, 600), capacity: Math.round(N(c.capacity, 8, 1, 40)), ends });
            const appeal = N(c.appeal, 1, 0.5, 2); if (appeal !== 1) out.connectors[out.connectors.length - 1].appeal = appeal;     // how noticeable they are; 1 = ordinary
        }
        for (const f of out.floors) for (const s of f.stations) if (s.queue.length < 2) s.queue = this.defaultQueue(f, s);
        return out;
    },
    _looksOld(o) { return !!o && typeof o === 'object' && !Array.isArray(o.floors) && [o.walls, o.stations, o.tables].some(Array.isArray); },     // version 2: one floor, lists at the top level
    // Is this exactly the version-2 starting layout? Ids are random; how the picture is shown does not count.
    _isOldDefault(d) {
        const s = JSON.stringify(d, (k, v) => k === 'id' || k === 'opacity' || k === 'visible' ? undefined : typeof v === 'number' ? Math.round(v * 10) / 10 : v);
        return this._hash(s) === 252952617;
    },
    // Is this (normalized) exactly one of the two built-in layouts of edition 1? How the picture is
    // shown does not count. Fields that edition 1 did not have are left out while they say nothing.
    _isOldHall(d) {
        const quiet = { style: 'counter', startEnd: 'auto' };
        const s = JSON.stringify(d, (k, v) => k === 'opacity' || k === 'visible' || quiet[k] === v && v || k === 'restrooms' && Array.isArray(v) && !v.length ? undefined : typeof v === 'number' ? Math.round(v * 10) / 10 : v);
        return [837407671, 3789642287].includes(this._hash(s));
    },
    _fromHall(d) { return d.floors.some(f => /assets\/floorplan\.png$/.test(f.image.src) || f.stations.some(s => s.id === 'st-grill')); },

    // ---------- floors ----------
    floor(id) { return this.data.floors.find(f => f.id === id) || null; },
    floorIndex(id) { return this.data.floors.findIndex(f => f.id === id); },
    // New empty floor above `belowId` (default: on top). Same size and scale, with an outer wall.
    addFloor(name, belowId) {
        const F = this.data.floors, at = belowId ? this.floorIndex(belowId) + 1 : F.length, b = F[Math.max(0, at - 1)];
        const m = b.pxPerMeter, i = 0.6 * m, W = b.width - i, H = b.height - i;
        const f = { id: this.uid('floor'), name: name || (F.length === 1 ? 'Second floor' : 'Floor ' + (at + 1)), width: b.width, height: b.height, pxPerMeter: b.pxPerMeter,
            image: { src: '', opacity: 0.85, visible: true },
            walls: [{ id: this.uid('wall'), kind: 'line', thick: Math.round(0.25 * m), pts: [{ x: i, y: i }, { x: W, y: i }, { x: W, y: H }, { x: i, y: H }, { x: i, y: i }] }],
            stations: [], tables: [], entrances: [], exits: [], restrooms: [] };
        F.splice(at, 0, f);
        return f;
    },
    removeFloor(id) {
        if (this.data.floors.length < 2) return false;
        this.data.floors = this.data.floors.filter(f => f.id !== id);
        this.data.connectors = this.data.connectors.filter(c => c.ends.every(e => e.floor !== id));
        return true;
    },

    // ---------- counters and their lines (pixels) ----------
    SIDES: { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] },
    // Which side of a counter the front of the line stands at, in the counter's own frame.
    frontSide(s) {
        const b = DiningEngine.boxOf(s, 1), dx = s.queue[0].x - b.cx, dy = s.queue[0].y - b.cy, x = dx * b.ux + dy * b.uy, y = dy * b.ux - dx * b.uy;
        return [[y - b.hh, 's'], [-y - b.hh, 'n'], [x - b.hw, 'e'], [-x - b.hw, 'w']].sort((p, q) => q[0] - p[0])[0][1];
    },
    // A walk-along counter: the side people walk on, the end where they start, and the spots that
    // follow from it. P(along, out) is a point `along` from the middle towards the start end and
    // `out` in front of the edge. `end` overrides the station's own choice.
    walkOf(f, s, end) {
        const m = f.pxPerMeter, b = DiningEngine.boxOf(s, 1), wide = b.hw >= b.hh, half = wide ? b.hw : b.hh, edge = wide ? b.hh : b.hw;
        const Q = s.queue.map(p => { const dx = p.x - b.cx, dy = p.y - b.cy, x = dx * b.ux + dy * b.uy, y = dy * b.ux - dx * b.uy; return { x, y, out: wide ? y : x }; });
        // one of the two long sides: the one the line is on (the same rule as in the engine)
        const q = Q.find(q => Math.abs(q.out) > edge - 0.1 * m) || Q.find(q => Math.abs(q.out) > 0.05 * m), side = q && q.out < 0 ? (wide ? 'n' : 'w') : (wide ? 's' : 'e');
        const n = this.SIDES[side], L = [-n[1], n[0]];     // L: to the left when facing the counter
        if (!end) end = s.startEnd === 'left' || s.startEnd === 'right' ? s.startEnd : Q[0].x * L[0] + Q[0].y * L[1] >= 0 ? 'left' : 'right';
        const k = end === 'left' ? 1 : -1, P = (along, out) => DiningEngine.boxPoint(b, L[0] * k * along + n[0] * (edge + out), L[1] * k * along + n[1] * (edge + out)), in1 = half - Math.min(half, 0.25 * m);
        return { side, end, half, P, endDir: { left: L, right: [-L[0], -L[1]] }, front: P(in1, m), start: P(in1, 0.42 * m), stop: P(-in1, 0.42 * m), len: 2 * half / m };
    },
    // A line that leads to the end where people start: straight out from it (how 0) or straight on past it (1).
    walkLine(f, s, side, end, how) {
        const m = f.pxPerMeter, b = DiningEngine.boxOf(s, 1), n = this.SIDES[side], w = this.walkOf(f, { ...s, queue: [DiningEngine.boxPoint(b, n[0] * (b.hw + m), n[1] * (b.hh + m))] }, end);
        return [w.front, how ? w.P(w.half + 5.5 * m, m) : w.P(w.half - Math.min(w.half, 0.25 * m), 6 * m)].map(p => ({ x: Math.min(f.width, Math.max(0, p.x)), y: Math.min(f.height, Math.max(0, p.y)) }));
    },

    // People per hour when there is always a line. L: metres walked along the counter.
    perHour(f, s, L) {
        if (s.style !== 'walkalong') return s.servers * 3600 / Math.max(1, s.serviceMean);
        const w = this.walkOf(f, s), q = s.queue[0], p = w.P(w.half - Math.min(w.half, 0.25 * f.pxPerMeter), 0.42 * f.pxPerMeter);
        if (L == null) L = Math.max(0, w.len - 0.5);
        const gap = Math.min(3, Math.hypot(q.x - p.x, q.y - p.y) / f.pxPerMeter);
        return 3600 / DiningEngine.Sim.prototype.paceOf.call(null, { track: { L, x: 0, y: 0 }, front: { x: gap, y: 0 }, src: s }).every;
    },
    serversFit(f, s) { const side = this.frontSide(s), len = (side === 'n' || side === 's' ? s.w : s.h) / f.pxPerMeter; return Math.min(20, Math.max(1, Math.floor((len + 0.5) / 0.55))); },
    // Switch between being served at the counter and walking along it. The same seconds mean something
    // else there (one person's turn, or the whole walk), so they are converted to serve about as many
    // people per hour, as far as that gives a believable time. The old numbers are kept in `other` and
    // come back when the style is switched back. `hour`: people per hour now, if the caller knows better.
    setStyle(f, s, style, hour) {
        if (s.style === style) return null;
        const before = hour || this.perHour(f, s), was = { servers: s.servers, serviceMean: s.serviceMean, serviceSd: s.serviceSd }, back = s.other, spread = Math.min(1, s.serviceSd / s.serviceMean);
        s.style = style; s.other = was;
        const time = v => { s.serviceMean = Math.max(1, Math.round(v)); s.serviceSd = Math.round(s.serviceMean * spread); };
        if (back) Object.assign(s, back);
        else if (style === 'counter') { // about 45 seconds each, with as many servers as that takes
            s.servers = Math.min(this.serversFit(f, s), Math.max(1, Math.round(before * 45 / 3600)));
            time(Math.min(90, Math.max(20, s.servers * 3600 / before)));
        } else { // the longer the counter the longer the walk: 5 m takes about 80 seconds, 10 m about 115
            const usual = 45 + 7 * this.walkOf(f, s).len; let lo = usual * 0.7, hi = usual * 1.6;
            for (let i = 0; i < 20; i++) { time((lo + hi) / 2); if (this.perHour(f, s) > before) lo = (lo + hi) / 2; else hi = (lo + hi) / 2; }
        }
        return { back: !!back, before, after: this.perHour(f, s) };
    },

    // ---------- lengths: feet and inches first ----------
    FT: 3.28084,
    feet(m) { const inch = Math.round(m * this.FT * 12); return Math.floor(inch / 12) + '\u2032' + (inch % 12 ? ' ' + inch % 12 + '\u2033' : ''); },
    // "12", "12 ft", "5'6", "5 ft 6 in", "3.5 m", "350 cm" -> metres. `unit`: what a bare number means. undefined when it makes no sense.
    parseLen(text, unit) {
        const s = String(text).trim().toLowerCase().replace(',', '.').replace(/[\u2032\u2019\u2018]/g, "'").replace(/[\u2033\u201d\u201c]|''/g, '"');
        let m = /^(\d*\.?\d+)\s*(?:'|ft\.?|feet|foot)\s*(?:(\d*\.?\d+)\s*(?:"|in\.?|inch|inches)?)?$/.exec(s);
        if (m) return (+m[1] + (+m[2] || 0) / 12) / this.FT;
        m = /^(\d*\.?\d+)\s*(m|meters?|metres?|cm|centimeters?|centimetres?|mm|"|in|inch|inches)?\.?$/.exec(s);
        if (!m) return undefined;
        const w = m[2] || unit || 'ft', k = w === 'ft' ? 1 / this.FT : w === '"' || w[0] === 'i' ? 0.0254 : w === 'mm' ? 0.001 : w[0] === 'c' ? 0.01 : 1;
        return +m[1] * k;
    },

    // ---------- factories (pixels) ----------
    defaultQueue(f, s) { // out from the middle of the counter's lower edge
        const m = f.pxPerMeter, p = DiningEngine.boxOf(s, 1), a = DiningEngine.boxPoint(p, 0, p.hh + 1.1 * m), b = DiningEngine.boxPoint(p, 0, p.hh + 6 * m);
        return [a, b];
    },
    makeStation(f, r, props) {
        const s = { id: this.uid('st'), name: 'New station', color: '#4fc3f7', kind: 'food', x: r.x, y: r.y, w: r.w, h: r.h, rot: 0, servers: 1, style: 'counter', startEnd: 'auto', serviceMean: 45, serviceSd: 12, closed: false, queue: [],
            menu: [{ name: 'Daily special', veg: 'meat', gf: false, halal: false, pop: 2 }, { name: 'Vegan option', veg: 'vegan', gf: true, halal: true, pop: 1 }], ...props };
        if (!s.queue.length) s.queue = this.defaultQueue(f, s);
        return s;
    },
    makeTable(r, props) { return { id: this.uid('tb'), x: r.x, y: r.y, w: r.w, h: r.h, rot: 0, shape: 'rect', seats: 0, ...props }; },
    // A room with a door in the middle of `side`. The name follows from who it is for.
    RESTROOM_SEC: 150,
    restroomName(kind) {
        const word = { men: 'Men\'s restroom', women: 'Women\'s restroom' }[kind] || 'Restroom', used = new Set(this.data.floors.flatMap(f => f.restrooms.map(r => r.name)));
        let n = 2, name = word; while (used.has(name)) name = word + ' ' + n++; return name;
    },
    makeRestroom(r, side, props) {
        const kind = props && props.kind || 'all';
        return { id: this.uid('wc'), name: this.restroomName(kind), kind, x: r.x, y: r.y, w: r.w, h: r.h, rot: 0, side: side || 's', doorAt: 0.5, stalls: 4, meanSec: this.RESTROOM_SEC, ...props };
    },
    makeWall(r) { return { id: this.uid('wall'), kind: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, rot: 0 }; },
    makeWallLine(pts, thick) { return { id: this.uid('wall'), kind: 'line', pts, thick }; },
    // Connector drawn on one floor; the other end starts at the same physical spot.
    makeConnector(kind, lowerId, upperId, r, side) {
        const a = this.floor(lowerId), b = this.floor(upperId), k = b.pxPerMeter / a.pxPerMeter, opp = { n: 's', s: 'n', e: 'w', w: 'e' };
        const lift = kind === 'elevator', word = lift ? 'Elevator ' : 'Stairs '; let n = 1; while (this.data.connectors.some(c => c.name === word + n)) n++;
        return { id: this.uid('cn'), kind, name: word + n, dir: 'both', travelSec: 0, capacity: 8,
            ends: [{ floor: lowerId, x: r.x, y: r.y, w: r.w, h: r.h, side }, { floor: upperId, x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k, side: lift ? side : opp[side] }] };
    }
};
if (typeof module !== 'undefined') module.exports = { Layout };
