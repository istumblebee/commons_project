// render.js - draws the floors on the page's canvas, all of them at once or one at a time.
// Every floor has a place in one big scene measured in metres; the camera looks at that scene.
// Everything that rarely changes (plan image, furniture) is kept on an offscreen canvas per
// floor that is only redrawn after an edit or a zoom, so people stay smooth.
'use strict';

const Render = {
    canvas: null, ctx: null, dpr: 1, W: 0, H: 0,
    floor: 0,                                     // the floor shown when it is alone, and the one the editor works on
    showAll: true,                                // show every floor at once (needs more than one floor, and never while editing)
    editing: false,
    cam: { x: 0, y: 0, s: 17 },                   // scene metres at the top-left corner, CSS px per metre
    place: [],                                    // where each floor's own corner (0, 0) lies in the scene, metres
    pad: 0.6,                                     // metres of surroundings drawn around each floor when all are shown
    dir: null,                                    // 'col' = upper floor above, 'row' = upper floor on the left
    insets: { l: 12, t: 12, r: 12, b: 12 },       // parts of the canvas covered by panels and controls
    area: { l: 8, t: 8, r: 8, b: 8 },             // the same, not counting the floating controls
    opts: { image: true, colorBy: 'diet', heat: null, signs: true, people: true },
    avoid: [],                                    // floating controls that plans and signs should not hide under
    hover: null,                                  // stairs or elevator under the pointer
    need: true,                                   // something changed, draw at the next frame

    C: {
        ground: '#2c594a', floor: '#f4f0e2', rug: '#d5ddd2', wall: '#22352d', block: '#50645a', blockTop: '#5f7469',
        table: '#eadfc0', tableLine: '#8d7d50', chair: '#8ea79c', chairLine: '#6d877b', tread: '#c9ccc2', treadLine: '#8d958c',
        ink: '#16241e', pine: '#17493b', gold: '#f5b82e', skin: '#e9c3a0', tile: '#d9e6e8', sign: '#28566f', shaft: '#3a4d44', car: '#e4eae1'
    },
    DIET: { omnivore: '#1e5e93', vegetarian: '#eca912', vegan: '#2aa077', halal: '#e47cc7', glutenfree: '#b64526' },
    DOING: { walking: '#3f74c8', waiting: '#e8841a', eating: '#1f8f63' },
    MOOD: ['#2aa077', '#a9b23a', '#eca912', '#e2672a', '#b3201f'],
    STATUS: { calm: '#1c7a55', busy: '#b86a00', bad: '#bb2a22', closed: '#6b756f' },
    HEAT: [[253, 230, 170], [249, 178, 92], [236, 112, 46], [190, 42, 40], [104, 12, 48]],
    LINK: ['#6a3d9a', '#0b6e80', '#a83264', '#7a5200', '#3355b0', '#3c6e2f'],   // one colour and letter per set of stairs, the same on both floors

    // ---------- set up ----------
    init(canvas) {
        this.canvas = canvas; this.ctx = canvas.getContext('2d', { alpha: false });
        this._img = new Map(); this._layers = new Map(); this._sprites = new Map(); this._version = 0; this._heat = {}; this._signs = null; this._hops = new Map();
        this.reduced = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
        this.resize();
    },
    resize() {
        const c = this.canvas, dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1)), W = c.clientWidth || 1, H = c.clientHeight || 1;
        if (W === this.W && H === this.H && dpr === this.dpr) return false;
        this.dpr = dpr; this.W = W; this.H = H;
        c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
        this._stale(); this._sprites.clear(); this._signs = null; this.need = true;
        return true;
    },
    f() { return Layout.data.floors[this.floor] || Layout.data.floors[0]; },
    all() { return this.showAll && !this.editing && Layout.data.floors.length > 1; },
    visible() { return this.all() ? Layout.data.floors.map((f, i) => i) : [Math.min(this.floor, Layout.data.floors.length - 1)]; },
    shows(i) { return this.all() || i === this.floor; },
    invalidate() { this._version++; this._signs = null; this.need = true; },   // the layout changed
    setFloor(i) { this.floor = Math.max(0, Math.min(Layout.data.floors.length - 1, i)); this._signs = null; this.need = true; },
    letter(id) { const i = Layout.data.connectors.findIndex(c => c.id === id); return { text: i < 26 ? String.fromCharCode(65 + Math.max(0, i)) : String(i + 1), color: this.LINK[Math.max(0, i) % this.LINK.length] }; },

    // ---------- view ----------
    // x, y are always in the layout px of a floor: the one given, or the current one
    at(i) { return this.place[i] || (this.place[i] = { x: 0, y: 0 }); },
    viewOf(i) { const m = Layout.data.floors[i].pxPerMeter, p = this.at(i), c = this.cam; return { x: (c.x - p.x) * m, y: (c.y - p.y) * m, scale: c.s / m }; },
    get view() { return this.viewOf(Math.min(this.floor, Layout.data.floors.length - 1)); }, // layout px of the current floor at the top-left corner, CSS px per layout px
    toScreen(x, y, i) { const v = this.viewOf(i == null ? this.floor : i); return { x: (x - v.x) * v.scale, y: (y - v.y) * v.scale }; },
    toWorld(sx, sy) { const i = this.floorAt(sx, sy), v = this.viewOf(i); return { x: sx / v.scale + v.x, y: sy / v.scale + v.y, floor: i }; },
    floorAt(sx, sy) { // the floor under a point of the screen, or the nearest one
        if (!this.all()) return Math.min(this.floor, Layout.data.floors.length - 1);
        let best = 0, bd = Infinity; for (const i of this.visible()) { const r = this.frame(i), d = Math.hypot(Math.max(0, r.x - sx, sx - r.x - r.w), Math.max(0, r.y - sy, sy - r.y - r.h)); if (d < bd) { bd = d; best = i; } } return best;
    },
    frame(i) { const b = this.boundsM(i), p = this.at(i), c = this.cam; return { x: (p.x + b.x0 - c.x) * c.s, y: (p.y + b.y0 - c.y) * c.s, w: (b.x1 - b.x0) * c.s, h: (b.y1 - b.y0) * c.s }; }, // CSS px
    clampS(s) { return Math.max(Math.min(2.5, (this._fitS || 5) * 0.6), Math.min(s, 220)); },
    zoomAt(sx, sy, k) {
        const c = this.cam, x = c.x + sx / c.s, y = c.y + sy / c.s; c.s = this.clampS(c.s * k);
        c.x = x - sx / c.s; c.y = y - sy / c.s; this._keep(); this.need = true;
    },
    panBy(dx, dy) { const c = this.cam; c.x -= dx / c.s; c.y -= dy / c.s; this._keep(); this.need = true; },
    _keep() { // never lose the plan completely
        const c = this.cam, m = 80 / c.s, i = this.insets; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const k of this.visible()) { const f = Layout.data.floors[k], p = this.at(k), b = this.all() ? this.boundsM(k) : { x0: 0, y0: 0, x1: f.width / f.pxPerMeter, y1: f.height / f.pxPerMeter }; x0 = Math.min(x0, p.x + b.x0); y0 = Math.min(y0, p.y + b.y0); x1 = Math.max(x1, p.x + b.x1); y1 = Math.max(y1, p.y + b.y1); }
        c.x = Math.min(x1 - m - i.l / c.s, Math.max(c.x, x0 + m - (this.W - i.r) / c.s));
        c.y = Math.min(y1 - m - i.t / c.s, Math.max(c.y, y0 + m - (this.H - i.b) / c.s));
    },
    middle() { const i = this.insets; return { x: (i.l + this.W - i.r) / 2, y: (i.t + this.H - i.b) / 2 }; },
    centerOn(x, y, scale, i) { // scale: CSS px per layout px of that floor
        if (i == null) i = this.floor; const c = this.cam, m = this.middle(), ppm = Layout.data.floors[i].pxPerMeter, p = this.at(i); if (scale) c.s = this.clampS(scale * ppm);
        c.x = p.x + x / ppm - m.x / c.s; c.y = p.y + y / ppm - m.y / c.s; this.need = true;
    },
    bounds(i) { // the part of the plan that is actually used
        const f = i == null ? this.f() : Layout.data.floors[i]; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const add = (x, y, m) => { x0 = Math.min(x0, x - m); y0 = Math.min(y0, y - m); x1 = Math.max(x1, x + m); y1 = Math.max(y1, y + m); };
        for (const w of f.walls) w.kind === 'line' ? w.pts.forEach(p => add(p.x, p.y, w.thick / 2)) : (add(w.x, w.y, 0), add(w.x + w.w, w.y + w.h, 0));
        for (const o of [...f.stations, ...f.tables, ...(f.restrooms || [])]) { add(o.x, o.y, 0); add(o.x + o.w, o.y + o.h, 0); }
        for (const e of [...f.entrances, ...f.exits]) add(e.x, e.y, f.pxPerMeter * 0.4);
        for (const c of Layout.data.connectors) for (const e of c.ends) if (e.floor === f.id) { add(e.x, e.y, 0); add(e.x + e.w, e.y + e.h, 0); if (c.kind === 'elevator' && !this.editing) { const N = this.N[e.side] || [0, 1], g = f.pxPerMeter * 1.7; add(e.x + e.w / 2 - N[0] * (e.w / 2 + g), e.y + e.h / 2 - N[1] * (e.h / 2 + g), 0); } } // room for its sign
        return x1 > x0 && y1 > y0 && (x1 - x0) > 100 ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: f.width, y1: f.height };
    },
    boundsM(i) { // the same in metres, remembered until the layout changes
        const f = Layout.data.floors[i], B = this._b && this._b.v === this._version + '/' + this.editing && this._b.d === Layout.data ? this._b : (this._b = { v: this._version + '/' + this.editing, d: Layout.data, list: [] });
        if (!B.list[i]) { const b = this.bounds(i), k = 1 / f.pxPerMeter; B.list[i] = { x0: b.x0 * k, y0: b.y0 * k, x1: b.x1 * k, y1: b.y1 * k }; } return B.list[i];
    },

    // ---------- arranging the floors ----------
    TITLE: 28, GAP: 14,                           // CSS px: the name above each floor, and the space between floors
    // Put the floors above each other ('col', top floor first) or next to each other ('row', top
    // floor on the left) for a scale of s px per metre. Stairs line up with their other end.
    _arrange(list, dir, s) {
        const one = list.length < 2, T = one ? 0 : this.TITLE / s, G = this.GAP / s, col = dir !== 'row', order = list.slice().reverse(), place = [], rects = [], C = Layout.data.connectors;
        const B = order.map(i => this.boundsM(i)), size = b => col ? b.x1 - b.x0 : b.y1 - b.y0, low = b => col ? b.x0 : b.y0, widest = Math.max(...B.map(size)) * 1.1; let run = 0, lo = 0, hi = 0;
        order.forEach((i, n) => {
            const b = B[n], w = size(b); let side = 0; // where this floor starts across the row or column
            if (n) {
                const j = order[n - 1], fi = Layout.data.floors[i], fj = Layout.data.floors[j], ds = [], mid = (e, f) => (col ? e.x + e.w / 2 : e.y + e.h / 2) / f.pxPerMeter;
                for (const c of C) { const a = c.ends.find(e => e.floor === fi.id), d = c.ends.find(e => e.floor === fj.id); if (a && d) ds.push(place[j][col ? 'x' : 'y'] + mid(d, fj) - mid(a, fi)); }
                side = ds.length ? ds.reduce((p, q) => p + q, 0) / ds.length + low(b) : (lo + hi - w) / 2;
                side = Math.max(hi - widest, Math.min(lo + widest - w, side));
            }
            lo = n ? Math.min(lo, side) : 0; hi = n ? Math.max(hi, side + w) : w;
            place[i] = col ? { x: side - b.x0, y: run + T - b.y0 } : { x: run - b.x0, y: side + T - b.y0 };
            rects.push(col ? { x: side, y: run, w, h: T + b.y1 - b.y0 } : { x: run, y: side, w: b.x1 - b.x0, h: T + w });
            run += (col ? T + b.y1 - b.y0 : b.x1 - b.x0) + G;
        });
        let X = Infinity, Y = Infinity, X1 = -Infinity, Y1 = -Infinity; for (const r of rects) { X = Math.min(X, r.x); Y = Math.min(Y, r.y); X1 = Math.max(X1, r.x + r.w); Y1 = Math.max(Y1, r.y + r.h); }
        return { dir, s, place, rects: rects.map(r => ({ x: (r.x - X) * s, y: (r.y - Y) * s, w: r.w * s, h: r.h * s })), x: X, y: Y, w: (X1 - X) * s, h: (Y1 - Y) * s };
    },
    // The biggest scale at which the floors fit without going under the floating controls.
    _best(list, dir) {
        const A = this.area, W = Math.max(80, this.W - A.l - A.r), H = Math.max(80, this.H - A.t - A.b), g = 7, steps = []; for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) steps.push([i / 12, j / 12]); steps.sort((a, b) => Math.hypot(a[0] - 0.5, a[1] - 0.5) - Math.hypot(b[0] - 0.5, b[1] - 0.5));
        const r0 = this._arrange(list, dir, 1000), top = Math.min(W / r0.w, H / r0.h) * 1000; let a = null;
        for (let s = Math.min(220, top), n = 0; n < 60; n++, s *= 0.975) {
            a = this._arrange(list, dir, s); if (a.w > W || a.h > H) continue;
            for (const [u, v] of steps) { const X = A.l + (W - a.w) * u, Y = A.t + (H - a.h) * v; if (!a.rects.some(r => this.avoid.some(o => r.x + X < o.x + o.w + g && o.x < r.x + X + r.w + g && r.y + Y < o.y + o.h + g && o.y < r.y + Y + r.h + g))) return { ...a, X, Y }; }
        }
        return { ...a, X: A.l + (W - a.w) / 2, Y: A.t + (H - a.h) / 2 };
    },
    fit() {
        const list = this.visible(), c = this.cam; let a;
        if (this.editing) { const I = this.insets, w = Math.max(80, this.W - I.l - I.r), h = Math.max(80, this.H - I.t - I.b), b = this.boundsM(list[0]); a = this._arrange(list, 'col', Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)) * 0.97); a.X = I.l + (w - a.w) / 2; a.Y = I.t + (h - a.h) / 2; } else if (list.length < 2) a = this._best(list, 'col');
        else { // changing sides is confusing, so only when it makes the plans clearly bigger
            const col = this._best(list, 'col'), row = this._best(list, 'row'); a = this.dir ? (this.dir === 'col' ? col.s > row.s * 0.85 ? col : row : row.s > col.s * 0.85 ? row : col) : col.s >= row.s ? col : row; this.dir = a.dir; this.pad = (this.GAP - 3) / a.s;
        }
        for (const i of list) this.place[i] = a.place[i];
        this._fitS = c.s = this.clampS(a.s); if (list.length > 1) this._allS = c.s; c.x = a.x - a.X / c.s; c.y = a.y - a.Y / c.s; this._signs = null; this.need = true;
    },
    rearrange() { // a floor changed size while all are shown: make room, but keep the current floor where it is
        if (!this.all()) return; const a = this._arrange(this.visible(), this.dir || 'col', this._allS || this.cam.s), o = this.at(this.floor), n = a.place[this.floor];
        this.cam.x += n.x - o.x; this.cam.y += n.y - o.y; this.place = a.place; this.need = true;
    },

    // ---------- images ----------
    image(src) {
        if (!src) return null;
        let e = this._img.get(src);
        if (!e) {
            e = { ok: false, failed: false, lit: null }; this._img.set(src, e);
            const im = new Image();
            im.onload = () => {
                // black surroundings of the plan take on the ground colour instead
                const k = Math.min(1, 3200 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
                const x = c.getContext('2d'); x.fillStyle = this.C.ground; x.fillRect(0, 0, c.width, c.height);
                x.globalCompositeOperation = 'lighten'; x.drawImage(im, 0, 0, c.width, c.height);
                e.lit = c; e.ok = true; this._stale(); this.need = true;
            };
            im.onerror = () => { e.failed = true; if (this.onImageError) this.onImageError(src); };
            im.src = src;
        }
        return e.ok ? e.lit : null;
    },

    // ---------- the bare floor, found by flooding out from the doors until walls stop us ----------
    floorShape(f) { return this._flood(f); },
    _rugLayer(f) { // softer floor under the tables, kept inside the building; only drawn on the clean map
        const bare = this._flood(f), key = JSON.stringify(f.tables), R = this._rugs || (this._rugs = { c: document.createElement('canvas') }); if (R.bare === bare && R.key === key) return R.c;
        const o = R.c.getContext('2d'); R.c.width = bare.width; R.c.height = bare.height;
        const k = bare.width / f.width, m = f.pxPerMeter * 0.72; o.setTransform(k, 0, 0, k, 0, 0); o.fillStyle = this.C.rug; for (const q of f.tables) this._box(o, q, m, m * 0.5);
        o.setTransform(1, 0, 0, 1, 0, 0); o.globalCompositeOperation = 'destination-in'; o.drawImage(bare, 0, 0); R.bare = bare; R.key = key; return R.c;
    },
    _flood(f) {
        const key = [f.width, f.height].join('x') + JSON.stringify([f.walls, f.entrances, f.exits, f.restrooms, Layout.data.connectors.map(c => c.ends.filter(e => e.floor === f.id))]);
        const cache = this._shapes || (this._shapes = new Map()), old = cache.get(f.id);
        if (old && old.key === key) return old.c;
        if (old && old.key.split('[')[0] === key.split('[')[0]) { // while a wall is being dragged keep the last shape, and work out the new one once it rests
            if (old.next !== key) { old.next = key; old.at = performance.now(); clearTimeout(this._floodT); this._floodT = setTimeout(() => { this._stale(); this.need = true; }, 260); }
            if (performance.now() - old.at < 250) return old.c;
        }
        const k = 1300 / Math.max(f.width, f.height), w = Math.ceil(f.width * k), h = Math.ceil(f.height * k);
        const t = document.createElement('canvas'); t.width = w; t.height = h;
        // restrooms, stairs and elevators close gaps like walls do; the floor starts in front of their doors
        const ends = Layout.data.connectors.flatMap(c => c.ends.filter(e => e.floor === f.id)), rooms = f.restrooms || [], solid = [...rooms, ...ends], N = this.N, m = f.pxPerMeter;
        const front = (o, at) => { const n = N[o.side] || N.s, r = (o.rot || 0) * Math.PI / 180, u = n[0] ? n[0] * (o.w / 2 + 0.6 * m) : (at - 0.5) * o.w, v = n[0] ? (at - 0.5) * o.h : n[1] * (o.h / 2 + 0.6 * m); return { x: o.x + o.w / 2 + u * Math.cos(r) - v * Math.sin(r), y: o.y + o.h / 2 + u * Math.sin(r) + v * Math.cos(r) }; };
        const x = t.getContext('2d', { willReadFrequently: true });
        x.setTransform(k, 0, 0, k, 0, 0); x.fillStyle = x.strokeStyle = '#000'; x.lineCap = 'round'; x.lineJoin = 'round';
        for (const q of f.walls) this._wallPath(x, q);
        const im = x.getImageData(0, 0, w, h), d = im.data; let seen, leak, fat; for (const o of solid) this._box(x, o);
        // gaps too narrow to walk through should not let the floor spill out, so flood
        // between fattened walls first and then grow back by the same amount
        for (const wide of [0.42, 0.9, 1.6]) { // an outline with bigger gaps gets a second and a third try
            x.strokeStyle = '#000'; fat = wide * m; for (const q of f.walls) this._wallPath(x, q, fat); for (const o of solid) this._box(x, o, fat / 4);
            const D = x.getImageData(0, 0, w, h).data, st = []; seen = new Uint8Array(w * h); leak = false;
            const seed = (px, py) => { const c = Math.round(px * k), r = Math.round(py * k); if (c > 0 && r > 0 && c < w - 1 && r < h - 1) { const i = r * w + c; if (!seen[i] && D[i * 4 + 3] < 100) { seen[i] = 1; st.push(i); } } };
            for (const e of [...f.entrances, ...f.exits]) seed(e.x, e.y);
            for (const e of ends) { const p = front(e, 0.5); seed(p.x, p.y); } for (const e of rooms) { const p = front(e, e.doorAt == null ? 0.5 : e.doorAt); seed(p.x, p.y); }
            for (const s of f.stations) if (s.queue[0]) seed(s.queue[0].x, s.queue[0].y);
            if (!st.length) seed(f.width / 2, f.height / 2);
            while (st.length) {
                const i = st.pop(), c = i % w, r = (i / w) | 0;
                if (c < 2 || r < 2 || c > w - 3 || r > h - 3) { leak = true; break; }
                for (const j of [i - 1, i + 1, i - w, i + w]) if (!seen[j] && D[j * 4 + 3] < 100) { seen[j] = 1; st.push(j); }
            }
            if (!leak) break;
        }
        if (!leak) { let edge = []; for (let i = 0; i < seen.length; i++) if (seen[i]) edge.push(i); for (let n = Math.ceil(fat / 2 * k) + 1; n > 0; n--) { const next = []; for (const i of edge) for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < seen.length && !seen[j] && d[j * 4 + 3] < 100) { seen[j] = 1; next.push(j); } edge = next; } }
        for (let i = 0; i < seen.length; i++) { d[i * 4] = 244; d[i * 4 + 1] = 240; d[i * 4 + 2] = 226; d[i * 4 + 3] = leak || seen[i] ? 255 : 0; }
        const a = document.createElement('canvas'); a.width = w; a.height = h; a.getContext('2d').putImageData(im, 0, 0);
        const out = document.createElement('canvas'); out.width = w; out.height = h; const o = out.getContext('2d');
        for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) o.drawImage(a, dx, dy);
        o.setTransform(k, 0, 0, k, 0, 0); o.fillStyle = this.C.floor; for (const q of solid) this._box(o, q);
        cache.set(f.id, { key, c: out });
        return out;
    },

    // ---------- shapes ----------
    _box(x, o, grow, r) { // filled, rotated, rounded rectangle
        const g = grow || 0, cx = o.x + o.w / 2, cy = o.y + o.h / 2, w = o.w + g * 2, h = o.h + g * 2;
        x.save(); x.translate(cx, cy); if (o.rot) x.rotate(o.rot * Math.PI / 180);
        x.beginPath(); this._rr(x, -w / 2, -h / 2, w, h, r || 0); x.fill(); x.restore();
    },
    _rr(x, a, b, w, h, r) {
        if (w <= 0 || h <= 0) return;
        r = Math.max(0, Math.min(r, w / 2, h / 2));
        x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath();
    },
    _wallPath(x, w, extra) {
        if (w.kind === 'line') { x.lineWidth = w.thick + (extra || 0); x.beginPath(); w.pts.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.stroke(); } else this._box(x, w, (extra || 0) / 2);
    },
    _steps(x, r, horizontal, muted, ppm) { // stair treads inside a rectangle
        const n = Math.max(3, Math.round((horizontal ? r.w : r.h) / (ppm * 0.3))), C = this.C;
        x.save(); x.fillStyle = muted ? '#b9beb3' : '#e2e2d8'; x.fillRect(r.x, r.y, r.w, r.h);
        for (let i = 0; i < n; i++) {
            const a = i / n;
            x.fillStyle = muted ? 'rgba(60,75,66,.16)' : 'rgba(40,60,50,' + (0.05 + 0.15 * (i % 2)) + ')';
            horizontal ? x.fillRect(r.x + a * r.w, r.y, r.w / n, r.h) : x.fillRect(r.x, r.y + a * r.h, r.w, r.h / n);
            x.fillStyle = muted ? 'rgba(60,75,66,.3)' : 'rgba(40,60,50,.45)';
            horizontal ? x.fillRect(r.x + a * r.w, r.y, 2, r.h) : x.fillRect(r.x, r.y + a * r.h, r.w, 2);
        }
        x.strokeStyle = C.wall; x.lineWidth = 4; x.strokeRect(r.x, r.y, r.w, r.h); x.restore();
    },
    mix(a, b, t) { const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), A = p(a), B = p(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); },

    // ---------- offscreen layers ----------
    MARGIN: 160,
    _layer(i) { const f = Layout.data.floors[i], M = this._layers; if (!M.has(f.id)) M.set(f.id, { stat: { c: document.createElement('canvas') }, base: { c: document.createElement('canvas') } }); return M.get(f.id); },
    _stale() { for (const L of this._layers.values()) L.stat.key = L.base.key = null; },
    _tidy(vis) { const ids = new Set(vis.map(i => Layout.data.floors[i].id)); for (const [id, L] of this._layers) if (!ids.has(id)) { L.stat.c.width = L.base.c.width = 0; this._layers.delete(id); } },
    // the part of the scene a floor's layer covers, in whole device px at K device px per metre
    _region(i, K, margin) {
        const m = margin * this.dpr, X = Math.round(this.cam.x * K), Y = Math.round(this.cam.y * K); let x0 = X - m, y0 = Y - m, x1 = X + this.canvas.width + m, y1 = Y + this.canvas.height + m;
        if (this.all()) { const b = this.boundsM(i), p = this.at(i), q = this.pad; x0 = Math.max(x0, Math.floor((p.x + b.x0 - q) * K)); y0 = Math.max(y0, Math.floor((p.y + b.y0 - q) * K)); x1 = Math.min(x1, Math.ceil((p.x + b.x1 + q) * K)); y1 = Math.min(y1, Math.ceil((p.y + b.y1 + q) * K)); }
        return x1 > x0 && y1 > y0 ? { X: Math.round(x0), Y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) } : null;
    },
    _prep(L, R, i, K) { // size a layer and return its context in layout px
        if (L.c.width !== R.w || L.c.height !== R.h) { L.c.width = R.w; L.c.height = R.h; }
        const x = L.c.getContext('2d', { alpha: false }), k = K / Layout.data.floors[i].pxPerMeter, p = this.at(i);
        Object.assign(L, R, { K }); x.setTransform(k, 0, 0, k, p.x * K - R.X, p.y * K - R.Y);
        return x;
    },
    // Our own plan picture has the counters and tables painted on it. When one is moved or
    // deleted, paint floor over the old spot, or it looks as if there are two of them.
    _movedFrom(f) {
        if (typeof DefaultLayouts === 'undefined' || !/assets\/floorplan\.png$/.test(f.image.src || '')) return [];
        const o = this._plan || (this._plan = DefaultLayouts.secondFloorOnly().floors[0]); if (o.image.src !== f.image.src || o.width !== f.width || o.height !== f.height) return [];
        const out = []; for (const kind of ['stations', 'tables']) { const now = new Map(f[kind].map(q => [q.id, q])); for (const q of o[kind]) { const n = now.get(q.id); if (!n || Math.hypot(n.x - q.x, n.y - q.y) > 6 || Math.abs(n.w - q.w) > 6 || Math.abs(n.h - q.h) > 6 || (n.rot || 0) !== (q.rot || 0)) out.push({ q, table: kind === 'tables' }); } }
        return out;
    },
    _coverMoved(x, list, ppm) { for (const { q, table } of list) { x.fillStyle = table ? '#a3b8b1' : '#d5d6ce'; this._box(x, q, table ? ppm * 0.5 : 3, table ? ppm * 0.2 : 0); } },
    _renderBase(i, R, K) {
        const f = Layout.data.floors[i], L = this._layer(i).base, showImg = this.opts.image && f.image.visible && f.image.src, img = showImg ? this.image(f.image.src) : null;
        const shape = this.floorShape(f), moved = img ? this._movedFrom(f) : [], p = this.at(i);
        // not the layout version: dragging a table must not redo this, the costly part
        const key = [R.X, R.Y, R.w, R.h, K, p.x, p.y, f.width, f.height, f.image.opacity, moved.map(m => m.q.id)].join();
        if (L.key === key && L.shape === shape && L.img === img) return L;
        const x = this._prep(L, R, i, K); L.shape = shape; L.img = img; L.key = key;
        x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = this.C.ground; x.fillRect(0, 0, L.c.width, L.c.height); x.restore();
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        const all = this.all(); x.save(); x.shadowColor = 'rgba(8,28,20,.45)'; x.shadowBlur = (all ? 8 : 14) * this.dpr; x.shadowOffsetY = (all ? 2 : 4) * this.dpr; x.drawImage(shape, 0, 0, f.width, f.height); x.restore();
        if (img) { // the used floor at full strength, everything around it faded into the ground (left out when several floors share the screen)
            if (!all) { x.globalAlpha = f.image.opacity * 0.42; x.drawImage(img, 0, 0, f.width, f.height); this._coverMoved(x, moved, f.pxPerMeter); x.globalAlpha = 1; }
            const T = this._tmp || (this._tmp = { c: document.createElement('canvas') }), c = T.c; if (c.width !== L.c.width || c.height !== L.c.height) { c.width = L.c.width; c.height = L.c.height; }
            const y = c.getContext('2d'); y.setTransform(1, 0, 0, 1, 0, 0); y.globalCompositeOperation = 'source-over'; y.clearRect(0, 0, c.width, c.height); y.setTransform(x.getTransform()); y.imageSmoothingQuality = 'high'; y.drawImage(img, 0, 0, f.width, f.height); this._coverMoved(y, moved, f.pxPerMeter); y.globalCompositeOperation = 'destination-in'; y.drawImage(shape, 0, 0, f.width, f.height);
            x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = f.image.opacity; x.drawImage(c, 0, 0); x.restore();
        }
        return L;
    },
    _renderStatic(i, R, K, edit) {
        const f = Layout.data.floors[i], L = this._layer(i).stat, C = this.C, ppm = f.pxPerMeter, scale = K / this.dpr / ppm, base = this._renderBase(i, R, K);
        // whole device pixels keep a cached layer crisp when it is slid around
        const x = this._prep(L, R, i, K);
        x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(base.c, 0, 0); x.restore();
        if (!base.img) x.drawImage(this._rugLayer(f), 0, 0, f.width, f.height);
        const hair = Math.max(1.6, 0.9 / scale), sh = Math.max(2, 1.6 / scale);

        // stairwells that are part of the walls
        for (const w of f.walls) if (w.stairwell && w.kind === 'rect') this._steps(x, w, w.w > w.h, true, ppm);

        // soft shadows, light from the top left
        x.fillStyle = x.strokeStyle = 'rgba(30,45,38,.20)'; x.lineCap = 'round'; x.lineJoin = 'round';
        x.save(); x.translate(sh * 1.4, sh * 1.8);
        for (const w of f.walls) if (!w.stairwell) this._wallPath(x, w);
        for (const s of [...f.stations, ...(f.restrooms || [])]) this._box(x, s, 0, 5);
        for (const t of f.tables) if (t.shape === 'round') { x.beginPath(); x.ellipse(t.x + t.w / 2, t.y + t.h / 2, t.w / 2, t.h / 2, 0, 0, 7); x.fill(); } else this._box(x, t, 0, 4);
        x.restore();

        // chairs
        const chairs = [], S = 0.4 * ppm, half = S / 2;
        for (const t of f.tables) for (const p of DiningEngine.chairSpots(t, ppm)) chairs.push({ ...p, id: t.id });
        for (let i = 0; i < chairs.length; i++) for (let j = i + 1; j < chairs.length; j++) { // back to back chairs are tucked in, as in the engine
            const a = chairs[i], b = chairs[j]; if (a.id === b.id || a.t || b.t || Math.abs(a.x - b.x) > 0.42 || Math.hypot(a.x - b.x, a.y - b.y) > 0.42) continue;
            for (const c of [a, b]) { c.x += c.fx * 0.13; c.y += c.fy * 0.13; c.t = 1; }
        }
        x.beginPath(); const backs = [];
        for (const c of chairs) {
            const cx = c.x * ppm, cy = c.y * ppm, ux = c.fx, uy = c.fy, px = -uy, py = ux, P = (a, b) => [cx + ux * a + px * b, cy + uy * a + py * b];
            const q = [P(half, -half), P(half, half), P(-half, half), P(-half, -half)];
            x.moveTo(q[0][0], q[0][1]); x.lineTo(q[1][0], q[1][1]); x.lineTo(q[2][0], q[2][1]); x.lineTo(q[3][0], q[3][1]); x.closePath(); backs.push(q);
        }
        x.fillStyle = C.chair; x.fill();
        x.beginPath(); for (const q of backs) { x.moveTo(q[2][0], q[2][1]); x.lineTo(q[3][0], q[3][1]); }
        x.strokeStyle = C.chairLine; x.lineWidth = Math.max(4, hair); x.lineCap = 'butt'; x.stroke(); x.lineCap = 'round';

        // tables
        x.lineWidth = hair;
        for (const t of f.tables) {
            x.save(); x.translate(t.x + t.w / 2, t.y + t.h / 2); if (t.rot) x.rotate(t.rot * Math.PI / 180);
            x.beginPath(); if (t.shape === 'round') x.ellipse(0, 0, t.w / 2, t.h / 2, 0, 0, 7); else this._rr(x, -t.w / 2, -t.h / 2, t.w, t.h, 4);
            x.fillStyle = C.table; x.fill(); x.strokeStyle = C.tableLine; x.stroke(); x.restore();
        }

        // walls; anything thicker than a metre is a room or a machine, not a wall
        x.fillStyle = x.strokeStyle = C.wall;
        for (const w of f.walls) if (!w.stairwell) this._wallPath(x, w);
        for (const w of f.walls) if (!w.stairwell && w.kind === 'rect' && Math.min(w.w, w.h) > ppm * 0.6 && !(w.rot % 90) && !/planter/.test(w.id)) {
            const i = Math.max(3, 1.2 / scale); x.fillStyle = C.block; x.beginPath(); this._rr(x, w.x + i, w.y + i, w.w - 2 * i, w.h - 2 * i, 3); x.fill();
        }

        for (const w of f.walls) if (w.kind === 'rect' && /planter/.test(w.id)) this._planter(x, w, ppm);
        for (const r of f.restrooms || []) this._restroom(x, r, ppm, scale);

        // counters
        for (const s of f.stations) {
            const c = this.mix(s.color, '#5d5a50', 0.22);
            x.save(); x.translate(s.x + s.w / 2, s.y + s.h / 2); if (s.rot) x.rotate(s.rot * Math.PI / 180);
            x.globalAlpha = s.closed ? 0.45 : 1;
            x.beginPath(); this._rr(x, -s.w / 2, -s.h / 2, s.w, s.h, 6); x.fillStyle = c; x.fill(); x.strokeStyle = C.wall; x.lineWidth = hair * 1.2; x.stroke();
            const m = Math.min(s.w, s.h) * 0.2; x.beginPath(); this._rr(x, -s.w / 2 + m, -s.h / 2 + m, s.w - 2 * m, s.h - 2 * m, 4); x.fillStyle = this.mix(c, '#ffffff', 0.45); x.fill();
            if (s.style === 'walkalong') this._chevrons(x, f, s, this.mix(c, '#0d1a14', 0.45), scale);
            if (s.closed) { x.globalAlpha = 1; x.strokeStyle = C.wall; x.beginPath(); x.moveTo(-s.w / 2, -s.h / 2); x.lineTo(s.w / 2, s.h / 2); x.moveTo(s.w / 2, -s.h / 2); x.lineTo(-s.w / 2, s.h / 2); x.stroke(); }
            x.restore();
        }

        // stairs and elevators
        for (const c of Layout.data.connectors) c.ends.forEach((e, k) => { if (e.floor === f.id) this._connector(x, c, e, k, scale, ppm); });
        L.key = this._statKey(i, edit);
    },
    _planter(x, w, ppm) { // a box of plants, named so in the built-in hall
        const flat = w.w >= w.h, len = Math.max(w.w, w.h), dep = Math.min(w.w, w.h), n = Math.max(2, Math.round(len / dep / 0.8)); x.save(); x.translate(w.x + w.w / 2, w.y + w.h / 2); if (w.rot) x.rotate(w.rot * Math.PI / 180); if (!flat) x.rotate(Math.PI / 2);
        x.fillStyle = '#8a6f4d'; x.fillRect(-len / 2, -dep / 2, len, dep); for (let i = 0; i < n; i++) { const c = ((i + 0.5) / n - 0.5) * len; x.fillStyle = i % 2 ? '#5f9a5b' : '#4a8250'; x.beginPath(); x.arc(c, (i % 3 - 1) * dep * 0.1, dep * 0.62, 0, 7); x.fill(); } x.restore();
    },
    // Which way people move along a walk-along counter, in the counter's own frame: is it the wide
    // way (flat), and +1 or -1 along it.
    walkDir(f, s) {
        const w = Layout.walkOf(f, s), r = (s.rot || 0) * Math.PI / 180, dx = w.stop.x - w.start.x, dy = w.stop.y - w.start.y, u = dx * Math.cos(r) + dy * Math.sin(r), v = dy * Math.cos(r) - dx * Math.sin(r);
        return Math.abs(u) >= Math.abs(v) ? { flat: true, d: u >= 0 ? 1 : -1 } : { flat: false, d: v >= 0 ? 1 : -1 };
    },
    _chevrons(x, f, s, color, scale) {
        const { flat, d } = this.walkDir(f, s), len = Math.max(s.w, s.h), dep = Math.min(s.w, s.h), a = Math.min(dep * 0.24, 0.3 * len), gap = Math.max(a * 3.2, 15 / scale), n = Math.max(1, Math.floor((len - a * 3) / gap)); x.save(); if (!flat) x.rotate(Math.PI / 2);
        x.strokeStyle = color; x.lineWidth = Math.max(a * 0.42, 1.3 / scale); x.lineCap = 'round'; x.lineJoin = 'round'; x.beginPath();
        for (let i = 0; i < n; i++) { const c = (i - (n - 1) / 2) * gap; x.moveTo(c - d * a * 0.5, -a); x.lineTo(c + d * a * 0.5, 0); x.lineTo(c - d * a * 0.5, a); } x.stroke(); x.restore();
    },

    // ---------- restrooms ----------
    // where the door is, in the room's own frame: middle of the gap, direction out, half its width
    _wcDoor(r, ppm) { const [nx, ny] = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }[r.side] || [0, 1], L = nx ? r.h : r.w, g = Math.min(0.45 * ppm, L * 0.4), t = Math.max(g - L / 2, Math.min(L / 2 - g, ((r.doorAt == null ? 0.5 : r.doorAt) - 0.5) * L)); return { x: nx ? nx * r.w / 2 : t, y: nx ? t : ny * r.h / 2, nx, ny, g }; },
    _restroom(x, r, ppm, scale) {
        const C = this.C, t = Math.max(0.13 * ppm, 1.8 / scale), d = this._wcDoor(r, ppm), w = r.w, h = r.h, px = -d.ny, py = d.nx, g = d.g;
        x.save(); x.translate(r.x + w / 2, r.y + h / 2); if (r.rot) x.rotate(r.rot * Math.PI / 180);
        x.fillStyle = C.tile; x.fillRect(-w / 2, -h / 2, w, h);
        x.strokeStyle = C.wall; x.lineWidth = t; x.strokeRect(-w / 2 + t / 2, -h / 2 + t / 2, w - t, h - t);
        x.strokeStyle = C.floor; x.lineCap = 'butt'; x.lineWidth = t + 1 / scale; const ex = d.x - d.nx * t / 2, ey = d.y - d.ny * t / 2; x.beginPath(); x.moveTo(ex - px * g, ey - py * g); x.lineTo(ex + px * g, ey + py * g); x.stroke();
        const hx = d.x - px * g, hy = d.y - py * g, a = Math.atan2(py, px), b = Math.atan2(-d.ny, -d.nx); // the open door, swung inwards
        x.strokeStyle = 'rgba(34,53,45,.35)'; x.lineWidth = Math.max(1.5, 0.8 / scale); x.beginPath(); x.arc(hx, hy, 2 * g, Math.min(a, b), Math.max(a, b), Math.abs(a - b) > Math.PI); x.stroke();
        x.strokeStyle = C.wall; x.lineWidth = Math.max(3, 1.4 / scale); x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx - d.nx * 2 * g, hy - d.ny * 2 * g); x.stroke();
        x.restore();
    },
    // Simple figures, drawn to fit a box of height 1 centred on 0,0.
    _figure(x, kind, cx, cy, H) {
        x.save(); x.translate(cx, cy); x.scale(H, H); x.beginPath(); x.arc(0, -0.37, 0.115, 0, 7); x.fill(); x.beginPath();
        if (kind === 'women') { x.moveTo(-0.09, -0.22); x.lineTo(0.09, -0.22); x.lineTo(0.25, 0.2); x.lineTo(0.09, 0.2); x.lineTo(0.09, 0.48); x.lineTo(0.02, 0.48); x.lineTo(0.02, 0.2); x.lineTo(-0.02, 0.2); x.lineTo(-0.02, 0.48); x.lineTo(-0.09, 0.48); x.lineTo(-0.09, 0.2); x.lineTo(-0.25, 0.2); } else { x.moveTo(-0.19, -0.22); x.lineTo(0.19, -0.22); x.lineTo(0.19, 0.14); x.lineTo(0.11, 0.14); x.lineTo(0.11, 0.48); x.lineTo(0.02, 0.48); x.lineTo(0.02, 0.16); x.lineTo(-0.02, 0.16); x.lineTo(-0.02, 0.48); x.lineTo(-0.11, 0.48); x.lineTo(-0.11, 0.14); x.lineTo(-0.19, 0.14); }
        x.closePath(); x.fill(); x.restore();
    },
    _wcPlate(x, kind, cx, cy, h) { // the sign on the door
        const all = kind !== 'men' && kind !== 'women', w = all ? h * 1.5 : h; x.fillStyle = this.C.sign; x.beginPath(); this._rr(x, cx - w / 2, cy - h / 2, w, h, h * 0.18); x.fill(); x.fillStyle = '#fff';
        if (all) { this._figure(x, 'men', cx - h * 0.33, cy, h * 0.76); this._figure(x, 'women', cx + h * 0.33, cy, h * 0.76); x.fillRect(cx - 0.5, cy - h * 0.34, 1, h * 0.68); } else this._figure(x, kind, cx, cy, h * 0.8);
    },
    _drawRestrooms(x, sim) { // in CSS px: the sign, how many are inside, and whether there is a line
        const live = new Map((sim && sim.restrooms || []).map(q => [q.id, q]));
        for (const i of this.visible()) for (const r of Layout.data.floors[i].restrooms || []) {
            const s = this.viewOf(i).scale, p = this.toScreen(r.x + r.w / 2, r.y + r.h / 2, i), a = (r.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), k = Math.abs(Math.sin(a)), W = (r.w * c + r.h * k) * s, H = (r.w * k + r.h * c) * s; if (p.x < -W || p.y < -H || p.x > this.W + W || p.y > this.H + H) continue;
            const q = live.get(r.id), n = q ? q.inside.length : 0, line = q && q.line ? q.line.members.length : 0, tall = H > 44, h = Math.max(13, Math.min(34, (tall ? H - 24 : H) * 0.62, W * (r.kind === 'all' ? 0.42 : 0.6))), y = q && tall ? p.y - 7 : p.y;
            this._wcPlate(x, r.kind, p.x, y, h); if (!q || this.editing) continue;
            const f = Math.max(10.5, Math.min(13, h * 0.6)); x.textAlign = 'center'; x.textBaseline = 'middle';
            if (tall) { x.fillStyle = this.C.ink; x.font = `700 ${f}px ${this.FONT}`; x.fillText(W > 74 ? `${n} of ${r.stalls}` : `${n}/${r.stalls}`, p.x, y + h / 2 + f * 0.75); } else if (n) { x.fillStyle = '#fff'; x.strokeStyle = this.C.sign; x.lineWidth = 1.5; x.beginPath(); x.arc(p.x, p.y + h * 0.5 + 4, 6.5, 0, 7); x.fill(); x.stroke(); x.fillStyle = this.C.ink; x.font = `700 9.5px ${this.FONT}`; x.fillText(String(n), p.x, p.y + h * 0.5 + 4.5); }
            if (line && this.opts.signs) { const t = W > 60 ? `${line} in line` : String(line), fs = 10.5; x.font = `600 ${fs}px ${this.FONT}`; const w = x.measureText(t).width + (W > 60 ? 12 : 24), Y = Math.max(p.y - H / 2 + 1, y - h / 2 - 17), X = p.x - w / 2; x.fillStyle = this.STATUS.busy; x.beginPath(); this._rr(x, X, Y, w, 16, 8); x.fill(); x.fillStyle = '#fff'; if (W > 60) x.fillText(t, p.x, Y + 8.5); else { for (let j = 0; j < 3; j++) { x.beginPath(); x.arc(X + 6 + j * 4, Y + 8, 1.6, 0, 7); x.fill(); } x.textAlign = 'left'; x.fillText(t, X + 17, Y + 8.5); } }
        }
    },

    // ---------- stairs and elevators ----------
    N: { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] },
    _connector(x, c, e, k, scale, ppm) {
        const horiz = e.side === 'e' || e.side === 'w', C = this.C, cx = e.x + e.w / 2, cy = e.y + e.h / 2, N = this.N[e.side] || [0, 1], u = ppm / 50;
        if (c.kind === 'stairs') {
            this._steps(x, e, horiz, false, ppm);
            const up = k === 0, allowed = c.dir === 'both' || (c.dir === 'up') === up, len = (horiz ? e.w : e.h) * 0.36;
            // the arrow runs in from the open edge: that is the way you walk to leave this floor
            const ax = cx + N[0] * len, ay = cy + N[1] * len, bx = cx - N[0] * len * 0.8, by = cy - N[1] * len * 0.8, hd = Math.min(26 * u, len * 0.5);
            x.strokeStyle = allowed ? C.pine : '#8b938c'; x.fillStyle = x.strokeStyle; x.lineWidth = Math.max(9 * u, 1.6 / scale); x.lineCap = 'round';
            x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx + N[0] * hd, by + N[1] * hd); x.stroke();
            x.beginPath(); x.moveTo(bx, by); x.lineTo(bx + N[0] * hd * 1.5 + N[1] * hd, by + N[1] * hd * 1.5 + N[0] * hd); x.lineTo(bx + N[0] * hd * 1.5 - N[1] * hd, by + N[1] * hd * 1.5 - N[0] * hd); x.closePath(); x.fill();
            const fs = Math.max(20 * u, 10 / scale);
            if (Math.min(e.w, e.h) * scale > 24) { this._tag(x, up ? 'Up' : 'Down', cx + N[0] * len * 0.62, cy + N[1] * len * 0.62, fs, C.pine, '#fff'); }
        } else {
            x.fillStyle = C.car; x.fillRect(e.x, e.y, e.w, e.h); x.strokeStyle = C.wall; x.lineWidth = Math.max(6 * u, 1.8 / scale); x.strokeRect(e.x, e.y, e.w, e.h);
            this._carDoors(x, e, N, 0, scale, u);
        }
    },
    _carDoors(x, e, N, open, scale, u) { // two sliding doors on the side where people get on
        const W = N[0] ? e.h : e.w, X = e.x + e.w / 2 + N[0] * e.w / 2, Y = e.y + e.h / 2 + N[1] * e.h / 2, px = -N[1], py = N[0], a = W / 2 - 3 * u, b = a * (0.04 + 0.66 * open), t = Math.max(9 * u, 2.6 / scale);
        x.lineCap = 'butt'; x.strokeStyle = this.C.floor; x.lineWidth = t; x.beginPath(); x.moveTo(X - px * a, Y - py * a); x.lineTo(X + px * a, Y + py * a); x.stroke();
        x.strokeStyle = this.C.gold; x.beginPath(); for (const q of [-1, 1]) { x.moveTo(X + px * a * q, Y + py * a * q); x.lineTo(X + px * b * q, Y + py * b * q); } x.stroke();
    },
    _drawCars(x, sim, world) { // which floor the car is at, and its doors
        let again = false; const D = this._doors || (this._doors = new Map());
        for (const c of sim.connectors) if (c.kind === 'elevator' && c.car) { const src = Layout.data.connectors.find(q => q.id === c.id); if (!src) continue;
            src.ends.forEach((e, k) => {
                const i = Layout.floorIndex(e.floor); if (!this.shows(i)) return; world(i); const f = Layout.data.floors[i], here = c.car.at === k, u = f.pxPerMeter / 50, scale = this.cam.s / f.pxPerMeter, key = c.id + k, to = here && c.car.phase === 'open' ? 1 : 0, was = D.has(key) && !this.reduced ? D.get(key) : to, now = Math.abs(to - was) < 0.03 ? to : was + (to - was) * 0.22; D.set(key, now); if (now !== to) again = true;
                const m = Math.max(3 * u, 0.9 / scale);
                if (!here) { x.fillStyle = this.C.shaft; x.fillRect(e.x + m, e.y + m, e.w - 2 * m, e.h - 2 * m); x.strokeStyle = 'rgba(255,255,255,.22)'; x.lineWidth = Math.max(2 * u, 1 / scale); x.beginPath(); x.moveTo(e.x + m, e.y + m); x.lineTo(e.x + e.w - m, e.y + e.h - m); x.moveTo(e.x + e.w - m, e.y + m); x.lineTo(e.x + m, e.y + e.h - m); x.stroke(); }
                this._carDoors(x, e, this.N[e.side] || [0, 1], now, scale, u);
            }); }
        return again;
    },
    _liftPlate(x, cx, cy, h, moving) { // elevator sign: a person next to an up and a down arrow
        x.fillStyle = this.C.pine; x.beginPath(); this._rr(x, cx - h / 2, cy - h / 2, h, h, h * 0.18); x.fill(); x.fillStyle = '#fff'; this._figure(x, 'men', cx - h * 0.2, cy, h * 0.72);
        const tri = (y, d, on) => { x.fillStyle = on ? this.C.gold : '#fff'; x.beginPath(); x.moveTo(cx + h * 0.05, y + d * h * 0.1); x.lineTo(cx + h * 0.41, y + d * h * 0.1); x.lineTo(cx + h * 0.23, y - d * h * 0.14); x.closePath(); x.fill(); }; tri(cy - h * 0.17, 1, moving === 1); tri(cy + h * 0.17, -1, moving === -1);
    },
    // The same letter and colour at both ends of each set of stairs; in CSS px, so always readable.
    _drawBadges(x, sim) {
        const out = this._badges = [], many = Layout.data.floors.length > 1; if (!many) return; const s = this.cam.s, r = s < 11 ? 7 : 8.5, on = new Set([this.hover && this.hover.id, ...(this._selIds || [])]);
        for (const c of Layout.data.connectors) for (const e of c.ends) {
            const i = Layout.floorIndex(e.floor); if (!this.shows(i)) continue; const N = this.N[e.side] || [0, 1], lift = c.kind === 'elevator', h = Math.max(15, Math.min(28, s)), off = lift ? h / 2 + 3 : 0, p = this.toScreen(e.x + e.w / 2 - N[0] * e.w / 2, e.y + e.h / 2 - N[1] * e.h / 2, i), L = this.letter(c.id);
            let bx = p.x - N[0] * off, by = p.y - N[1] * off; if (bx < -20 || by < -20 || bx > this.W + 20 || by > this.H + 20) continue;
            if (lift) { const q = sim && sim.connectors.find(k => k.id === c.id), up = q && q.car && q.car.phase === 'moving' ? (q.car.at === 0 ? 1 : -1) : 0; this._liftPlate(x, bx, by, h, up); out.push({ id: c.id, x: bx, y: by, r: h * 0.6 }); const d = h / 2 + r + 1, S = this._signs, near = sim && S && S.tiny ? S.list.filter(g => g.i === i).map(g => this.toScreen(g.ax, g.ay, i)) : [], way = N[0] ? [[0, -d], [0, d], [-N[0] * d, 0]] : [[d, 0], [-d, 0], [0, -N[1] * d]];
                const [ox, oy] = way.find(([u, v]) => near.every(q => Math.hypot(q.x - bx - u, q.y - by - v) > r + 7)) || way[0]; bx += ox; by += oy; } // on a small map the letter keeps clear of the station dots
            x.beginPath(); x.arc(bx, by, on.has(c.id) ? r + 1.5 : r, 0, 7); x.fillStyle = L.color; x.fill(); x.lineWidth = 1.5; x.strokeStyle = on.has(c.id) ? this.C.gold : '#fffdf6'; x.stroke();
            x.fillStyle = '#fff'; x.font = `700 ${r * 1.3}px ${this.FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(L.text, bx, by + 0.5); out.push({ id: c.id, x: bx, y: by, r: r + 3 });
        }
    },
    _link(x, c, dash) { // a line between the two ends of a set of stairs, across the gap between the floors
        const [a, b] = c.ends.map(e => this.toScreen(e.x + e.w / 2, e.y + e.h / 2, Layout.floorIndex(e.floor))), color = this.letter(c.id).color; x.lineCap = 'round'; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.strokeStyle = 'rgba(255,253,246,.92)'; x.lineWidth = 7; x.stroke(); x.strokeStyle = color; x.lineWidth = 3; if (dash) x.setLineDash([7, 6]); x.stroke(); x.setLineDash([]);
        for (const p of [a, b]) { x.beginPath(); x.arc(p.x, p.y, 5, 0, 7); x.fillStyle = color; x.fill(); x.lineWidth = 2; x.strokeStyle = '#fffdf6'; x.stroke(); }
    },
    _tag(x, text, cx, cy, fs, bg, fg) {
        x.font = `600 ${fs}px ${this.FONT}`; const w = x.measureText(text).width + fs * 0.9, h = fs * 1.5;
        x.fillStyle = bg; x.beginPath(); this._rr(x, cx - w / 2, cy - h / 2, w, h, h / 2); x.fill();
        x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, cx, cy + fs * 0.05);
    },
    FONT: '"Avenir Next", "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif',
    _statKey(i, edit) { const f = Layout.data.floors[i], p = this.at(i); return [f.id, this._version, this.opts.image, f.image.visible, f.image.opacity, p.x, p.y, this.all() ? this.pad : '', this.W, this.H, this.dpr, !!edit].join(); },

    // ---------- the frame ----------
    // s: {mode, sim, alpha, prev, sel, now}   returns true if another frame is wanted soon
    draw(s) {
        const c = this.cam, x = this.ctx, now = s.now || performance.now(), edit = s.mode === 'edit', D = this.dpr, K = c.s * D, vis = this.visible(), F = Layout.data.floors;
        c.x = Math.round(c.x * K) / K; c.y = Math.round(c.y * K) / K;
        let again = false;
        if (c.s !== this._lastScale) { this._lastScale = c.s; this._zoomT = now; }
        const settled = now - (this._zoomT || 0) > 110; s.settled = settled;
        x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = this.C.ground; x.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this._tidy(vis); for (const i of vis) again = this._blit(x, i, K, settled, edit) || again;

        const world = i => { const f = F[i], p = this.at(i), k = K / f.pxPerMeter; x.setTransform(k, 0, 0, k, (p.x - c.x) * K, (p.y - c.y) * K); }, screen = () => x.setTransform(D, 0, 0, D, 0, 0);
        const sim = s.sim;
        if (edit) {
            screen(); this._drawRestrooms(x, null); this._drawDoors(x, null); this._drawBadges(x, null);
            world(this.floor); x.save();
            if (typeof Editor !== 'undefined' && Editor.draw) Editor.draw(x, this.view.scale, this.floor);
            x.restore(); screen();
            return true;
        }
        this._selIds = (s.sel || []).filter(e => e.type === 'connector').map(e => e.id);
        if (sim) {
            if (this.opts.heat) for (const i of vis) { world(i); again = this._drawHeat(x, sim, now, i) || again; }
            again = this._drawCars(x, sim, world) || again;
            screen(); this._drawRestrooms(x, sim);
            this._drawFocus(x, s, now, world, screen);
            screen(); this._layoutSigns(x, s, settled); this._drawBadges(x, sim);
            if (this.opts.people) { screen(); again = this._drawPeople(x, s, now) || again; }
            screen(); this._drawDoors(x, sim); this._drawLinks(x, s); if (this.opts.signs) this._drawSigns(x, s);
        }
        screen(); if (this.all()) this._drawTitles(x, sim);
        return again;
    },
    _blit(x, i, K, settled, edit) { // the cached picture of one floor, redrawn first if it no longer fits
        const need = this._region(i, K, 0); if (!need) return false;
        const L = this._layer(i).stat, same = L.key === this._statKey(i, edit), ratio = K / (L.K || 1), e = 1.01 / K;
        const covered = same && need.X / K >= L.X / L.K - e && need.Y / K >= L.Y / L.K - e && (need.X + need.w) / K <= (L.X + L.w) / L.K + e && (need.Y + need.h) / K <= (L.Y + L.h) / L.K + e;
        let again = K !== L.K;
        if (!same || (K !== L.K && settled) || (!covered && (K === L.K || ratio < 0.55 || ratio > 1.8))) { this._renderStatic(i, this._region(i, K, this.MARGIN), K, edit); again = true; }
        const k = K / L.K, dx = L.X * k - this.cam.x * K, dy = L.Y * k - this.cam.y * K;
        x.imageSmoothingEnabled = k !== 1; x.drawImage(L.c, k === 1 ? Math.round(dx) : dx, k === 1 ? Math.round(dy) : dy, L.c.width * k, L.c.height * k); x.imageSmoothingEnabled = true;
        return again;
    },

    // ---------- names above the floors ----------
    _drawTitles(x, sim) {
        const A = this.area, n = this._counts || []; x.textBaseline = 'middle'; x.textAlign = 'left'; this._titles = [];
        for (const i of this.visible()) {
            const r = this.frame(i), X1 = Math.min(r.x + r.w, this.W - A.r), Y1 = Math.min(r.y + r.h, this.H - A.b); if (X1 - Math.max(r.x, A.l) < 60 || Y1 - Math.max(r.y, A.t) < 34) continue;
            const num = (n[i] || 0).toLocaleString('en-US'); let name = Layout.data.floors[i].name, count = sim ? num + (n[i] === 1 ? ' person' : ' people') : '', a, w; const h = 23, room = this.dir === 'row' && this.visible().length > 1 ? Math.max(110, X1 - Math.max(r.x, A.l) + 4) : Infinity;
            const size = () => { x.font = `700 14px ${this.FONT}`; a = x.measureText(name).width; x.font = `500 13px ${this.FONT}`; w = a + (count ? x.measureText(count).width + 10 : 0) + 18; }; size(); if (w > room && sim) { count = num; size(); } while (w > room && name.length > 6) { name = name.replace(/.\u2026?$/, '').trimEnd() + '\u2026'; size(); }
            let X = Math.max(r.x, A.l), Y = Math.max(r.y - h - 3, A.t); // stays in view when the top of the floor is out of sight
            if (X + w > this.W - A.r) X = Math.max(A.l, this.W - A.r - w);
            for (const o of [...this.avoid, ...this._titles]) if (X < o.x + o.w + 6 && o.x < X + w && Y < o.y + o.h + 4 && o.y < Y + h) Y = o.y + o.h + 6; X = Math.round(X); Y = Math.round(Y);
            x.fillStyle = '#0f3329'; x.beginPath(); this._rr(x, X, Y, w, h, 6); x.fill(); x.fillStyle = '#fffdf6'; x.font = `700 14px ${this.FONT}`; x.fillText(name, X + 9, Y + h / 2 + 0.5); x.fillStyle = '#cfe0d6'; x.font = `500 13px ${this.FONT}`; x.fillText(count, X + 19 + a, Y + h / 2 + 0.5); this._titles.push({ i, x: X, y: Y, w, h });
        }
    },

    // ---------- doors to the outside ----------
    _drawDoors(x, sim) {
        const S = this._signs; for (const i of this.visible()) { const f = Layout.data.floors[i], all = [...f.entrances, ...f.exits]; for (const [list, isIn] of [[f.entrances, true], [f.exits, false]]) for (const e of list) {
            const p = this.toScreen(e.x, e.y, i); if (p.x < -60 || p.y < -30 || p.x > this.W + 60 || p.y > this.H + 30) continue; const c = isIn ? '#1c7a55' : '#7c3b2e', r = Math.max(5, Math.min(9, this.cam.s * 0.26)), at = sim && S && S.doors.get(e.id), t = isIn ? 'In' : 'Out';
            let fan = 0; if (!at) for (const o of all) if (o !== e && Math.abs(o.x - e.x) * this.cam.s / f.pxPerMeter < 40) { const d = (e.y - o.y) * this.cam.s / f.pxPerMeter; if (Math.abs(d) < 18.5) fan += (d < 0 || (d === 0 && isIn) ? -1 : 1) * (18.5 - Math.abs(d)) / 2; }
            x.beginPath(); x.arc(p.x, p.y, r, 0, 7); x.fillStyle = c; x.fill(); x.lineWidth = 1.7; x.strokeStyle = '#fff'; x.stroke();
            x.font = `600 11px ${this.FONT}`; const w = x.measureText(t).width + 10; this._tag(x, t, p.x + (at ? at.dx : r + 3 + w / 2), p.y + (at ? at.dy : fan), 11, c, '#fff');
        } }
    },

    // ---------- heat map ----------
    // One colour scale for the whole building, so the floors can be compared.
    _drawHeat(x, sim, now, i) {
        const kind = this.opts.heat, H = this._heat, f = Layout.data.floors[i], h = sim.heats[i]; let again = false; if (!h) return false;
        if (H.sim !== sim || H.kind !== kind) { this._heat = { sim, kind, floors: [], max: 0 }; return this._drawHeat(x, sim, now, i); }
        const old = H.floors.length !== sim.heats.length || (H.time !== sim.time && now - H.at > 450);
        if (old) { H.time = sim.time; H.at = now; sim.heats.forEach((q, j) => { const e = H.floors[j] || (H.floors[j] = { c: document.createElement('canvas') }); e.out = this._heatBlur(q, kind); e.max = this._heatMax(e.out); e.old = true; }); const m = Math.max(...H.floors.map(e => e.max)); if (Math.abs(m - H.max) > H.max * 0.02) for (const e of H.floors) e.old = true; H.max = m; H.did = 0; }
        const e = H.floors[i]; if (e.old) { if (H.frame === now && e.w) again = true; else { this._heatPaint(e, h, H.max); H.frame = now; } } // at most one repaint per frame, once there is something to show
        const m = h.cell * f.pxPerMeter; x.imageSmoothingQuality = 'high'; x.drawImage(e.c, 0, 0, h.cols * m, h.rows * m); return again;
    },
    _heatBlur(h, kind) {
        const src = h[kind], c = h.cols, r = h.rows, tmp = new Float32Array(c * r), out = new Float32Array(c * r);
        const blur = (a, b, dx) => { for (let j = 0; j < r; j++) for (let i = 0; i < c; i++) { let s = 0, w = 0; for (let q = -2; q <= 2; q++) { const ii = dx ? i + q : i, jj = dx ? j : j + q; if (ii < 0 || jj < 0 || ii >= c || jj >= r) continue; const g = [6, 4, 1][Math.abs(q)]; s += a[jj * c + ii] * g; w += g; } b[j * c + i] = s / w; } };
        blur(src, tmp, true); blur(tmp, out, false); return out;
    },
    _heatMax(out) { const vals = []; for (const q of out) if (q > 1e-3) vals.push(q); vals.sort((a, b) => a - b); return vals.length ? Math.max(vals[Math.floor(vals.length * 0.985)], vals[vals.length - 1] * 0.35) : 0; },
    _heatPaint(e, h, max) {
        const c = h.cols, r = h.rows, out = e.out, U = 4, w2 = c * U, h2 = r * U, cv = e.c; if (cv.width !== w2 || cv.height !== h2) { cv.width = w2; cv.height = h2; }
        const g = cv.getContext('2d'), im = g.createImageData(w2, h2), d = im.data, R = this.HEAT;
        if (max > 0) for (let j = 0; j < h2; j++) for (let i = 0; i < w2; i++) {
            const gx = Math.min(c - 1.001, Math.max(0, (i + 0.5) / U - 0.5)), gy = Math.min(r - 1.001, Math.max(0, (j + 0.5) / U - 0.5)), a = gx | 0, b = gy | 0, fx = gx - a, fy = gy - b, o = b * c + a;
            const q = (out[o] * (1 - fx) + out[o + 1] * fx) * (1 - fy) + (out[o + c] * (1 - fx) + out[o + c + 1] * fx) * fy;
            const t = Math.min(1, Math.sqrt(q / max)); if (t < 0.12) continue;
            const p = t * (R.length - 1), n = Math.min(R.length - 2, p | 0), u = p - n, z = (j * w2 + i) * 4;
            for (let m = 0; m < 3; m++) d[z + m] = R[n][m] + (R[n + 1][m] - R[n][m]) * u;
            d[z + 3] = 255 * Math.min(0.86, (t - 0.12) * 2.6);
        }
        g.putImageData(im, 0, 0); e.old = false; e.w = w2;
    },
    // ---------- people ----------
    mood(a, sim) { // 0 fine ... 4 fed up
        let w = 0;
        if (a.mode === 'line') w = (sim.time - a.joinT) / Math.max(60, a.patience);
        else if (a.mode === 'lift' && a.ride) w = (sim.time - a.ride.t0) / 150;
        else if (a.state === 'waitSeat') w = 0.35 + a.seatWaitT / 240;
        else if (a.hungryWhy) w = 1.2;
        return w < 0.2 ? 0 : w < 0.4 ? 1 : w < 0.65 ? 2 : w < 1 ? 3 : 4;
    },
    // the same three groups the engine counts for the chart; people being served are no longer in line
    doing(a) { return a.state === 'eating' || a.state === 'lingering' ? 'eating' : a.mode === 'line' || a.mode === 'lift' || a.state === 'waitSeat' ? 'waiting' : 'walking'; },
    colorOf(a, sim) { const by = this.opts.colorBy; return by === 'mood' ? this.MOOD[this.mood(a, sim)] : by === 'doing' ? this.DOING[this.doing(a)] : this.DIET[a.diet]; },
    hasTray(a) {
        if (a.state === 'toSeat' || a.state === 'waitSeat') return true;
        return (a.state === 'toLine' || a.state === 'inLine' || a.state === 'toCounter') && a.stn && (a.stn.kind === 'dish' || (a.stn.kind === 'drinks' && a.ate));
    },
    HAIR: ['#2d2019', '#5a3a22', '#17191b', '#8a5a2c', '#c09a55', '#3b2a26'],
    bodyPx() { const m = this.cam.s; return Math.max(m, Math.min(18.5, m * 1.7)); }, // px per "metre" of a drawn person
    _sprite(color, hair, kind) {
        const m = Math.round(this.bodyPx() * this.dpr * 2) / 2, key = color + hair + kind + m;
        let c = this._sprites.get(key);
        if (c) return c;
        if (this._sprites.size > 900) this._sprites.clear();
        c = document.createElement('canvas'); const n = Math.ceil(m * 1.5); c.width = c.height = n;
        const x = c.getContext('2d'); x.translate(n / 2, n / 2); x.scale(m, m); // facing +x
        const tray = kind === 'tray', sit = kind === 'sit';
        x.fillStyle = 'rgba(20,35,28,.28)'; x.beginPath(); x.ellipse(0.03, 0.05, 0.19, 0.27, 0, 0, 7); x.fill();
        if (tray || sit) {
            const d = sit ? 0.46 : 0.3;
            if (tray) { // arms
                x.strokeStyle = this.mix(color, '#14241d', 0.15); x.lineWidth = 0.09; x.lineCap = 'round';
                x.beginPath(); x.moveTo(0.02, -0.2); x.lineTo(0.24, -0.15); x.moveTo(0.02, 0.2); x.lineTo(0.24, 0.15); x.stroke();
            }
            x.fillStyle = sit ? '#b98a4a' : '#a8743a'; x.beginPath(); this._rr(x, d - 0.12, -0.19, 0.24, 0.38, 0.04); x.fill();
            x.fillStyle = '#fff'; x.beginPath(); x.arc(d, 0.03, 0.09, 0, 7); x.fill();
        }
        x.beginPath(); x.ellipse(0, 0, 0.18, 0.28, 0, 0, 7); x.fillStyle = color; x.fill();
        x.lineWidth = 0.04; x.strokeStyle = this.mix(color, '#0d1a14', 0.5); x.stroke();
        x.fillStyle = this.C.skin; x.beginPath(); x.arc(0.05, 0, 0.09, 0, 7); x.fill();
        x.fillStyle = hair; x.beginPath(); x.arc(0.01, 0, 0.1, 0, 7); x.fill();
        this._sprites.set(key, c); return c;
    },
    // Someone took the stairs or the elevator to another floor. When both floors are on screen they
    // glide across the gap, so the eye can follow them instead of seeing one vanish and one appear.
    HOP: 520,
    hop(a, x, y, floor) { const o = this._hops.get(a.id), t = performance.now(); if (this.reduced || this.speed >= 60 || !this.all() || (o && t - o.t < this.HOP)) return; this._hops.set(a.id, { t, x, y, floor }); },
    _hopAt(a) { const o = this._hops.get(a.id); if (!o) return null; const t = (performance.now() - o.t) / this.HOP; if (t >= 1 || !this.all()) { this._hops.delete(a.id); return null; } return { o, k: t * t * (3 - 2 * t) }; },
    // where an agent is drawn, in CSS px, blending between two simulation steps
    agentScreen(a, s) {
        const c = this.cam, q = this.at(a.floor); let ax = a.x, ay = a.y;
        const p = s.prev; if (p && a.id < p.n) { const f = p.f[a.id]; if (f === a.floor) { if (s.alpha < 1) { const dx = ax - p.x[a.id], dy = ay - p.y[a.id]; if (dx * dx + dy * dy < 4) { ax -= dx * (1 - s.alpha); ay -= dy * (1 - s.alpha); } } } else if (f >= 0) this.hop(a, p.x[a.id], p.y[a.id], f); }
        let X = (ax + q.x - c.x) * c.s, Y = (ay + q.y - c.y) * c.s;
        if (this._hops.size) { const h = this._hopAt(a); if (h) { const z = this.at(h.o.floor), x0 = (h.o.x + z.x - c.x) * c.s, y0 = (h.o.y + z.y - c.y) * c.s; X = x0 + (X - x0) * h.k; Y = y0 + (Y - y0) * h.k; return { x: X, y: Y, x0, y0, hop: h.k }; } }
        return { x: X, y: Y };
    },
    _drawPeople(x, s, now) {
        const sim = s.sim, D = this.dpr, W = this.W, H = this.H, bubbles = [], all = this.all(), late = [], n = this._counts = Layout.data.floors.map(() => 0);
        const put = (a, p) => {
            const sit = a.state === 'eating' || a.state === 'lingering', c = this._sprite(this.colorOf(a, sim), this.HAIR[a.id % this.HAIR.length], sit ? 'sit' : this.hasTray(a) ? 'tray' : 'std');
            const l = Math.hypot(a.hx, a.hy) || 1, co = a.hx / l * 1, si = a.hy / l;
            x.setTransform(co, si, -si, co, p.x * D, p.y * D); x.drawImage(c, -c.width / 2, -c.height / 2);
        };
        x.globalAlpha = this.opts.heat ? 0.4 : 1;
        for (const a of sim.agents) {
            n[a.floor]++; if ((!all && a.floor !== this.floor) || a.mode === 'inside') continue;
            const p = this.agentScreen(a, s); if (p.hop != null) { late.push([a, p]); continue; } if (p.x < -30 || p.y < -30 || p.x > W + 30 || p.y > H + 30) continue;
            put(a, p);
            const th = a.thoughts.length ? a.thoughts[a.thoughts.length - 1] : null;
            if (th && th.tone === 'bad' && sim.time - th.t < 45) bubbles.push(p);
        }
        x.setTransform(D, 0, 0, D, 0, 0); x.globalAlpha = 1;
        const r = this.bodyPx() * 0.42;
        for (const p of bubbles) { // someone just thought something unhappy
            const bx = p.x + r * 0.7, by = p.y - r * 0.8, q = Math.min(9, Math.max(5, r * 0.75));
            x.fillStyle = '#fff'; x.strokeStyle = this.STATUS.bad; x.lineWidth = 1.5; x.beginPath(); x.arc(bx, by, q, 0, 7); x.fill(); x.stroke();
            x.fillStyle = this.STATUS.bad; x.fillRect(bx - 1, by - q * 0.55, 2, q * 0.62); x.fillRect(bx - 1, by + q * 0.28, 2, 2);
        }
        if (late.length) { // on the way between two floors
            x.lineCap = 'round'; x.strokeStyle = `rgba(255,253,246,${this.speed >= 20 ? 0.2 : 0.75})`; x.lineWidth = Math.max(2, r * 0.6); for (const [, p] of late) { const k = Math.max(0, p.hop - 0.35) / (p.hop || 1); x.beginPath(); x.moveTo(p.x0 + (p.x - p.x0) * k, p.y0 + (p.y - p.y0) * k); x.lineTo(p.x, p.y); x.stroke(); }
            for (const [a, p] of late) put(a, p); x.setTransform(D, 0, 0, D, 0, 0);
        }
        return late.length > 0;
    },
    // selection: ring + path for a student, lit-up line for a station
    _drawFocus(x, s, now, world, screen) {
        const F = Layout.data.floors, S = this.cam.s, sel = s.sel || [];
        for (const e of sel) {
            if (e.type === 'student') {
                const a = e.agent; if (!a || a.state === 'gone' || !this.shows(a.floor)) continue;
                const i = a.floor, ppm = F[i].pxPerMeter, sc = S / ppm; world(i);
                if (a.mode === 'inside') { const r = (F[i].restrooms || []).find(q => a.room && q.id === a.room.id); if (r) this._outline(x, r, sc); continue; }
                const p = this.agentScreen(a, s), v = this.viewOf(i), w = { x: p.x / v.scale + v.x, y: p.y / v.scale + v.y };
                if (a.path && a.path.length && a.mode === 'walk') {
                    x.beginPath(); x.moveTo(w.x, w.y); for (const q of a.path) x.lineTo(q.x * ppm, q.y * ppm);
                    this._dashes(x, sc); const q = a.path[a.path.length - 1]; if (!a.via || !this.all()) this._goal(x, q.x * ppm, q.y * ppm, sc);
                }
                if (a.dest && a.dest.floor !== i && this.shows(a.dest.floor) && F[a.dest.floor]) { const j = a.dest.floor; world(j); this._goal(x, a.dest.x * F[j].pxPerMeter, a.dest.y * F[j].pxPerMeter, S / F[j].pxPerMeter); world(i); }
                const pulse = this.reduced ? 0 : Math.sin(now / 260) * 1.5, r = (this.bodyPx() * 0.42 + 4 + pulse) / sc;
                x.beginPath(); x.arc(w.x, w.y, r, 0, 7); x.fillStyle = 'rgba(245,184,46,.35)'; x.fill(); x.strokeStyle = this.C.pine; x.lineWidth = 4.5 / sc; x.stroke(); x.strokeStyle = this.C.gold; x.lineWidth = 2.5 / sc; x.stroke();
            } else if (e.type === 'station' || e.type === 'restroom') {
                const st = (e.type === 'station' ? s.sim.stations : s.sim.restrooms || []).find(q => q.id === e.id); if (!st || !this.shows(st.floor)) continue;
                const ppm = F[st.floor].pxPerMeter, L = st.line, src = st.src; world(st.floor);
                if (L && L.xs) {
                    const n = Math.min(L.xs.length, Math.round(Math.max(e.type === 'station' ? L.drawn || 0 : 0, (L.members.length + 1) * 0.62) / 0.1));
                    x.beginPath(); for (let i = 0; i < n; i += 2) { const X = L.xs[i] * ppm, Y = L.ys[i] * ppm; i ? x.lineTo(X, Y) : x.moveTo(X, Y); }
                    x.strokeStyle = 'rgba(245,184,46,.5)'; x.lineWidth = 0.6 * ppm; x.lineCap = 'round'; x.lineJoin = 'round'; x.stroke();
                }
                if (src) this._outline(x, src, S / ppm);
            }
        }
        for (const id of new Set([...this._selIds, this.hover && this.hover.id])) { const c = id && Layout.data.connectors.find(q => q.id === id); if (c) for (const q of c.ends) { const i = Layout.floorIndex(q.floor); if (this.shows(i)) { world(i); this._outline(x, q, S / F[i].pxPerMeter); } } }
        const fl = s.flash; if (fl && now < fl.until && this.shows(fl.floor)) {
            world(fl.floor); const sc = S / F[fl.floor].pxPerMeter, t = this.reduced ? 0.4 : ((fl.until - now) / 500) % 1; x.beginPath(); x.arc(fl.x, fl.y, (24 + 40 * (1 - t)) / sc, 0, 7); x.strokeStyle = this.C.gold; x.globalAlpha = 0.35 + 0.65 * t; x.lineWidth = 5 / sc; x.stroke(); x.globalAlpha = 1;
        }
        screen();
    },
    _dashes(x, sc) { x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#fff'; x.lineWidth = 6 / sc; x.stroke(); x.strokeStyle = this.C.pine; x.lineWidth = 2.5 / sc; x.setLineDash([7 / sc, 5 / sc]); x.stroke(); x.setLineDash([]); },
    _goal(x, X, Y, sc) { x.beginPath(); x.arc(X, Y, 5.5 / sc, 0, 7); x.fillStyle = this.C.gold; x.fill(); x.strokeStyle = this.C.pine; x.lineWidth = 2 / sc; x.stroke(); },
    // Lines across the gap: for the stairs that are picked or pointed at, and for the ones a chosen student is about to take.
    _drawLinks(x, s) {
        if (!this.all()) return; const on = new Map(); for (const id of this._selIds) on.set(id, false); if (this.hover) on.set(this.hover.id, false);
        for (const e of s.sel || []) if (e.type === 'student' && e.agent.state !== 'gone') { const a = e.agent, c = a.via ? a.via.conn : a.ride ? a.ride.conn : null; if (c && !on.has(c.id)) on.set(c.id, true); }
        for (const [id, dash] of on) { const c = Layout.data.connectors.find(q => q.id === id); if (c) this._link(x, c, dash); }
    },
    _outline(x, o, sc) { x.save(); x.translate(o.x + o.w / 2, o.y + o.h / 2); if (o.rot) x.rotate(o.rot * Math.PI / 180); const g = 4 / sc; x.beginPath(); this._rr(x, -o.w / 2 - g, -o.h / 2 - g, o.w + 2 * g, o.h + 2 * g, 9); x.strokeStyle = this.C.gold; x.lineWidth = 4 / sc; x.stroke(); x.restore(); },

    // ---------- signs ----------
    waitText(sec) { const m = sec / 60; return m < 0.5 ? '0 min' : m < 1 ? '<1 min' : Math.round(m) + ' min'; },
    status(sec, open) { const m = Math.round(sec / 60); return open === false ? 'closed' : m < 3 ? 'calm' : m < 6 ? 'busy' : 'bad'; }, // from the rounded minutes, so two signs with the same number look the same
    _layoutSigns(x, s, settled) { // signs and door labels keep their places until the zoom, the window or the layout changes
        const S = this._signs, key = [this.all(), this.floor, this.W, this.H, JSON.stringify(this.area)].join(); if (!S || S.sim !== s.sim || (settled && (S.s !== this.cam.s || S.key !== key))) this._placeSigns(x, s.sim, key);
    },
    _placeSigns(x, sim, key) {
        const A = this.area, F = Layout.data.floors, vis = this.visible(), S = this.cam.s, list = [], boxes = [], lines = [], spots = [], seats = [], doors = new Map(), body = this.bodyPx() * 0.35, area = { x: A.l, y: A.t, X: this.W - A.r, Y: this.H - A.b };
        const rect = (o, i) => { const k = S / F[i].pxPerMeter, r = (o.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r)), hw = (o.w * c + o.h * s) / 2 * k, hh = (o.w * s + o.h * c) / 2 * k, p = this.toScreen(o.x + o.w / 2, o.y + o.h / 2, i); return { x: p.x - hw, y: p.y - hh, w: 2 * hw, h: 2 * hh, cx: p.x, cy: p.y }; };
        const hit = (a, b, g) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g, m = (X, Y, i) => { const p = this.at(i), c = this.cam; return { x: (X + p.x - c.x) * S, y: (Y + p.y - c.y) * S }; };
        for (const s of sim.stations) if (this.shows(s.floor)) { const b = rect(s.src, s.floor); boxes.push(b); list.push({ s, b, id: s.id, i: s.floor }); if (s.line && s.line.xs) for (let i = 0; i < Math.min(s.line.xs.length, 110); i += 4) lines.push(m(s.line.xs[i], s.line.ys[i], s.floor)); for (const o of s.spots || []) spots.push(m(o.x, o.y, s.floor)); }
        const frames = vis.map(i => ({ i, ...this.frame(i) })), many = vis.length > 1;
        for (const i of vis) { const f = F[i]; for (const t of f.tables) seats.push(rect(t, i)); for (const r of f.restrooms || []) boxes.push({ ...rect(r, i), cost: 120 }); for (const c of Layout.data.connectors) for (const e of c.ends) if (e.floor === f.id) { const b = rect(e, i); boxes.push({ ...b, cost: 40 }); const n = this.N[e.side] || [0, 1], q = c.kind === 'elevator' ? 26 : 10, h = c.kind === 'elevator' ? 13 : 0; boxes.push({ x: b.cx - n[0] * (b.w / 2 + h) - q, y: b.cy - n[1] * (b.h / 2 + h) - 10, w: 2 * q, h: 20, cost: 95 }); } }
        if (many) for (const r of frames) boxes.push({ x: r.x, y: r.y - 26, w: 9 * F[r.i].name.length + 100, h: 23, cost: 200 });
        // the labels of the doors come first: a sign may never cover one. All doors of a floor get theirs on the same side.
        const all = vis.flatMap(i => [...F[i].entrances.map(e => ({ e, i, t: 'In' })), ...F[i].exits.map(e => ({ e, i, t: 'Out' }))]).map(d => { const p = this.toScreen(d.e.x, d.e.y, d.i); return { ...d, p, dot: { x: p.x - 8, y: p.y - 8, w: 16, h: 16 } }; }), tags = [];
        x.font = `600 11px ${this.FONT}`; const tag = (d, n) => { const w = x.measureText(d.t).width + 10, h = 17, e = d.nudge || 0, [dx, dy] = [[12 + w / 2, e], [-12 - w / 2, e], [0, -18], [0, 18]][n]; return { x: d.p.x + dx - w / 2, y: d.p.y + dy - h / 2, w, h, dx, dy }; };
        const cost = (d, r) => { let c = r.x < area.x || r.x + r.w > area.X || r.y < area.y || r.y + r.h > area.Y ? 60 : 0; for (const o of all) if (o !== d && hit(o.dot, r, 0)) c += 50; for (const o of tags) if (hit(o, r, 1)) c += 80; for (const b of boxes) if (hit(b, r, 0)) c += b.cost === 40 ? 4 : b.cost === 95 ? 12 : 20; for (const o of this.avoid) if (hit(o, r, 2)) c += 60; for (const q of frames) if (q.i !== d.i && hit(q, r, 0)) c += 30; return c; };
        for (const i of vis) {
            const mine = all.filter(d => d.i === i); if (!mine.length) continue; mine.sort((p, q) => p.p.y - q.p.y); if (mine.length === 2 && Math.abs(mine[0].p.x - mine[1].p.x) < 60) { const g = Math.max(0, 18.5 - mine[1].p.y + mine[0].p.y) / 2; mine[0].nudge = -g; mine[1].nudge = g; } // close together: fan the labels out
            const top = mine[0].p.y, way = [() => 0, () => 1, d => d.p.y === top ? 2 : 3].map((f, k) => ({ f, c: k * 6 + mine.reduce((c, d) => c + cost(d, tag(d, f(d))), 0) })).sort((p, q) => p.c - q.c)[0];
            for (const d of mine) { let r = tag(d, way.f(d)); if (cost(d, r) >= 50) for (const n of [0, 1, 2, 3]) { const o = tag(d, n); if (cost(d, o) < cost(d, r)) r = o; } tags.push(r); doors.set(d.e.id, r); boxes.push({ ...r, cost: 300 }, { ...d.dot, cost: 120 }); }
        }
        const small = this.W < 700 && S < 16, dense = S < 12;
        for (const a of list) a.near = list.reduce((n, b) => n + (Math.hypot(a.b.cx - b.b.cx, a.b.cy - b.b.cy) < 170 ? 1 : 0), 0);
        x.font = `600 12px ${this.FONT}`; for (const e of list) { const fit = max => { let t = e.s.name; if (x.measureText(t).width > max) { while (t.length > 3 && x.measureText(t + '\u2026').width > max) t = t.slice(0, -1); t = t.trimEnd() + '\u2026'; } return { t, w: x.measureText(t).width }; }; e.names = [{ t: '', w: 0 }, fit(124), fit(132)]; }
        const cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)); return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b); };
        const cuts = (t, r, g) => { if (!t) return false; const X0 = r.x - g, Y0 = r.y - g, X1 = r.x + r.w + g, Y1 = r.y + r.h + g; if (Math.max(t[0].x, t[1].x) < X0 || Math.min(t[0].x, t[1].x) > X1 || Math.max(t[0].y, t[1].y) < Y0 || Math.min(t[0].y, t[1].y) > Y1) return false; return t.some(p => p.x >= X0 && p.x <= X1 && p.y >= Y0 && p.y <= Y1) || cross(t[0], t[1], { x: X0, y: Y0 }, { x: X1, y: Y1 }) || cross(t[0], t[1], { x: X0, y: Y1 }, { x: X1, y: Y0 }); };
        // Every spot a sign could take, cheapest first. What it would hide is worked out once per station;
        // after that, trying the stations in another order costs next to nothing.
        const LIMIT = [Infinity, 175, 95], options = (e, level) => {
            const old = (e.opt = e.opt || [])[level]; if (old) return old; const all = e.opt[level] = [], nm = e.names[level], w = level ? Math.ceil(46 + Math.max(nm.w, level === 2 ? 58 : 0) + 16) : 46, h = level === 2 ? 34 : 22, limit = LIMIT[level];
            const reach = { x: e.b.cx - 118 - w / 2, y: e.b.cy - 102 - h / 2, w: 236 + w, h: 204 + h }, by = o => hit(o, reach, 0), at = (p, r, g) => p.x > r.x - g && p.x < r.x + w + g && p.y > r.y - g && p.y < r.y + h + g;
            const B = boxes.filter(by), T = tags.filter(by), Z = seats.filter(by), A = this.avoid.filter(by), L = lines.filter(p => at(p, reach, 236)), U = spots.filter(p => at(p, reach, 236)), O = frames.filter(f => f.i !== e.i && by(f)), N = list.filter(o => o !== e && hit(o.b, reach, 60));
            const q = e.s.src.queue[0] || { x: 0, y: 0 }, qs = this.toScreen(q.x, q.y, e.i), onScreen = e.b.cx > area.x && e.b.cy > area.y && e.b.cx < area.X && e.b.cy < area.Y;
            for (let dy = -96; dy <= 96; dy += 8) for (let dx = -112; dx <= 112; dx += 8) {
                const r = { x: e.b.cx + dx - w / 2, y: e.b.cy + dy - h / 2, w, h };
                if (onScreen && (r.x < area.x || r.y < area.y || r.x + w > area.X || r.y + h > area.Y || A.some(p => hit(p, r, 4)))) continue;
                // distance from the counter's edge, then penalties for hiding things
                const gx = Math.max(0, e.b.x - r.x - w, r.x - e.b.x - e.b.w), gy = Math.max(0, e.b.y - r.y - h, r.y - e.b.y - e.b.h); let c = Math.hypot(gx, gy) * 1.6 + Math.hypot(dx, dy) * 0.22; if (c > limit) continue;
                if (many && O.some(f => hit(f, r, 0))) { if (level) continue; c += 60; } // over the other floor it reads as a sign of that floor
                for (const b of B) if (hit(b, r, b.cost > 100 ? 3 : 1)) c += b === e.b ? 24 : b.cost || 46; if (c > limit) continue;
                const mx = r.x + w / 2, my = r.y + h / 2, ex = Math.max(e.b.x, Math.min(e.b.x + e.b.w, mx)), ey = Math.max(e.b.y, Math.min(e.b.y + e.b.h, my)), tail = ex < r.x || ex > r.x + w || ey < r.y || ey > r.y + h ? [{ x: mx, y: my }, { x: ex, y: ey }] : null;
                if (tail) for (const d of T) if (cuts(tail, d, 1)) c += 60;
                for (const p of L) if (at(p, r, 5)) c += 7;
                for (const p of U) if (at(p, r, body)) c += 22; // whoever is being served
                for (const p of Z) if (hit(p, r, 0)) c += 3;
                const own = Math.hypot(mx - ex, my - ey); // nearer to someone else's counter reads as their sign
                if (N.some(b => Math.hypot(mx - Math.max(b.b.x, Math.min(b.b.x + b.b.w, mx)), my - Math.max(b.b.y, Math.min(b.b.y + b.b.h, my))) < own - 4)) c += 35;
                if (Math.hypot(mx - qs.x, my - qs.y) < 24) c += 20;
                if (c <= limit) all.push({ x: r.x, y: r.y, w, h, level, name: nm.t, cost: c, tail });
            }
            return all.sort((a, b) => a.cost - b.cost);
        };
        const levels = small ? (S > 9 ? [1, 0] : [0]) : dense ? [1, 0] : [2, 1, 0], over = (a, b) => hit(a, b, 4), tangled = (a, b) => cuts(a.tail, b, 2) || cuts(b.tail, a, 2) || (a.tail && b.tail && cross(a.tail[0], a.tail[1], b.tail[0], b.tail[1]));
        const place = order => {
            const placed = [], poor = []; let score = 0;
            for (const e of order) {
                let best = null; for (const level of levels) { best = options(e, level).find(o => !placed.some(p => over(p.o, o) || tangled(p.o, o))); if (best) break; }
                if (!best) { let bs = Infinity; for (const o of options(e, 0)) { if (o.cost >= bs) break; if (placed.some(p => over(p.o, o))) continue; const c = o.cost + (placed.some(p => tangled(p.o, o)) ? 70 : 0); if (c < bs) { bs = c; best = o; } } score -= 200; } // last resort: just the time, even if a pointer line has to cross something
                if (!best) { poor.push(e); score -= 1000; continue; }
                if (best.level) score += e.s.kind === 'food' ? 150 : 100; else poor.push(e); score -= best.cost / 10; placed.push({ e, o: best });
            }
            return { placed, poor, score };
        };
        // The crowded ones choose first. While someone is left without a name, let them choose earlier.
        const food = e => e.s.kind === 'food' ? 0 : 1; let order = list.slice().sort((a, b) => b.near - a.near || food(a) - food(b) || a.b.cx - b.b.cx), win = null;
        for (let i = 0; i < (levels.length > 1 ? 48 : 1); i++) { const r = place(order); if (!win || r.score > win.score) win = r; if (!win.poor.length && i >= 16) break; const P = new Set(r.poor); order = i % 6 === 5 || !r.poor.length ? list.map(e => [Math.sin((e.b.cx + 3 * e.b.cy + 1) * (i + 1)), e]).sort((a, b) => a[0] - b[0]).map(q => q[1]) : [...r.poor, ...order.filter(e => !P.has(e))]; } // now and then a fresh shuffle, the same one every time
        const out = win.placed.map(({ e, o }) => ({ ...o, id: e.id, i: e.i, dx: o.x - e.b.cx, dy: o.y - e.b.cy, ax: e.s.src.x + e.s.src.w / 2, ay: e.s.src.y + e.s.src.h / 2, hw: e.b.w / 2, hh: e.b.h / 2 }));
        this._signs = { sim, s: S, key, list: out, doors, tiny: small && S < 7.5 };
    },
    _drawSigns(x, s) {
        const sim = s.sim, S = this._signs; x.textBaseline = 'middle';
        const by = new Map(sim.stations.map(q => [q.id, q])), sel = new Set((s.sel || []).filter(e => e.type === 'station').map(e => e.id)), read = q => s.lineOf ? s.lineOf(q) : { wait: sim.expectedWait(q), n: q.line.members.length };
        for (const g of S.list) { // short tails that point at the counters, under all the signs
            const a = this.toScreen(g.ax, g.ay, g.i), st = by.get(g.id); g.x = Math.round(a.x + g.dx); g.y = Math.round(a.y + g.dy); g.dot = false;
            if (S.tiny && st) { const { wait, n } = read(st); if (!n && this.status(wait, st.open) === 'calm') { g.dot = true; g.px = a.x; g.py = a.y; x.beginPath(); x.arc(a.x, a.y, 4.5, 0, 7); x.fillStyle = this.STATUS.calm; x.fill(); x.lineWidth = 1.8; x.strokeStyle = '#fffdf6'; x.stroke(); continue; } } // a small map has room only for the signs that say something
            const cx = g.x + g.w / 2, cy = g.y + g.h / 2, tx = Math.max(a.x - g.hw, Math.min(a.x + g.hw, cx)), ty = Math.max(a.y - g.hh, Math.min(a.y + g.hh, cy));
            if (tx < g.x || tx > g.x + g.w || ty < g.y || ty > g.y + g.h) { x.strokeStyle = this.C.wall; x.lineWidth = 2; x.beginPath(); x.moveTo(cx, cy); x.lineTo(tx, ty); x.stroke(); x.fillStyle = this.C.wall; x.beginPath(); x.arc(tx, ty, 3, 0, 7); x.fill(); }
        }
        for (const g of S.list) {
            const st = by.get(g.id); if (!st || g.dot) continue;
            if (g.x > this.W || g.y > this.H || g.x + g.w < 0 || g.y + g.h < 0) continue;
            const { wait: w, n } = read(st), stt = this.status(w, st.open), col = this.STATUS[stt];
            x.fillStyle = 'rgba(10,28,20,.28)'; x.beginPath(); this._rr(x, g.x, g.y + 2, g.w, g.h, 6); x.fill();
            x.fillStyle = '#fffdf6'; x.beginPath(); this._rr(x, g.x, g.y, g.w, g.h, 6); x.fill();
            x.lineWidth = sel.has(g.id) ? 3 : 1; x.strokeStyle = sel.has(g.id) ? this.C.gold : 'rgba(23,73,59,.55)'; x.stroke();
            x.fillStyle = col; x.beginPath(); this._rr(x, g.x + 2, g.y + 2, 42, g.h - 4, 4.5); x.fill();
            x.fillStyle = '#fff'; x.textAlign = 'center';
            if (stt === 'closed') { x.font = `600 10.5px ${this.FONT}`; x.fillText('Closed', g.x + 23, g.y + g.h / 2 + 0.5); } else if (g.level === 2) {
                x.font = `700 14px ${this.FONT}`; x.fillText(this.waitText(w).replace(' min', ''), g.x + 23, g.y + 12.5); x.font = `500 10px ${this.FONT}`; x.fillText('min', g.x + 23, g.y + 25);
            } else { x.font = `600 11px ${this.FONT}`; x.fillText(this.waitText(w), g.x + 23, g.y + g.h / 2 + 0.5); }
            if (g.level) {
                x.textAlign = 'left'; x.fillStyle = this.C.ink; x.font = `600 12px ${this.FONT}`; x.fillText(g.name, g.x + 52, g.y + 11.5);
                if (g.level === 2) { x.font = `500 11px ${this.FONT}`; x.fillStyle = '#4d5d55'; x.fillText(n ? n + ' in line' : 'No line', g.x + 52, g.y + 24.5); }
            }
        }
        for (const g of S.list) if (sel.has(g.id) && by.get(g.id) && (g.dot || !g.level)) { // no room for its name on the map, so it is said while the station is open
            const name = by.get(g.id).name, a = this.toScreen(g.ax, g.ay, g.i), A = this.area; x.font = `600 12.5px ${this.FONT}`; const w = x.measureText(name).width + 18, h = 24, X = Math.max(A.l, Math.min(this.W - A.r - w, (g.dot ? a.x : g.x + g.w / 2) - w / 2)), top = g.dot ? a.y - 9 : g.y - 3, Y = top - h < A.t ? (g.dot ? a.y + 9 : g.y + g.h + 3) : top - h;
            x.fillStyle = this.C.ink; x.beginPath(); this._rr(x, X, Y, w, h, 6); x.fill(); x.lineWidth = 2; x.strokeStyle = this.C.gold; x.stroke(); x.fillStyle = '#fffdf6'; x.textAlign = 'left'; x.fillText(name, X + 9, Y + h / 2 + 0.5);
        }
    },

    // ---------- what is under the pointer? (CSS px) ----------
    // Whatever was actually hit wins: a sign, a stairs badge, then a counter or restroom, then a
    // student. A near miss goes to the closest of them.
    pick(sx, sy, s) {
        const sim = s.sim; if (!sim) return null; const near = [], add = (d, max, r) => { if (d <= max) near.push({ d, r }); }, best = () => near.length ? near.reduce((a, b) => b.d < a.d ? b : a).r : null;
        const signs = this.opts.signs && this._signs ? this._signs.list : [], away = g => g.dot ? Math.max(0, Math.hypot(g.px - sx, g.py - sy) - 5.5) : Math.hypot(Math.max(0, g.x - sx, sx - g.x - g.w), Math.max(0, g.y - sy, sy - g.y - g.h));
        for (const g of signs) if (!g.dot && away(g) === 0) return { type: 'station', id: g.id };
        for (const g of signs) if (g.dot) add(Math.hypot(g.px - sx, g.py - sy), 6, { type: 'station', id: g.id }); if (near.length) return best();
        for (const b of this._badges || []) add(Math.hypot(b.x - sx, b.y - sy), b.r, { type: 'connector', id: b.id }); if (near.length) return best();
        const w = this.toWorld(sx, sy), f = Layout.data.floors[w.floor], k = this.cam.s / f.pxPerMeter; // css px per plan px
        const gap = o => { const r = -(o.rot || 0) * Math.PI / 180, dx = w.x - o.x - o.w / 2, dy = w.y - o.y - o.h / 2; return Math.hypot(Math.max(0, Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) - o.w / 2), Math.max(0, Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) - o.h / 2)) * k; };
        const rooms = f.restrooms || [], hit = [...f.stations.map(q => ['station', q]), ...rooms.map(q => ['restroom', q])]; for (const [type, q] of hit) if (gap(q) === 0) add(Math.hypot(w.x - q.x - q.w / 2, w.y - q.y - q.h / 2), Infinity, { type, id: q.id }); if (near.length) return best();
        const body = this.bodyPx() * 0.4, reach = Math.max(s.touch ? 20 : 11, body); let who = null, wd = reach;
        if (this.opts.people) for (const a of sim.agents) if (this.shows(a.floor) && a.mode !== 'inside') { const p = this.agentScreen(a, s), d = Math.hypot(p.x - sx, p.y - sy); if (d < wd) { wd = d; who = a; } }
        if (who) { const r = { type: 'student', id: who.id, agent: who }; if (wd <= Math.max(4, body)) return r; add(wd - Math.max(4, body), Infinity, r); }
        const slop = s.touch ? 12 : 6; for (const g of signs) add(away(g), g.dot && s.touch ? 14 : slop, { type: 'station', id: g.id }); for (const b of this._badges || []) add(Math.max(0, Math.hypot(b.x - sx, b.y - sy) - b.r), slop, { type: 'connector', id: b.id });
        for (const [type, q] of hit) add(gap(q), slop, { type, id: q.id }); for (const c of Layout.data.connectors) for (const e of c.ends) if (e.floor === f.id) add(gap(e), slop, { type: 'connector', id: c.id });
        return best();
    }
};
