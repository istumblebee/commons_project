// render.js - draws one floor at a time on the page's canvas.
// Everything that rarely changes (plan image, furniture) is kept on an offscreen
// canvas that is only redrawn after an edit or a zoom, so people stay smooth.
'use strict';

const Render = {
    canvas: null, ctx: null, dpr: 1, W: 0, H: 0,
    floor: 0,
    view: { x: 0, y: 0, scale: 0.35 },            // layout px at the top-left corner, CSS px per layout px
    insets: { l: 12, t: 12, r: 12, b: 12 },       // parts of the canvas covered by panels
    opts: { image: true, colorBy: 'diet', heat: null, signs: true, people: true },
    avoid: [],                                    // floating controls that signs should not hide under
    need: true,                                   // something changed, draw at the next frame

    C: {
        ground: '#2c594a', floor: '#f4f0e2', rug: '#d5ddd2', wall: '#22352d', block: '#50645a', blockTop: '#5f7469',
        table: '#eadfc0', tableLine: '#8d7d50', chair: '#8ea79c', chairLine: '#6d877b', tread: '#c9ccc2', treadLine: '#8d958c',
        ink: '#16241e', pine: '#17493b', gold: '#f5b82e', skin: '#e9c3a0'
    },
    DIET: { omnivore: '#1e5e93', vegetarian: '#eca912', vegan: '#2aa077', halal: '#e47cc7', glutenfree: '#b64526' },
    DOING: { walking: '#3f74c8', waiting: '#e8841a', eating: '#1f8f63' },
    MOOD: ['#2aa077', '#a9b23a', '#eca912', '#e2672a', '#b3201f'],
    STATUS: { calm: '#1c7a55', busy: '#b86a00', bad: '#bb2a22', closed: '#6b756f' },
    HEAT: [[253, 230, 170], [249, 178, 92], [236, 112, 46], [190, 42, 40], [104, 12, 48]],

    // ---------- set up ----------
    init(canvas) {
        this.canvas = canvas; this.ctx = canvas.getContext('2d', { alpha: false });
        this._img = new Map(); this._base = { c: document.createElement('canvas') }; this._stat = { c: document.createElement('canvas') };
        this._sprites = new Map(); this._version = 0; this._heat = {}; this._signs = null;
        this.reduced = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
        this.resize();
    },
    resize() {
        const c = this.canvas, dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1)), W = c.clientWidth || 1, H = c.clientHeight || 1;
        if (W === this.W && H === this.H && dpr === this.dpr) return false;
        this.dpr = dpr; this.W = W; this.H = H;
        c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
        this._stat.key = this._base.key = null; this._sprites.clear(); this._signs = null; this.need = true;
        return true;
    },
    f() { return Layout.data.floors[this.floor] || Layout.data.floors[0]; },
    invalidate() { this._version++; this._signs = null; this.need = true; },   // the layout changed
    setFloor(i) { this.floor = Math.max(0, Math.min(Layout.data.floors.length - 1, i)); this._signs = null; this.need = true; },

    // ---------- view ----------
    toScreen(x, y) { const v = this.view; return { x: (x - v.x) * v.scale, y: (y - v.y) * v.scale }; },
    toWorld(sx, sy) { const v = this.view; return { x: sx / v.scale + v.x, y: sy / v.scale + v.y }; },
    clampScale(s) { const f = this.f(); return Math.max(0.05, Math.min(s, 220 / f.pxPerMeter)); },
    zoomAt(sx, sy, k) {
        const w = this.toWorld(sx, sy), v = this.view; v.scale = this.clampScale(v.scale * k);
        v.x = w.x - sx / v.scale; v.y = w.y - sy / v.scale; this._keep(); this.need = true;
    },
    panBy(dx, dy) { const v = this.view; v.x -= dx / v.scale; v.y -= dy / v.scale; this._keep(); this.need = true; },
    _keep() { // never lose the plan completely
        const f = this.f(), v = this.view, m = 80 / v.scale, i = this.insets;
        v.x = Math.min(f.width - m - i.l / v.scale, Math.max(v.x, m - (this.W - i.r) / v.scale));
        v.y = Math.min(f.height - m - i.t / v.scale, Math.max(v.y, m - (this.H - i.b) / v.scale));
    },
    middle() { const i = this.insets; return { x: (i.l + this.W - i.r) / 2, y: (i.t + this.H - i.b) / 2 }; },
    centerOn(x, y, scale) { const v = this.view, m = this.middle(); if (scale) v.scale = this.clampScale(scale); v.x = x - m.x / v.scale; v.y = y - m.y / v.scale; this.need = true; },
    bounds() { // the part of the plan that is actually used
        const f = this.f(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const add = (x, y, m) => { x0 = Math.min(x0, x - m); y0 = Math.min(y0, y - m); x1 = Math.max(x1, x + m); y1 = Math.max(y1, y + m); };
        for (const w of f.walls) w.kind === 'line' ? w.pts.forEach(p => add(p.x, p.y, w.thick)) : (add(w.x, w.y, 0), add(w.x + w.w, w.y + w.h, 0));
        for (const o of [...f.stations, ...f.tables]) { add(o.x, o.y, 0); add(o.x + o.w, o.y + o.h, 0); }
        for (const e of [...f.entrances, ...f.exits]) add(e.x, e.y, 60);
        for (const c of Layout.data.connectors) for (const e of c.ends) if (e.floor === f.id) { add(e.x, e.y, 0); add(e.x + e.w, e.y + e.h, 0); }
        return x1 > x0 && y1 > y0 && (x1 - x0) > 100 ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: f.width, y1: f.height };
    },
    fit() {
        const b = this.bounds(), i = this.insets, w = Math.max(80, this.W - i.l - i.r), h = Math.max(80, this.H - i.t - i.b), v = this.view;
        v.scale = this.clampScale(Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)) * 0.97);
        this.centerOn((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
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
                e.lit = c; e.ok = true; this._base.key = this._stat.key = null; this.need = true;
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
        const key = [f.width, f.height].join('x') + JSON.stringify([f.walls, f.entrances, f.exits, Layout.data.connectors.map(c => c.ends.filter(e => e.floor === f.id))]);
        const cache = this._shapes || (this._shapes = new Map()), old = cache.get(f.id);
        if (old && old.key === key) return old.c;
        if (old && old.key.split('[')[0] === key.split('[')[0]) { // while a wall is being dragged keep the last shape, and work out the new one once it rests
            if (old.next !== key) { old.next = key; old.at = performance.now(); clearTimeout(this._floodT); this._floodT = setTimeout(() => { this._stat.key = null; this.need = true; }, 260); }
            if (performance.now() - old.at < 250) return old.c;
        }
        const k = 1300 / Math.max(f.width, f.height), w = Math.ceil(f.width * k), h = Math.ceil(f.height * k);
        const t = document.createElement('canvas'); t.width = w; t.height = h;
        const x = t.getContext('2d', { willReadFrequently: true });
        x.setTransform(k, 0, 0, k, 0, 0); x.fillStyle = x.strokeStyle = '#000'; x.lineCap = 'round'; x.lineJoin = 'round';
        for (const q of f.walls) this._wallPath(x, q);
        const im = x.getImageData(0, 0, w, h), d = im.data, seen = new Uint8Array(w * h), st = [];
        // gaps too narrow to walk through should not let the floor spill out, so flood
        // between fattened walls first and then grow back by the same amount
        x.strokeStyle = '#000'; const fat = 0.42 * f.pxPerMeter; for (const q of f.walls) this._wallPath(x, q, fat);
        const D = x.getImageData(0, 0, w, h).data;
        const seed = (px, py) => { const c = Math.round(px * k), r = Math.round(py * k); if (c > 0 && r > 0 && c < w - 1 && r < h - 1) { const i = r * w + c; if (!seen[i] && D[i * 4 + 3] < 100) { seen[i] = 1; st.push(i); } } };
        for (const e of [...f.entrances, ...f.exits]) seed(e.x, e.y);
        for (const c of Layout.data.connectors) for (const e of c.ends) if (e.floor === f.id) { seed(e.x + e.w / 2, e.y + e.h / 2); }
        for (const s of f.stations) if (s.queue[0]) seed(s.queue[0].x, s.queue[0].y);
        if (!st.length) seed(f.width / 2, f.height / 2);
        let leak = false;
        while (st.length) {
            const i = st.pop(), c = i % w, r = (i / w) | 0;
            if (c < 2 || r < 2 || c > w - 3 || r > h - 3) { leak = true; break; }
            for (const j of [i - 1, i + 1, i - w, i + w]) if (!seen[j] && D[j * 4 + 3] < 100) { seen[j] = 1; st.push(j); }
        }
        if (!leak) { let edge = []; for (let i = 0; i < seen.length; i++) if (seen[i]) edge.push(i); for (let n = Math.ceil(fat / 2 * k) + 1; n > 0; n--) { const next = []; for (const i of edge) for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < seen.length && !seen[j] && d[j * 4 + 3] < 100) { seen[j] = 1; next.push(j); } edge = next; } }
        for (let i = 0; i < seen.length; i++) { d[i * 4] = 244; d[i * 4 + 1] = 240; d[i * 4 + 2] = 226; d[i * 4 + 3] = leak || seen[i] ? 255 : 0; }
        const a = document.createElement('canvas'); a.width = w; a.height = h; a.getContext('2d').putImageData(im, 0, 0);
        const out = document.createElement('canvas'); out.width = w; out.height = h; const o = out.getContext('2d');
        for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) o.drawImage(a, dx, dy);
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
    _steps(x, r, horizontal, muted) { // stair treads inside a rectangle
        const n = Math.max(3, Math.round((horizontal ? r.w : r.h) / (this.f().pxPerMeter * 0.3))), C = this.C;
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
    _prep(L, v) { // size a layer for the current view and return its context in layout px
        const M = this.MARGIN, w = Math.round((this.W + 2 * M) * this.dpr), h = Math.round((this.H + 2 * M) * this.dpr);
        if (L.c.width !== w || L.c.height !== h) { L.c.width = w; L.c.height = h; }
        const x = L.c.getContext('2d', { alpha: false }), k = v.scale * this.dpr;
        L.x = v.x - M / v.scale; L.y = v.y - M / v.scale; L.scale = v.scale;
        x.setTransform(k, 0, 0, k, -L.x * k, -L.y * k);
        return x;
    },
    // Our own plan picture has the counters and tables painted on it. When one is moved or
    // deleted, paint floor over the old spot, or it looks as if there are two of them.
    _movedFrom(f) {
        if (typeof DefaultLayouts === 'undefined' || !/assets\/floorplan\.png$/.test(f.image.src || '')) return [];
        const o = this._plan || (this._plan = DefaultLayouts.commons().floors[0]); if (o.width !== f.width || o.height !== f.height) return [];
        const out = []; for (const kind of ['stations', 'tables']) { const now = new Map(f[kind].map(q => [q.id, q])); for (const q of o[kind]) { const n = now.get(q.id); if (!n || Math.hypot(n.x - q.x, n.y - q.y) > 6 || Math.abs(n.w - q.w) > 6 || Math.abs(n.h - q.h) > 6 || (n.rot || 0) !== (q.rot || 0)) out.push({ q, table: kind === 'tables' }); } }
        return out;
    },
    _coverMoved(x, list, ppm) { for (const { q, table } of list) { x.fillStyle = table ? '#a3b8b1' : '#d5d6ce'; this._box(x, q, table ? ppm * 0.5 : 3, table ? ppm * 0.2 : 0); } },
    _renderBase(v) {
        const f = this.f(), L = this._base, showImg = this.opts.image && f.image.visible && f.image.src, img = showImg ? this.image(f.image.src) : null;
        const shape = this.floorShape(f), moved = img ? this._movedFrom(f) : [];
        // not the layout version: dragging a table must not redo this, the costly part
        const key = [v.x, v.y, v.scale, this.floor, f.id, f.width, f.height, f.image.opacity, this.W, this.H, this.dpr, moved.map(m => m.q.id)].join();
        if (L.key === key && L.shape === shape && L.img === img) return;
        const x = this._prep(L, v); L.shape = shape; L.img = img; L.key = key;
        x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = this.C.ground; x.fillRect(0, 0, L.c.width, L.c.height); x.restore();
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        x.save(); x.shadowColor = 'rgba(8,28,20,.45)'; x.shadowBlur = 14 * this.dpr; x.shadowOffsetY = 4 * this.dpr; x.drawImage(shape, 0, 0, f.width, f.height); x.restore();
        if (img) { // the used floor at full strength, everything around it faded into the ground
            x.globalAlpha = f.image.opacity * 0.42; x.drawImage(img, 0, 0, f.width, f.height); this._coverMoved(x, moved, f.pxPerMeter); x.globalAlpha = 1;
            const T = this._tmp || (this._tmp = { c: document.createElement('canvas') }), c = T.c; if (c.width !== L.c.width || c.height !== L.c.height) { c.width = L.c.width; c.height = L.c.height; }
            const y = c.getContext('2d'); y.setTransform(1, 0, 0, 1, 0, 0); y.globalCompositeOperation = 'source-over'; y.clearRect(0, 0, c.width, c.height); y.setTransform(x.getTransform()); y.imageSmoothingQuality = 'high'; y.drawImage(img, 0, 0, f.width, f.height); this._coverMoved(y, moved, f.pxPerMeter); y.globalCompositeOperation = 'destination-in'; y.drawImage(shape, 0, 0, f.width, f.height);
            x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = f.image.opacity; x.drawImage(c, 0, 0); x.restore();
        }
    },
    _renderStatic(edit) {
        const v = { ...this.view }, f = this.f(), L = this._stat, C = this.C, ppm = f.pxPerMeter;
        // whole device pixels keep a cached layer crisp when it is slid around
        this._renderBase(v);
        const x = this._prep(L, v);
        x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this._base.c, 0, 0); x.restore();
        if (!this._base.img) x.drawImage(this._rugLayer(f), 0, 0, f.width, f.height);
        const hair = Math.max(1.6, 0.9 / v.scale), sh = Math.max(2, 1.6 / v.scale);

        // stairwells that are part of the walls
        for (const w of f.walls) if (w.stairwell && w.kind === 'rect') this._steps(x, w, w.w > w.h, true);

        // soft shadows, light from the top left
        x.fillStyle = x.strokeStyle = 'rgba(30,45,38,.20)'; x.lineCap = 'round'; x.lineJoin = 'round';
        x.save(); x.translate(sh * 1.4, sh * 1.8);
        for (const w of f.walls) if (!w.stairwell) this._wallPath(x, w);
        for (const s of f.stations) this._box(x, s, 0, 5);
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
        for (const w of f.walls) if (!w.stairwell && w.kind === 'rect' && Math.min(w.w, w.h) > ppm * 0.6 && !(w.rot % 90)) {
            const i = Math.max(3, 1.2 / v.scale); x.fillStyle = C.block; x.beginPath(); this._rr(x, w.x + i, w.y + i, w.w - 2 * i, w.h - 2 * i, 3); x.fill();
        }

        // counters
        for (const s of f.stations) {
            const c = this.mix(s.color, '#5d5a50', 0.22);
            x.save(); x.translate(s.x + s.w / 2, s.y + s.h / 2); if (s.rot) x.rotate(s.rot * Math.PI / 180);
            x.globalAlpha = s.closed ? 0.45 : 1;
            x.beginPath(); this._rr(x, -s.w / 2, -s.h / 2, s.w, s.h, 6); x.fillStyle = c; x.fill(); x.strokeStyle = C.wall; x.lineWidth = hair * 1.2; x.stroke();
            const m = Math.min(s.w, s.h) * 0.2; x.beginPath(); this._rr(x, -s.w / 2 + m, -s.h / 2 + m, s.w - 2 * m, s.h - 2 * m, 4); x.fillStyle = this.mix(c, '#ffffff', 0.45); x.fill();
            if (s.closed) { x.globalAlpha = 1; x.strokeStyle = C.wall; x.beginPath(); x.moveTo(-s.w / 2, -s.h / 2); x.lineTo(s.w / 2, s.h / 2); x.moveTo(s.w / 2, -s.h / 2); x.lineTo(-s.w / 2, s.h / 2); x.stroke(); }
            x.restore();
        }

        // stairs and elevators
        for (const c of Layout.data.connectors) c.ends.forEach((e, k) => { if (e.floor === f.id) this._connector(x, c, e, k, v.scale); });

        // doors
        for (const e of f.entrances) this._door(x, e, true, v.scale);
        for (const e of f.exits) this._door(x, e, false, v.scale);
        L.key = this._statKey(edit); L.fresh = true;
    },
    _connector(x, c, e, k, scale) {
        const horiz = e.side === 'e' || e.side === 'w', C = this.C, cx = e.x + e.w / 2, cy = e.y + e.h / 2;
        const N = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }[e.side] || [0, 1];
        if (c.kind === 'stairs') {
            this._steps(x, e, horiz, false);
            const up = k === 0, allowed = c.dir === 'both' || (c.dir === 'up') === up, len = (horiz ? e.w : e.h) * 0.36;
            // the arrow runs in from the open edge: that is the way you walk to leave this floor
            const ax = cx + N[0] * len, ay = cy + N[1] * len, bx = cx - N[0] * len, by = cy - N[1] * len, hd = Math.min(26, len * 0.5);
            x.strokeStyle = allowed ? C.pine : '#8b938c'; x.fillStyle = x.strokeStyle; x.lineWidth = 9; x.lineCap = 'round';
            x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx + N[0] * hd, by + N[1] * hd); x.stroke();
            x.beginPath(); x.moveTo(bx, by); x.lineTo(bx + N[0] * hd * 1.5 + N[1] * hd, by + N[1] * hd * 1.5 + N[0] * hd); x.lineTo(bx + N[0] * hd * 1.5 - N[1] * hd, by + N[1] * hd * 1.5 - N[0] * hd); x.closePath(); x.fill();
            const fs = Math.max(20, 10 / scale);
            if (Math.min(e.w, e.h) * scale > 24) { this._tag(x, up ? 'Up' : 'Down', cx + N[0] * len * 0.55, cy + N[1] * len * 0.55, fs, C.pine, '#fff'); }
        } else {
            x.fillStyle = '#c3cbc4'; x.fillRect(e.x, e.y, e.w, e.h); x.strokeStyle = C.wall; x.lineWidth = 6; x.strokeRect(e.x, e.y, e.w, e.h);
            x.strokeStyle = C.gold; x.lineWidth = 8; x.lineCap = 'butt'; x.beginPath(); // the doors
            if (horiz) { const X = N[0] > 0 ? e.x + e.w : e.x; x.moveTo(X, e.y + 8); x.lineTo(X, e.y + e.h - 8); } else { const Y = N[1] > 0 ? e.y + e.h : e.y; x.moveTo(e.x + 8, Y); x.lineTo(e.x + e.w - 8, Y); } x.stroke();
            const a = Math.min(e.w, e.h) * 0.22; x.fillStyle = C.pine;
            x.beginPath(); x.moveTo(cx - a * 1.1, cy + a * 0.6); x.lineTo(cx - a * 0.1, cy + a * 0.6); x.lineTo(cx - a * 0.6, cy - a * 0.9); x.fill();
            x.beginPath(); x.moveTo(cx + a * 0.1, cy - a * 0.6); x.lineTo(cx + a * 1.1, cy - a * 0.6); x.lineTo(cx + a * 0.6, cy + a * 0.9); x.fill();
        }
    },
    _tag(x, text, cx, cy, fs, bg, fg) {
        x.font = `600 ${fs}px ${this.FONT}`; const w = x.measureText(text).width + fs * 0.9, h = fs * 1.5;
        x.fillStyle = bg; x.beginPath(); this._rr(x, cx - w / 2, cy - h / 2, w, h, h / 2); x.fill();
        x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, cx, cy + fs * 0.05);
    },
    FONT: '"Avenir Next", "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif',
    _door(x, e, isIn, scale) {
        const r = Math.max(13, 5 / scale); x.lineWidth = r * 0.35;
        x.beginPath(); x.arc(e.x, e.y, r, 0, 7); x.fillStyle = isIn ? '#1c7a55' : '#7c3b2e'; x.fill(); x.strokeStyle = '#fff'; x.stroke();
        const fs = Math.max(20, 10.5 / scale), t = isIn ? 'In' : 'Out';
        x.font = `600 ${fs}px ${this.FONT}`; const w = x.measureText(t).width;
        this._tag(x, t, e.x + r * 1.5 + w / 2 + fs * 0.55, e.y, fs, isIn ? '#1c7a55' : '#7c3b2e', '#fff');
    },
    _statKey(edit) { const f = this.f(); return [this.floor, this._version, this.opts.image, f.image.visible, f.image.opacity, this.W, this.H, this.dpr, !!edit].join(); },

    // ---------- the frame ----------
    // s: {mode, sim, alpha, prev, sel, now}   returns true if another frame is wanted soon
    draw(s) {
        const v = this.view, x = this.ctx, L = this._stat, M = this.MARGIN, now = s.now || performance.now(), edit = s.mode === 'edit';
        const kd = v.scale * this.dpr; v.x = Math.round(v.x * kd) / kd; v.y = Math.round(v.y * kd) / kd;
        let again = false;
        const same = L.key === this._statKey(edit);
        if (v.scale !== this._lastScale) { this._lastScale = v.scale; this._zoomAt = now; }
        const settled = now - (this._zoomAt || 0) > 110, ratio = v.scale / (L.scale || 1);
        const covered = same && v.x >= L.x - 0.01 && v.y >= L.y - 0.01 && v.x + this.W / v.scale <= L.x + (this.W + 2 * M) / L.scale + 0.01 && v.y + this.H / v.scale <= L.y + (this.H + 2 * M) / L.scale + 0.01;
        if (!same || (v.scale !== L.scale && settled) || (!covered && (v.scale === L.scale || ratio < 0.55 || ratio > 1.8))) { this._renderStatic(edit); again = true; } else if (v.scale !== L.scale) again = true;

        const k = v.scale / L.scale;
        x.setTransform(1, 0, 0, 1, 0, 0);
        if (!covered || k !== 1) { x.fillStyle = this.C.ground; x.fillRect(0, 0, this.canvas.width, this.canvas.height); }
        const ox = (L.x - v.x) * kd, oy = (L.y - v.y) * kd;
        x.imageSmoothingEnabled = k !== 1; x.drawImage(L.c, k === 1 ? Math.round(ox) : ox, k === 1 ? Math.round(oy) : oy, L.c.width * k, L.c.height * k); x.imageSmoothingEnabled = true;

        const world = () => x.setTransform(kd, 0, 0, kd, -v.x * kd, -v.y * kd), screen = () => x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const sim = s.sim;
        if (edit) {
            world(); x.save();
            if (typeof Editor !== 'undefined' && Editor.draw) Editor.draw(x, v.scale, this.floor);
            x.restore(); screen();
            return true;
        }
        if (sim && this.opts.heat) { world(); this._drawHeat(x, sim, now); }
        if (sim) {
            world(); this._drawFocus(x, s, now);
            if (this.opts.people) { screen(); again = this._drawPeople(x, s, now) || again; }
            screen(); if (this.opts.signs) this._drawSigns(x, s, settled);
        }
        return again;
    },

    // ---------- heat map ----------
    _drawHeat(x, sim, now) {
        const kind = this.opts.heat, h = sim.heats[this.floor], H = this._heat, f = this.f();
        if (!h) return;
        if (H.sim !== sim || H.kind !== kind || H.floor !== this.floor || (H.time !== sim.time && now - H.at > 450)) {
            const src = h[kind], c = h.cols, r = h.rows, tmp = new Float32Array(c * r), out = new Float32Array(c * r);
            const blur = (a, b, dx) => { for (let j = 0; j < r; j++) for (let i = 0; i < c; i++) { let s = 0, w = 0; for (let q = -2; q <= 2; q++) { const ii = dx ? i + q : i, jj = dx ? j : j + q; if (ii < 0 || jj < 0 || ii >= c || jj >= r) continue; const g = [6, 4, 1][Math.abs(q)]; s += a[jj * c + ii] * g; w += g; } b[j * c + i] = s / w; } };
            blur(src, tmp, true); blur(tmp, out, false);
            const vals = []; for (const q of out) if (q > 1e-3) vals.push(q); vals.sort((a, b) => a - b);
            const max = vals.length ? Math.max(vals[Math.floor(vals.length * 0.985)], vals[vals.length - 1] * 0.35) : 0;
            const U = 4, w2 = c * U, h2 = r * U, cv = H.c || (H.c = document.createElement('canvas')); if (cv.width !== w2 || cv.height !== h2) { cv.width = w2; cv.height = h2; }
            const g = cv.getContext('2d'), im = g.createImageData(w2, h2), d = im.data, R = this.HEAT;
            if (max > 0) for (let j = 0; j < h2; j++) for (let i = 0; i < w2; i++) {
                const gx = Math.min(c - 1.001, Math.max(0, (i + 0.5) / U - 0.5)), gy = Math.min(r - 1.001, Math.max(0, (j + 0.5) / U - 0.5)), a = gx | 0, b = gy | 0, fx = gx - a, fy = gy - b, o = b * c + a;
                const q = (out[o] * (1 - fx) + out[o + 1] * fx) * (1 - fy) + (out[o + c] * (1 - fx) + out[o + c + 1] * fx) * fy;
                const t = Math.min(1, Math.sqrt(q / max)); if (t < 0.12) continue;
                const p = t * (R.length - 1), n = Math.min(R.length - 2, p | 0), u = p - n, z = (j * w2 + i) * 4;
                for (let m = 0; m < 3; m++) d[z + m] = R[n][m] + (R[n + 1][m] - R[n][m]) * u;
                d[z + 3] = 255 * Math.min(0.86, (t - 0.12) * 2.6);
            }
            g.putImageData(im, 0, 0);
            Object.assign(H, { sim, kind, floor: this.floor, time: sim.time, at: now, max });
        }
        const m = h.cell * f.pxPerMeter; x.imageSmoothingQuality = 'high'; x.drawImage(H.c, 0, 0, h.cols * m, h.rows * m);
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
    bodyPx() { const m = this.f().pxPerMeter * this.view.scale; return Math.max(m, Math.min(18.5, m * 1.7)); }, // px per "metre" of a drawn person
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
    // where an agent is drawn, in CSS px, blending between two simulation steps
    agentScreen(a, s) {
        const ppm = this.f().pxPerMeter, v = this.view; let ax = a.x, ay = a.y;
        const p = s.prev; if (p && s.alpha < 1 && a.id < p.n && p.f[a.id] === a.floor) { const dx = ax - p.x[a.id], dy = ay - p.y[a.id]; if (dx * dx + dy * dy < 4) { ax -= dx * (1 - s.alpha); ay -= dy * (1 - s.alpha); } }
        return { x: (ax * ppm - v.x) * v.scale, y: (ay * ppm - v.y) * v.scale };
    },
    _drawPeople(x, s, now) {
        const sim = s.sim, D = this.dpr, W = this.W, H = this.H, bubbles = [];
        x.globalAlpha = this.opts.heat ? 0.4 : 1;
        for (const a of sim.agents) {
            if (a.floor !== this.floor) continue;
            const p = this.agentScreen(a, s); if (p.x < -30 || p.y < -30 || p.x > W + 30 || p.y > H + 30) continue;
            const sit = a.state === 'eating' || a.state === 'lingering', c = this._sprite(this.colorOf(a, sim), this.HAIR[a.id % this.HAIR.length], sit ? 'sit' : this.hasTray(a) ? 'tray' : 'std');
            const l = Math.hypot(a.hx, a.hy) || 1, co = a.hx / l * 1, si = a.hy / l;
            x.setTransform(co, si, -si, co, p.x * D, p.y * D); x.drawImage(c, -c.width / 2, -c.height / 2);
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
        return false;
    },
    // selection: ring + path for a student, lit-up line for a station
    _drawFocus(x, s, now) {
        const f = this.f(), ppm = f.pxPerMeter, sc = this.view.scale, sel = s.sel;
        for (const e of sel || []) {
            if (e.type === 'student') {
                const a = e.agent; if (!a || a.state === 'gone' || a.floor !== this.floor) continue;
                const p = this.agentScreen(a, s), w = this.toWorld(p.x, p.y);
                if (a.path && a.path.length && a.mode === 'walk') {
                    x.beginPath(); x.moveTo(w.x, w.y); for (const q of a.path) x.lineTo(q.x * ppm, q.y * ppm);
                    x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#fff'; x.lineWidth = 6 / sc; x.stroke();
                    x.strokeStyle = this.C.pine; x.lineWidth = 2.5 / sc; x.setLineDash([7 / sc, 5 / sc]); x.stroke(); x.setLineDash([]);
                    const q = a.path[a.path.length - 1]; x.beginPath(); x.arc(q.x * ppm, q.y * ppm, 5 / sc, 0, 7); x.fillStyle = this.C.gold; x.fill(); x.lineWidth = 2 / sc; x.stroke();
                }
                const pulse = this.reduced ? 0 : Math.sin(now / 260) * 1.5, r = (this.bodyPx() * 0.42 + 4 + pulse) / sc;
                x.beginPath(); x.arc(w.x, w.y, r, 0, 7); x.fillStyle = 'rgba(245,184,46,.35)'; x.fill(); x.strokeStyle = this.C.pine; x.lineWidth = 4.5 / sc; x.stroke(); x.strokeStyle = this.C.gold; x.lineWidth = 2.5 / sc; x.stroke();
            } else if (e.type === 'station') {
                const st = s.sim.stations.find(q => q.id === e.id); if (!st || st.floor !== this.floor) continue;
                const n = Math.min(st.line.xs.length, Math.round(Math.max(st.line.drawn, (st.line.members.length + 1) * 0.62) / 0.1));
                x.beginPath(); for (let i = 0; i < n; i += 2) { const X = st.line.xs[i] * ppm, Y = st.line.ys[i] * ppm; i ? x.lineTo(X, Y) : x.moveTo(X, Y); }
                x.strokeStyle = 'rgba(245,184,46,.5)'; x.lineWidth = 0.6 * ppm; x.lineCap = 'round'; x.lineJoin = 'round'; x.stroke();
                this._outline(x, st.src, sc);
            } else if (e.type === 'connector') {
                const c = Layout.data.connectors.find(q => q.id === e.id); if (c) for (const q of c.ends) if (q.floor === f.id) this._outline(x, q, sc);
            }
        }
        if (s.flash && now < s.flash.until && s.flash.floor === this.floor) {
            const t = this.reduced ? 0.4 : ((s.flash.until - now) / 500) % 1; x.beginPath(); x.arc(s.flash.x, s.flash.y, (24 + 40 * (1 - t)) / sc, 0, 7); x.strokeStyle = this.C.gold; x.globalAlpha = 0.35 + 0.65 * t; x.lineWidth = 5 / sc; x.stroke(); x.globalAlpha = 1;
        }
    },
    _outline(x, o, sc) { x.save(); x.translate(o.x + o.w / 2, o.y + o.h / 2); if (o.rot) x.rotate(o.rot * Math.PI / 180); const g = 4 / sc; x.beginPath(); this._rr(x, -o.w / 2 - g, -o.h / 2 - g, o.w + 2 * g, o.h + 2 * g, 9); x.strokeStyle = this.C.gold; x.lineWidth = 4 / sc; x.stroke(); x.restore(); },

    // ---------- signs ----------
    waitText(sec) { const m = sec / 60; return m < 0.5 ? '0 min' : m < 1 ? '<1 min' : Math.round(m) + ' min'; },
    status(sec, open) { const m = Math.round(sec / 60); return open === false ? 'closed' : m < 3 ? 'calm' : m < 6 ? 'busy' : 'bad'; }, // from the rounded minutes, so two signs with the same number look the same
    _placeSigns(x, sim) {
        const v = this.view, f = this.f(), I = this.insets, list = [], placed = [], boxes = [], lines = [], spots = [], body = this.bodyPx() * 0.35;
        const rect = o => { const r = (o.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r)), hw = (o.w * c + o.h * s) / 2 * v.scale, hh = (o.w * s + o.h * c) / 2 * v.scale, p = this.toScreen(o.x + o.w / 2, o.y + o.h / 2); return { x: p.x - hw, y: p.y - hh, w: 2 * hw, h: 2 * hh, cx: p.x, cy: p.y }; };
        const hit = (a, b, g) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
        for (const s of sim.stations) if (s.floor === this.floor) { const b = rect(s.src); boxes.push(b); list.push({ s, b, id: s.id }); for (let i = 0; i < Math.min(s.line.xs.length, 110); i += 4) { const p = this.toScreen(s.line.xs[i] * f.pxPerMeter, s.line.ys[i] * f.pxPerMeter); lines.push(p); } for (const o of s.spots) spots.push(this.toScreen(o.x * f.pxPerMeter, o.y * f.pxPerMeter)); }
        for (const d of [...f.entrances, ...f.exits]) { const p = this.toScreen(d.x, d.y); boxes.push({ x: p.x - 8, y: p.y - 9, w: 42, h: 18, door: true }); }
        const small = this.W < 700 && v.scale * f.pxPerMeter < 16, seats = f.tables.map(rect), area = { x: I.l, y: I.t, X: this.W - (I.r < 40 ? 6 : I.r), Y: this.H - I.b };
        // the crowded ones choose first
        for (const a of list) a.near = list.reduce((n, b) => n + (Math.hypot(a.b.cx - b.b.cx, a.b.cy - b.b.cy) < 170 ? 1 : 0), 0);
        list.sort((a, b) => b.near - a.near || (a.s.kind === 'food' ? -1 : 1) || a.b.cx - b.b.cx);
        const out = [];
        for (const e of list) {
            const onScreen = e.b.cx > area.x && e.b.cy > area.y && e.b.cx < area.X && e.b.cy < area.Y;
            const q = e.s.src.queue[0] || { x: 0, y: 0 }, qs = this.toScreen(q.x, q.y); let best = null;
            for (const level of !small ? [2, 1, 0] : e.s.kind === 'food' ? [1, 0] : [0]) {
                x.font = `600 12px ${this.FONT}`;
                let name = e.s.name; const max = level === 2 ? 132 : 104; if (x.measureText(name).width > max) { while (name.length > 3 && x.measureText(name + '…').width > max) name = name.slice(0, -1); name = name.trimEnd() + '…'; }
                const nw = level ? x.measureText(name).width : 0, w = level ? Math.ceil(46 + Math.max(nw, level === 2 ? 58 : 0) + 16) : 46, h = level === 2 ? 34 : 22; let bs = Infinity;
                for (let dy = -96; dy <= 96; dy += 8) for (let dx = -112; dx <= 112; dx += 8) {
                    const r = { x: e.b.cx + dx - w / 2, y: e.b.cy + dy - h / 2, w, h };
                    if (onScreen && (r.x < area.x || r.y < area.y || r.x + w > area.X || r.y + h > area.Y)) continue;
                    if (placed.some(p => hit(p, r, 4)) || (onScreen && this.avoid.some(p => hit(p, r, 4)))) continue;
                    // distance from the counter's edge, then penalties for hiding things
                    const gx = Math.max(0, e.b.x - r.x - w, r.x - e.b.x - e.b.w), gy = Math.max(0, e.b.y - r.y - h, r.y - e.b.y - e.b.h);
                    let c = Math.hypot(gx, gy) * 1.6 + Math.hypot(dx, dy) * 0.22;
                    for (const b of boxes) if (hit(b, r, 1)) c += b === e.b ? 24 : b.door ? 70 : 46;
                    for (const p of lines) if (p.x > r.x - 5 && p.x < r.x + w + 5 && p.y > r.y - 5 && p.y < r.y + h + 5) c += 7;
                    for (const p of spots) if (p.x > r.x - body && p.x < r.x + w + body && p.y > r.y - body && p.y < r.y + h + body) c += 22; // whoever is being served
                    for (const p of seats) if (hit(p, r, 0)) c += 3;
                    const mx = r.x + w / 2, my = r.y + h / 2, ex = Math.max(e.b.x, Math.min(e.b.x + e.b.w, mx)), ey = Math.max(e.b.y, Math.min(e.b.y + e.b.h, my)); // the tail should not run behind another sign
                    for (const p of placed) for (const u of [0.25, 0.5, 0.75, 1]) if (hit(p, { x: mx + (ex - mx) * u, y: my + (ey - my) * u, w: 0, h: 0 }, 2)) { c += 40; break; }
                    const own = Math.hypot(mx - ex, my - ey); // nearer to someone else's counter reads as their sign
                    for (const b of boxes) if (b !== e.b && !b.door && Math.hypot(mx - Math.max(b.x, Math.min(b.x + b.w, mx)), my - Math.max(b.y, Math.min(b.y + b.h, my))) < own - 4) { c += 35; break; }
                    if (Math.hypot(r.x + w / 2 - qs.x, r.y + h / 2 - qs.y) < 24) c += 20;
                    if (c < bs) { bs = c; best = { x: r.x, y: r.y, w, h, level, name, cost: c }; }
                }
                if (best && (best.cost < 95 || level === 0)) break;
            }
            if (!best) continue;
            placed.push(best); out.push({ ...best, id: e.id, dx: best.x - e.b.cx, dy: best.y - e.b.cy, ax: e.s.src.x + e.s.src.w / 2, ay: e.s.src.y + e.s.src.h / 2, hw: e.b.w / 2, hh: e.b.h / 2 });
        }
        this._signs = { sim, scale: v.scale, floor: this.floor, W: this.W, H: this.H, ins: JSON.stringify(I), list: out };
    },
    _drawSigns(x, s, settled) {
        const v = this.view, sim = s.sim; let S = this._signs;
        if (!S || S.sim !== sim || S.floor !== this.floor || (settled && (S.scale !== v.scale || S.W !== this.W || S.H !== this.H || S.ins !== JSON.stringify(this.insets)))) { this._placeSigns(x, sim); S = this._signs; }
        x.textBaseline = 'middle';
        const by = new Map(sim.stations.map(q => [q.id, q])), sel = new Set((s.sel || []).filter(e => e.type === 'station').map(e => e.id));
        for (const g of S.list) { // short tails that point at the counters, under all the signs
            const a = this.toScreen(g.ax, g.ay); g.x = Math.round(a.x + g.dx); g.y = Math.round(a.y + g.dy);
            const cx = g.x + g.w / 2, cy = g.y + g.h / 2, tx = Math.max(a.x - g.hw, Math.min(a.x + g.hw, cx)), ty = Math.max(a.y - g.hh, Math.min(a.y + g.hh, cy));
            if (tx < g.x || tx > g.x + g.w || ty < g.y || ty > g.y + g.h) { x.strokeStyle = this.C.wall; x.lineWidth = 2; x.beginPath(); x.moveTo(cx, cy); x.lineTo(tx, ty); x.stroke(); x.fillStyle = this.C.wall; x.beginPath(); x.arc(tx, ty, 3, 0, 7); x.fill(); }
        }
        for (const g of S.list) {
            const st = by.get(g.id); if (!st) continue;
            if (g.x > this.W || g.y > this.H || g.x + g.w < 0 || g.y + g.h < 0) continue;
            const { wait: w, n } = s.lineOf ? s.lineOf(st) : { wait: sim.expectedWait(st), n: st.line.members.length }, stt = this.status(w, st.open), col = this.STATUS[stt];
            x.fillStyle = 'rgba(10,28,20,.28)'; x.beginPath(); this._rr(x, g.x, g.y + 2, g.w, g.h, 6); x.fill();
            x.fillStyle = '#fffdf6'; x.beginPath(); this._rr(x, g.x, g.y, g.w, g.h, 6); x.fill();
            x.lineWidth = sel.has(g.id) ? 3 : 1; x.strokeStyle = sel.has(g.id) ? this.C.gold : 'rgba(23,73,59,.55)'; x.stroke();
            x.fillStyle = col; x.beginPath(); this._rr(x, g.x + 2, g.y + 2, 42, g.h - 4, 4.5); x.fill();
            x.fillStyle = '#fff'; x.textAlign = 'center';
            if (stt === 'closed') { x.font = `600 10.5px ${this.FONT}`; x.fillText('Closed', g.x + 23, g.y + g.h / 2 + 0.5); } else if (g.level === 2) {
                x.font = `700 14px ${this.FONT}`; x.fillText(this.waitText(w).replace(' min', ''), g.x + 23, g.y + 12.5); x.font = `500 10px ${this.FONT}`; x.fillText('min', g.x + 23, g.y + 25);
            } else { x.font = `600 11px ${this.FONT}`; x.fillText(this.waitText(w), g.x + 23, g.y + g.h / 2 + 0.5); }
            if (g.level) {
                x.textAlign = 'left'; x.fillStyle = this.C.ink; x.font = `600 12px ${this.FONT}`; x.fillText(g.name, g.x + 52, g.y + (g.level === 2 ? 11.5 : 11.5));
                if (g.level === 2) { x.font = `500 11px ${this.FONT}`; x.fillStyle = '#4d5d55'; x.fillText(n ? n + ' in line' : 'No line', g.x + 52, g.y + 24.5); }
            }
        }
    },

    // ---------- what is under the pointer? (CSS px) ----------
    pick(sx, sy, s) {
        const sim = s.sim; if (!sim) return null;
        if (this.opts.signs && this._signs) for (const g of this._signs.list) if (sx >= g.x - 3 && sy >= g.y - 3 && sx <= g.x + g.w + 3 && sy <= g.y + g.h + 3) return { type: 'station', id: g.id };
        const reach = Math.max(s.touch ? 20 : 11, this.bodyPx() * 0.4); let best = null, bd = reach;
        if (this.opts.people) for (const a of sim.agents) if (a.floor === this.floor) { const p = this.agentScreen(a, s), d = Math.hypot(p.x - sx, p.y - sy); if (d < bd) { bd = d; best = a; } }
        if (best) return { type: 'student', id: best.id, agent: best };
        const w = this.toWorld(sx, sy), f = this.f(), pad = 6 / this.view.scale;
        const inside = o => { const r = -(o.rot || 0) * Math.PI / 180, dx = w.x - o.x - o.w / 2, dy = w.y - o.y - o.h / 2; return Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= o.w / 2 + pad && Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= o.h / 2 + pad; };
        for (const q of f.stations) if (inside(q)) return { type: 'station', id: q.id };
        for (const c of Layout.data.connectors) for (const e of c.ends) if (e.floor === f.id && inside(e)) return { type: 'connector', id: c.id };
        return null;
    }
};
