// engine.js - the simulation itself. No DOM, no globals except DiningEngine.
//
// Everything lives in one factory function so its source text can be handed to
// a Web Worker (see lab.js) even when the page is opened from file://.
//
// Units inside the engine are METRES and SECONDS. Layouts are in image pixels;
// each floor's pxPerMeter converts between the two.
'use strict';

function DiningEngineFactory() {
    'use strict';

    // =====================================================================
    // Constants
    // =====================================================================
    const DIETS = ['omnivore', 'vegetarian', 'vegan', 'halal', 'glutenfree'];
    const DIET_LABEL = { omnivore: 'Omnivore', vegetarian: 'Vegetarian', vegan: 'Vegan', halal: 'Halal', glutenfree: 'Gluten-free' };

    const CELL = 0.2;          // nav grid cell (m)
    const BODY = 0.19;         // a body centre never gets closer than this to an obstacle
    const WALK_CLEAR = 0.24;   // grid cells need this much clearance to be used by paths
    const CLEAR_CAP = 0.9;     // clearances are only measured up to this distance
    const RADIUS = 0.21;       // body radius used for avoidance
    const HEAT_CELL = 0.5;
    const SEAT_OFFSET = 0.38;  // chair centre to table edge
    const SEAT_PITCH = 0.55;   // minimum chair spacing
    const LINE_GAP = 0.62;     // average spacing between people in line
    const MAX_LINE_M = 34;     // longest line we will lay out
    const SLIDE_MAX = 7;       // furthest anyone slides along a row of chairs (m)
    const BODY_GAP = 0.5;      // two people in a line are never closer than this, however the line bends
    const STAIRS_FOOD = 45, STAIRS_AGAIN = 150; // seconds people would rather wait than change floors for food; and after a full line
    const SOON_FULL = 1500;    // seconds counted against a line that will be full before we get there
    const STAIRS_DISH = 150;   // the same with a tray of dirty dishes
    const WITH_FRIENDS = 2000; // and to stay on the floor their friends eat on
    const ALONG_GAP = 0.6;     // spacing of people walking along a counter
    const ALONG_ACC = 1.2;     // how briskly they start and stop (m/s2)

    const DEFAULT_SETTINGS = {
        openTime: '11:00',
        durationMin: 180,
        binMin: 15,
        arrivalRates: [2, 3, 5, 8, 10, 9, 7, 5, 4, 3, 2, 1], // students/min per bin
        dietMix: { omnivore: 62, vegetarian: 14, vegan: 8, halal: 9, glutenfree: 7 },
        pDecisive: 0.55,   // walk straight to a favourite vs. look around first
        pGroup: 0.45,      // share of arriving parties that are 2+ friends
        pDrink: 0.35,      // picks up a drink before sitting down
        pDessert: 0.25,
        pSeconds: 0.08,
        pRestroom: 0.15,   // goes to the restroom once during the visit
        pStepFree: 0.03,   // must use the elevator
        eatMinMin: 10, eatMaxMin: 20,
        walkSpeed: 1.3,    // m/s
        patienceMin: 10,   // minutes in line before looking for something else
    };

    const STATE_LABEL = {
        deciding: 'Deciding', browsing: 'Looking around', looking: 'Checking a menu',
        toLine: 'Walking to the line', inLine: 'Waiting in line', toCounter: 'Stepping up',
        serving: 'Being served', toSeat: 'Carrying food to a table', waitSeat: 'Looking for a seat',
        eating: 'Eating', lingering: 'Waiting for friends', gettingUp: 'Getting up', leaving: 'Leaving', gone: 'Gone',
        toRestroom: 'Going to the restroom', restroomLine: 'Waiting for the restroom', toDoor: 'Going to the restroom', restroom: 'In the restroom'
    };

    // =====================================================================
    // Small helpers
    // =====================================================================
    const feet = m => { const n = Math.max(1, Math.round(m * 3.281)); return `${n} ${n === 1 ? 'foot' : 'feet'} (${+m.toFixed(1)} m)`; }; // for messages
    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const hyp = (x, y) => Math.sqrt(x * x + y * y);

    function makeRng(seed) { // mulberry32
        let s = seed >>> 0;
        const next = () => {
            s = (s + 0x6D2B79F5) >>> 0;
            let t = s;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        next.range = (a, b) => a + next() * (b - a);
        next.gauss = (m, sd) => {
            const u = 1 - next(), v = next();
            return m + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
        };
        next.pick = arr => arr[Math.floor(next() * arr.length)];
        next.weighted = (arr, w) => {
            let tot = 0;
            for (const x of arr) tot += Math.max(0, w(x));
            if (!(tot > 0)) return null;
            let r = next() * tot;
            for (const x of arr) { r -= Math.max(0, w(x)); if (r < 0) return x; }
            return arr[arr.length - 1];
        };
        return next;
    }
    const mixSeed = (a, b) => (Math.imul(a ^ 0x9E3779B9, 0x85EBCA6B) ^ Math.imul(b + 0x7F4A7C15, 0xC2B2AE35)) >>> 0;

    function canEat(diet, item) {
        switch (diet) {
            case 'vegan': return item.veg === 'vegan';
            case 'vegetarian': return item.veg !== 'meat';
            case 'halal': return item.veg !== 'meat' || !!item.halal;
            case 'glutenfree': return !!item.gf;
            default: return true;
        }
    }

    function percentile(arr, p) {
        if (!arr.length) return 0;
        const s = Float64Array.from(arr).sort();
        const i = (s.length - 1) * p, lo = Math.floor(i);
        return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
    }

    // ---- geometry ----
    // Rotated rectangle as centre + half sizes + axes.
    function boxOf(o, ppm) {
        const k = 1 / ppm, r = (o.rot || 0) * Math.PI / 180;
        return {
            cx: (o.x + o.w / 2) * k, cy: (o.y + o.h / 2) * k,
            hw: Math.abs(o.w) / 2 * k, hh: Math.abs(o.h) / 2 * k,
            ux: Math.cos(r), uy: Math.sin(r)       // local x axis; local y axis = (-uy, ux)
        };
    }
    const boxPoint = (b, lx, ly) => ({ x: b.cx + lx * b.ux - ly * b.uy, y: b.cy + lx * b.uy + ly * b.ux });
    function sdBox(b, x, y) { // signed distance
        const dx = x - b.cx, dy = y - b.cy;
        const qx = Math.abs(dx * b.ux + dy * b.uy) - b.hw, qy = Math.abs(-dx * b.uy + dy * b.ux) - b.hh;
        return hyp(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
    }
    function sdEllipse(b, x, y) { // good enough for near-circles
        const dx = x - b.cx, dy = y - b.cy;
        const lx = dx * b.ux + dy * b.uy, ly = -dx * b.uy + dy * b.ux;
        const m = Math.min(b.hw, b.hh);
        return (hyp(lx / b.hw, ly / b.hh) - 1) * m;
    }
    function sdSeg(ax, ay, bx, by, x, y) {
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 ? clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1) : 0;
        return hyp(x - ax - dx * t, y - ay - dy * t);
    }
    const SIDES = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };

    // Chair positions for a table, in the same units as the table given a scale.
    // Returned as {x, y, fx, fy} in metres; (fx, fy) points at the table.
    function chairSpots(table, ppm) {
        const b = boxOf(table, ppm), out = [];
        const want = table.seats > 0 ? Math.floor(table.seats) : 0;
        const add = (lx, ly, nx, ny) => {
            const p = boxPoint(b, lx, ly);
            out.push({ x: p.x, y: p.y, fx: -(nx * b.ux - ny * b.uy), fy: -(nx * b.uy + ny * b.ux) });
        };
        if (table.shape === 'round') {
            const R = (b.hw + b.hh) / 2 + SEAT_OFFSET, TAU = 2 * Math.PI;
            const put = a => add(Math.cos(a) * R, Math.sin(a) * R, Math.cos(a), Math.sin(a));
            const fit = Math.max(1, Math.floor(TAU * R / 0.62));
            const DIR = { n: -Math.PI / 2, e: 0, s: Math.PI / 2, w: Math.PI };
            const named = table.sides && String(table.sides).length < 4 ? [...'nesw'].filter(c => String(table.sides).includes(c)) : null;
            if (!named) { // first chair at north, then evenly round
                const n = want ? Math.min(want, fit) : fit;
                for (let i = 0; i < n; i++) put(-Math.PI / 2 + i / n * TAU);
                return out;
            }
            // chairs only on the named sides, fanned out around each
            const per = Math.max(1, Math.floor(fit / 4)), n = want ? Math.min(want, per * named.length) : per * named.length;
            named.forEach((d, k) => {
                const m = Math.floor(n / named.length) + (k < n % named.length ? 1 : 0), pitch = 0.62 / R;
                for (let i = 0; i < m; i++) put(DIR[d] + (i - (m - 1) / 2) * pitch);
            });
            return out;
        }
        const allowed = table.sides ? String(table.sides) : 'nesw';
        const sides = [];
        for (const s of 'nsew') {
            if (!allowed.includes(s)) continue;
            const len = (s === 'n' || s === 's') ? b.hw * 2 : b.hh * 2;
            const fit = Math.max(len >= 0.4 ? 1 : 0, Math.floor((len + 0.1) / SEAT_PITCH));
            if (fit > 0) sides.push({ s, len, fit, n: 0 });
        }
        let total = sides.reduce((a, s) => a + s.fit, 0);
        let left = want ? Math.min(want, total) : total;
        // deal chairs to the emptiest side first, so a 2-top gets one each side
        while (left > 0) {
            let best = null;
            for (const s of sides) if (s.n < s.fit && (!best || (s.n + 1) / s.len < (best.n + 1) / best.len - 1e-9)) best = s;
            if (!best) break;
            best.n++; left--;
        }
        for (const s of sides) for (let i = 0; i < s.n; i++) {
            const t = ((i + 0.5) / s.n - 0.5) * s.len;
            const [nx, ny] = SIDES[s.s];
            if (nx === 0) add(t, ny * (b.hh + SEAT_OFFSET), 0, ny);
            else add(nx * (b.hw + SEAT_OFFSET), t, nx, 0);
        }
        return out;
    }

    // =====================================================================
    // Navigation grid for one floor
    // =====================================================================
    class Grid {
        constructor(wM, hM) {
            this.w = wM; this.h = hM;
            this.cols = Math.max(1, Math.ceil(wM / CELL));
            this.rows = Math.max(1, Math.ceil(hM / CELL));
            this.n = this.cols * this.rows;
            this.clear = new Float32Array(this.n).fill(CLEAR_CAP);
            this.cost = new Float32Array(this.n);    // static cost multiplier, 0 = blocked
            this.crowd = new Float32Array(this.n);   // extra cost from people standing around
            this.crowdCells = [];
            this.landmarks = [];                     // distance fields, reused to speed up path finding
            this.comp = new Int32Array(this.n);      // connected component id, 0 = blocked
            this.solids = [];                        // exact shapes, for tight places the cells are too coarse for
            this.near1 = null;                       // which of them matter, per square metre
        }
        // true distance from a point to the nearest obstacle, capped at 0.5 m
        exact(x, y, except) {
            const W = Math.ceil(this.w) + 1, H = Math.ceil(this.h) + 1;
            if (!this.near1) {
                this.near1 = Array.from({ length: W * H }, () => []);
                for (const o of this.solids) for (let r = Math.max(0, Math.floor(o.y0 - 0.5)); r <= Math.min(H - 1, o.y1 + 0.5); r++)
                    for (let c = Math.max(0, Math.floor(o.x0 - 0.5)); c <= Math.min(W - 1, o.x1 + 0.5); c++) this.near1[r * W + c].push(o);
            }
            let d = Math.min(0.5, x, y, this.w - x, this.h - y);
            if (d < 0) return d;
            for (const o of this.near1[Math.floor(y) * W + Math.floor(x)]) if (o.ref !== except) { const v = o.sd(x, y); if (v < d) d = v; }
            return d;
        }
        stamp(x0, y0, x1, y1, sd, ref) { // lower clearance using a signed distance function
            this.solids.push({ x0, y0, x1, y1, sd, ref: ref || null });
            const m = CLEAR_CAP;
            const c0 = Math.max(0, Math.floor((x0 - m) / CELL)), c1 = Math.min(this.cols - 1, Math.floor((x1 + m) / CELL));
            const r0 = Math.max(0, Math.floor((y0 - m) / CELL)), r1 = Math.min(this.rows - 1, Math.floor((y1 + m) / CELL));
            for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
                const d = sd((c + 0.5) * CELL, (r + 0.5) * CELL), i = r * this.cols + c;
                if (d < this.clear[i]) this.clear[i] = d;
            }
        }
        addBox(b, ref) {
            const ex = Math.abs(b.hw * b.ux) + Math.abs(b.hh * b.uy), ey = Math.abs(b.hw * b.uy) + Math.abs(b.hh * b.ux);
            this.stamp(b.cx - ex, b.cy - ey, b.cx + ex, b.cy + ey, (x, y) => sdBox(b, x, y), ref);
        }
        addEllipse(b, ref) {
            const e = Math.max(b.hw, b.hh);
            this.stamp(b.cx - e, b.cy - e, b.cx + e, b.cy + e, (x, y) => sdEllipse(b, x, y), ref);
        }
        addSeg(ax, ay, bx, by, half) {
            this.stamp(Math.min(ax, bx) - half, Math.min(ay, by) - half, Math.max(ax, bx) + half, Math.max(ay, by) + half,
                (x, y) => sdSeg(ax, ay, bx, by, x, y) - half);
        }
        finish(seatPts) {
            // the edge of the plan is a wall too
            for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
                const x = (c + 0.5) * CELL, y = (r + 0.5) * CELL, i = r * this.cols + c;
                const d = Math.min(x, y, this.w - x, this.h - y);
                if (d < this.clear[i]) this.clear[i] = d;
            }
            for (let i = 0; i < this.n; i++) {
                const k = this.clear[i];
                this.cost[i] = k < WALK_CLEAR ? 0 : k < 0.34 ? 1.7 : k < 0.5 ? 1.25 : 1;
            }
            // walking through chairs is possible but nobody's first choice
            for (const s of seatPts) {
                const c0 = Math.floor((s.x - 0.5) / CELL), c1 = Math.floor((s.x + 0.5) / CELL);
                const r0 = Math.floor((s.y - 0.5) / CELL), r1 = Math.floor((s.y + 0.5) / CELL);
                for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
                    if (r < 0 || c < 0 || r >= this.rows || c >= this.cols) continue;
                    const i = r * this.cols + c;
                    const d = hyp((c + 0.5) * CELL - s.x, (r + 0.5) * CELL - s.y);
                    if (this.cost[i] && d < 0.5) this.cost[i] = Math.max(this.cost[i], d < 0.3 ? 3 : 1.4); // and brushing past them is no fun either
                }
            }
            this.label();
        }
        label() {
            let id = 0;
            const st = new Int32Array(this.n);
            this.comp.fill(0);
            for (let s = 0; s < this.n; s++) {
                if (!this.cost[s] || this.comp[s]) continue;
                id++;
                let top = 0; st[top++] = s; this.comp[s] = id;
                while (top) {
                    const i = st[--top], c = i % this.cols;
                    const nb = [c > 0 ? i - 1 : -1, c < this.cols - 1 ? i + 1 : -1, i - this.cols, i + this.cols];
                    for (const j of nb) if (j >= 0 && j < this.n && this.cost[j] && !this.comp[j]) { this.comp[j] = id; st[top++] = j; }
                }
            }
        }
        // free width of the floor at a cell, across its narrowest direction (Infinity if over `max` m)
        span(c, r, max) {
            const across = (dc, dr) => { let w = -1; for (const s of [1, -1]) for (let q = 1, l = hyp(dc, dr) * CELL; ; q++) {
                w++; if (w * l > max) return Infinity;
                const cc = c + dc * q * s, rr = r + dr * q * s;
                if (cc < 0 || rr < 0 || cc >= this.cols || rr >= this.rows || !this.cost[rr * this.cols + cc]) break;
            } return w * hyp(dc, dr) * CELL; };
            return Math.min(across(1, 0), across(0, 1), across(1, 1), across(1, -1));
        }
        // a doorway: a gap under about 1.3 m that opens up again right behind it
        pinch(c, r) {
            const k = this.clear[r * this.cols + c];
            if (k > 0.7 || this.span(c, r, 1.2) === Infinity) return false;
            for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
                let open = 0;
                for (const s of [1, -1]) for (let q = 2; q <= 6; q++) { const cc = c - dr * q * s, rr = r + dc * q * s; if (cc >= 0 && rr >= 0 && cc < this.cols && rr < this.rows && this.clear[rr * this.cols + cc] > k + 0.12) { open++; break; } }
                if (open === 2) return true;
            }
            return false;
        }
        idx(x, y) {
            const c = clamp(Math.floor(x / CELL), 0, this.cols - 1), r = clamp(Math.floor(y / CELL), 0, this.rows - 1);
            return r * this.cols + c;
        }
        cx(i) { return ((i % this.cols) + 0.5) * CELL; }
        cy(i) { return (Math.floor(i / this.cols) + 0.5) * CELL; }
        // interpolated clearance at any point
        clr(x, y) {
            if (x < 0 || y < 0 || x > this.w || y > this.h) return -1;
            const gx = clamp(x / CELL - 0.5, 0, this.cols - 1.001), gy = clamp(y / CELL - 0.5, 0, this.rows - 1.001);
            const c = Math.floor(gx), r = Math.floor(gy), fx = gx - c, fy = gy - r, i = r * this.cols + c;
            const C = this.clear, w = this.cols;
            return (C[i] * (1 - fx) + C[i + 1] * fx) * (1 - fy) + (C[i + w] * (1 - fx) + C[i + w + 1] * fx) * fy;
        }
        ok(x, y) { return this.clr(x, y) >= BODY; }
        // nearest walkable cell, optionally inside a given component
        nearCell(x, y, maxM, comp) {
            const i0 = this.idx(x, y);
            if (this.cost[i0] && (!comp || this.comp[i0] === comp)) return i0;
            const c0 = i0 % this.cols, r0 = Math.floor(i0 / this.cols), R = Math.ceil((maxM || 1) / CELL);
            let best = -1, bd = Infinity;
            for (let ring = 1; ring <= R; ring++) {
                if (best >= 0 && (ring - 1) * CELL > bd) break;
                for (let dr = -ring; dr <= ring; dr++) {
                    const step = Math.abs(dr) === ring ? 1 : 2 * ring;
                    for (let dc = -ring; dc <= ring; dc += step) {
                        const c = c0 + dc, r = r0 + dr;
                        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
                        const i = r * this.cols + c;
                        if (!this.cost[i] || (comp && this.comp[i] !== comp)) continue;
                        const d = hyp(this.cx(i) - x, this.cy(i) - y);
                        if (d < bd) { bd = d; best = i; }
                    }
                }
            }
            return best;
        }
        // a standable point as close as possible to (x, y); null if none in range
        legal(x, y, maxM, comp) {
            const i = this.idx(x, y);
            if (this.cost[i] && this.ok(x, y) && (!comp || this.comp[i] === comp)) return { x, y };
            const j = this.nearCell(x, y, maxM || 1, comp);
            return j < 0 ? null : { x: this.cx(j), y: this.cy(j) };
        }
        // straight-line walkability. avoid=true also refuses chairs and standing crowds.
        sees(x0, y0, x1, y1, avoid) {
            const d = hyp(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(d / 0.12));
            for (let k = 1; k <= n; k++) {
                const x = x0 + (x1 - x0) * k / n, y = y0 + (y1 - y0) * k / n;
                if (this.clr(x, y) < BODY + 0.02) return false;
                if (avoid) { const i = this.idx(x, y); if (this.cost[i] >= 3 || this.crowd[i] > 1.5) return false; }
            }
            return true;
        }
    }

    // ---- shared search buffers ----
    const Search = {
        g: new Float32Array(0), h: new Float32Array(0), len: new Float32Array(0), came: new Int32Array(0), mark: new Int32Array(0), shut: new Int32Array(0), gen: 0,
        buckets: Array.from({ length: 8 }, () => new Int32Array(4096)), filled: new Int32Array(8),
        hf: new Float32Array(1024), hi: new Int32Array(1024), hn: 0,
        ensure(n) {
            if (this.g.length < n) { this.g = new Float32Array(n); this.h = new Float32Array(n); this.len = new Float32Array(n); this.came = new Int32Array(n); this.mark = new Int32Array(n); this.shut = new Int32Array(n); this.gen = 0; }
        },
        push(f, i) {
            if (this.hn === this.hf.length) {
                const a = new Float32Array(this.hn * 2), b = new Int32Array(this.hn * 2);
                a.set(this.hf); b.set(this.hi); this.hf = a; this.hi = b;
            }
            let k = this.hn++; const F = this.hf, I = this.hi;
            while (k > 0) { const p = (k - 1) >> 1; if (F[p] <= f) break; F[k] = F[p]; I[k] = I[p]; k = p; }
            F[k] = f; I[k] = i;
        },
        pop() {
            const F = this.hf, I = this.hi, top = I[0], n = --this.hn;
            if (n > 0) {
                const f = F[n], i = I[n]; let k = 0;
                for (;;) {
                    let c = 2 * k + 1; if (c >= n) break;
                    if (c + 1 < n && F[c + 1] < F[c]) c++;
                    if (F[c] >= f) break;
                    F[k] = F[c]; I[k] = I[c]; k = c;
                }
                F[k] = f; I[k] = i;
            }
            return top;
        }
    };

    const STEP_C = [1, -1, 0, 0, 1, 1, -1, -1], STEP_R = [0, 0, 1, -1, 1, -1, 1, -1]; // straight ones first
    // Walking cost (metres-equivalent) from every cell to one point.
    function distanceField(grid, x, y) {
        const f = new Float32Array(grid.n).fill(Infinity);
        const s = grid.nearCell(x, y, 1.5);
        if (s < 0) return f;
        grid.landmarks.push(f);
        const { cols, cost } = grid, B = Search.buckets, N = Search.filled;
        // Buckets as wide as the shortest step: whatever is in the lowest one is final, no sorting needed.
        f[s] = 0; N.fill(0); B[0][0] = s; N[0] = 1;
        for (let b = 0, idle = 0; idle < 8; b++) {
            const q = b & 7;
            if (!N[q]) { idle++; continue; }
            idle = 0;
            for (let n = 0; n < N[q]; n++) {
                const i = B[q][n], fi = f[i];
                if (((fi / CELL + 1e-3) | 0) !== b) continue; // reached more cheaply since
                for (let k = 0; k < 8; k++) { // the plan's outermost cells are always blocked, so j stays on the grid
                    const dc = STEP_C[k], dr = STEP_R[k] * cols, j = i + dr + dc;
                    if (!cost[j] || (k > 3 && (!cost[i + dc] || !cost[i + dr]))) continue;
                    const ng = fi + (k > 3 ? CELL * 1.4142 : CELL) * cost[j];
                    if (ng >= f[j] - 1e-5) continue;
                    f[j] = ng;
                    const z = ((ng / CELL + 1e-3) | 0) & 7;
                    if (N[z] === B[z].length) { const w = new Int32Array(N[z] * 2); w.set(B[z]); B[z] = w; }
                    B[z][N[z]++] = j;
                }
            }
            N[q] = 0;
        }
        return f;
    }

    const IMPATIENCE = 1.25;
    // A* over the grid. Returns smoothed waypoints or null.
    function findPath(grid, x0, y0, x1, y1) {
        findPath.calls++;
        let s = grid.nearCell(x0, y0, 1.2), t = grid.nearCell(x1, y1, 1.2);
        if (s < 0 || t < 0 || grid.comp[s] !== grid.comp[t]) return null;
        if (grid.sees(x0, y0, x1, y1, true)) return [{ x: x1, y: y1 }];
        const { cols, cost, crowd } = grid;
        // Search from the end that is harder to get at (a chair, a crowd), so as to be out of there soon.
        let area0 = 0, area1 = 0;
        for (let k = 0; k < 8; k++) { const d = 2 * (STEP_R[k] * cols + STEP_C[k]), a = s + d, b = t + d; area0 += cost[a] + crowd[a] || 4; area1 += cost[b] + crowd[b] || 4; }
        const back = area1 > area0 + 5; if (back) { const q = s; s = t; t = q; }
        Search.ensure(grid.n);
        const gen = ++Search.gen, G = Search.g, H = Search.h, came = Search.came, mark = Search.mark, shut = Search.shut;
        const tc = t % cols, tr = (t / cols) | 0;
        // Known distance fields double as landmarks: |F(i) - F(goal)| never
        // overestimates, and is much sharper than a straight-line guess.
        // Ones beyond the goal say most (behind the start, everything equally far looks equally good).
        let F1 = null, F2 = null, F3 = null, b1 = 0, b2 = 0, b3 = 0;
        for (const F of grid.landmarks) {
            const v = F[s] - F[t];
            if (v > b1) { F2 = F1; b2 = b1; F1 = F; b1 = v; } else if (v > b2) { F2 = F; b2 = v; } else if (-v > b3 && v > -Infinity) { F3 = F; b3 = -v; }
        }
        const f1 = F1 ? F1[t] : 0, f2 = F2 ? F2[t] : 0, f3 = F3 ? F3[t] : 0;
        const h = i => {
            const c = i % cols, dc = Math.abs(c - tc), dr = Math.abs((i - c) / cols - tr);
            let v = CELL * (Math.max(dc, dr) + 0.4142 * Math.min(dc, dr));
            if (F1) { const u = Math.abs(F1[i] - f1); if (u > v) v = u; }
            if (F2) { const u = Math.abs(F2[i] - f2); if (u > v) v = u; }
            if (F3) { const u = Math.abs(F3[i] - f3); if (u > v) v = u; }
            return v * IMPATIENCE; // far fewer cells, practically the same path
        };
        Search.hn = 0; G[s] = 0; H[s] = h(s); came[s] = -1; mark[s] = gen; Search.push(H[s], s);
        let found = false;
        while (Search.hn) {
            const i = Search.pop();
            if (i === t) { found = true; break; }
            if (shut[i] === gen) continue; // been here; going over it again for a few centimetres is not worth it
            shut[i] = gen;
            const gi = G[i];
            for (let k = 0; k < 8; k++) {
                const dc = STEP_C[k], dr = STEP_R[k] * cols, j = i + dr + dc;
                if (!cost[j] || (k > 3 && (!cost[i + dc] || !cost[i + dr]))) continue;
                const ng = gi + (k > 3 ? CELL * 1.4142 : CELL) * (cost[j] + crowd[j]);
                if (mark[j] !== gen) { mark[j] = gen; H[j] = h(j); } else if (shut[j] === gen || ng >= G[j] - 1e-4) continue;
                G[j] = ng; came[j] = i; Search.push(ng + H[j], j);
            }
        }
        if (!found) return null;
        const cells = [];
        for (let i = t; i !== -1; i = came[i]) cells.push(i);
        if (!back) cells.reverse();
        // pull the string tight
        const pts = cells.map(i => ({ x: grid.cx(i), y: grid.cy(i) }));
        pts[pts.length - 1] = { x: x1, y: y1 };
        const out = [];
        let ax = x0, ay = y0, k = 0;
        while (k < pts.length) {
            // the furthest point in plain sight: stride out, then narrow it down
            let j = k, far = 1;
            const sees = q => grid.sees(ax, ay, pts[q].x, pts[q].y, true);
            while (j + far < pts.length && sees(j + far)) { j += far; far *= 2; }
            for (far = Math.min(far, pts.length - j) >> 1; far >= 1; far >>= 1) if (j + far < pts.length && sees(j + far)) j += far;
            out.push(pts[j]); ax = pts[j].x; ay = pts[j].y; k = j + 1;
        }
        return out;
    }

    findPath.calls = 0;

    // Where people walk along a self-service counter: a straight track in front of the edge that
    // faces the line. {x,y} = first standing place, (tx,ty) = direction of travel, L = length,
    // (fx,fy) = towards the counter, off = distance kept from it. `skip`/`cut` = metres at the
    // start/far end where nobody can stand.
    function walkTrack(st, ppm, g) {
        const b = boxOf(st, ppm), k = 1 / ppm, wide = b.hw >= b.hh, half = wide ? b.hw : b.hh, deep = wide ? b.hh : b.hw;
        const Q = (st.queue || []).map(p => { const dx = p.x * k - b.cx, dy = p.y * k - b.cy, lx = dx * b.ux + dy * b.uy, ly = -dx * b.uy + dy * b.ux; return wide ? [lx, ly] : [ly, lx]; }); // [along, across]
        const len = Math.max(0, half * 2 - 0.5); // first and last place are 0.25 m in from the ends
        const make = side => { // side = which long edge, in the counter's own frame
            const at = (u, v) => wide ? boxPoint(b, u, v) : boxPoint(b, v, u);
            const c = at(0, side * deep), o = at(0, side * (deep + 1)), fx = c.x - o.x, fy = c.y - o.y; // out from the edge, reversed = facing it
            // the customer's right-hand side
            const rx = -fy, ry = fx, e = at(1, 0), along = (e.x - b.cx) * rx + (e.y - b.cy) * ry > 0 ? 1 : -1; // does +along point right?
            const q0 = Q.length ? Q[0][0] * along : 0; // where the line starts, + = to the right
            const right = st.startEnd === 'right' || (st.startEnd !== 'left' && q0 > 0);
            const dir = right ? -along : along;          // walking direction in the counter's frame
            let best = null;
            for (const off of [0.42, 0.36, 0.3]) {
                const p0 = at(-dir * len / 2, side * (deep + off)), p1 = at(dir * len / 2, side * (deep + off)), n = Math.max(1, Math.round(len / 0.1));
                const good = i => { const x = p0.x + (p1.x - p0.x) * i / n, y = p0.y + (p1.y - p0.y) * i / n; return g.ok(x, y) && g.nearCell(x, y, 0.3) >= 0; };
                let from = -1, a = 0, z = -1;            // longest stretch where people can stand
                for (let i = 0; i <= n; i++) if (!good(i)) from = -1; else { if (from < 0) from = i; if (i - from > z - a) { a = from; z = i; } }
                if (z < 0) continue;
                const s = len / n, L = (z - a) * s, tx = rx * dir * along, ty = ry * dir * along;
                if (!best || L > best.L + 0.15) best = { x: p0.x + tx * a * s, y: p0.y + ty * a * s, tx, ty, fx, fy, L, off, skip: a * s, cut: len - z * s, startEnd: right ? 'right' : 'left', len };
            }
            return best || { x: 0, y: 0, tx: rx, ty: ry, fx, fy, L: 0, off: 0.42, skip: len, cut: 0, startEnd: right ? 'right' : 'left', len, none: true };
        };
        const a = make(1), z = make(-1);
        const room = t => t.none ? -1 : t.L;
        if (room(a) < room(z) * 0.5) return z;
        if (room(z) < room(a) * 0.5) return a;
        if (a.none !== z.none) return a.none ? z : a;
        for (const q of Q) if (Math.abs(q[1]) > deep - 0.1) return q[1] > 0 ? a : z;
        for (const q of Q) if (Math.abs(q[1]) > 0.05) return q[1] > 0 ? a : z;
        return a;
    }
    const trackAt = (t, u) => ({ x: t.x + t.tx * u, y: t.y + t.ty * u });

    // One person's trip along a counter of length L: pauses at a few random places. T = total
    // seconds with nobody in the way.
    function planAlong(R, L, T, speed) {
        const v = L > 0 ? clamp(L / (0.4 * T), 0.3, Math.max(0.3, Math.min(0.9, speed || 0.9))) : 0.3;
        const n = L > 0 ? clamp(Math.round(L * R.range(0.4, 0.75)) + 1, 1, 8) : 1, stops = [];
        const dwell = Math.max(0, T - L / v - (L > 0 ? n * v / ALONG_ACC : 0)); // starting and stopping takes time as well
        let sum = 0;
        for (let i = 0; i < n; i++) { const w = R.range(0.5, 1.5); sum += w; stops.push({ u: L * (n === 1 ? R() : clamp((i + R.range(0.05, 0.95)) / n, 0, 1)), t: w }); }
        for (const s of stops) s.t *= dwell / sum;
        return { v, stops };
    }
    // How fast a walk-along counter gets through a long line: seconds between customers, and how
    // many people stand along it then. Found by sending a queue along it, one after another.
    function walkPace(L, mean, sd, step) {
        const R = makeRng(4242), du = 0.1, M = Math.max(1, Math.round(L / du)), g = Math.round(ALONG_GAP / du), N = 160, warm = 25;
        let prev = null, t0 = 0, t1 = 0, stay = 0;
        for (let k = 0; k < N; k++) {
            const T = Math.max(1, mean * 0.25, R.gauss(mean, sd)), p = planAlong(R, L, T), leave = new Float64Array(M + 1), W = new Float64Array(M + 1);
            for (const s of p.stops) W[Math.min(M, Math.round(s.u / du))] += s.t + (L > 0 ? p.v / ALONG_ACC : 0);
            let t = prev ? (M >= g ? Math.max(prev[Math.min(M, g - 1)], 0) : prev[M]) + step : 0;
            const from = t;
            for (let i = 0; i <= M; i++) {
                t += W[i];
                if (prev && i < M) { const free = prev[Math.min(M, i + g)] + (i + g > M ? 0 : 0.35); if (free > t) t = free; }
                leave[i] = t;
                if (i < M) t += L / M / p.v;
            }
            if (k === warm) t0 = from; if (k === N - 1) t1 = from; else if (k >= warm) stay += t - from;
            prev = leave;
        }
        const rate = Math.max(0.5, (t1 - t0) / (N - 1 - warm)); // people hesitate a little more than this
        return { every: rate * (L > 0 ? 1.07 : 1.02), full: Math.max(1, stay / (N - 1 - warm) / rate) };
    }

    // =====================================================================
    // A line of people: a path that starts at the front and runs backwards
    // =====================================================================
    const LSTEP = 0.1;
    class Line {
        constructor(floor) {
            this.floor = floor; this.xs = []; this.ys = []; this.members = []; this.drawn = 0;
            this.keep = [];     // [from, to] stretches where nobody may stand (right behind a serving spot)
            this.gaps = [];     // stretches left open because other people keep walking through
            this.cross = null;  // how often that happens, per 0.5 m
            this.places = 1;    // how many people fit
            this.after = null;  // where the line bends: first place behind each point that is BODY_GAP away from it
        }
        get maxS() { return (this.xs.length - 1) * LSTEP; }
        add(x, y) { this.xs.push(x); this.ys.push(y); }
        at(s) {
            const t = clamp(s / LSTEP, 0, this.xs.length - 1), i = Math.floor(t), f = t - i;
            const j = Math.min(i + 1, this.xs.length - 1);
            return { x: this.xs[i] + (this.xs[j] - this.xs[i]) * f, y: this.ys[i] + (this.ys[j] - this.ys[i]) * f };
        }
        // first place at or behind s where standing is fine
        place(s) {
            for (let again = true; again;) {
                again = false;
                for (const z of this.keep) if (s >= z[0] && s < z[1]) { s = z[1]; again = true; }
                for (const z of this.gaps) if (s > z[0] && s < z[1]) { s = z[1]; again = true; }
            }
            return s;
        }
        // where the next person stands, behind somebody at s
        next(s, gap) {
            let t = s + gap;
            if (this.after) { const v = this.after[clamp(Math.ceil(s / LSTEP - 1e-6), 0, this.after.length - 1)]; if (v > t) t = v; }
            return this.place(t);
        }
        tailS(gap) { const m = this.members; return m.length ? this.next(m[m.length - 1].lineS, gap || LINE_GAP) : this.place(0); }
        // how many people fit
        room() { let n = 0; for (let s = this.place(0); s <= this.maxS && n < 99; s = this.next(s, LINE_GAP)) n++; return n; }
        // Spacing is counted along the line, but bodies need room for real. Where the line comes back
        // past itself nobody stands, and round a tight bend people keep further apart.
        settle() {
            const X = this.xs, Y = this.ys, n = X.length, D2 = BODY_GAP * BODY_GAP, far = Math.round(1.1 / LSTEP), near = Math.round(0.5 / LSTEP);
            const shut = this.folds(0);
            for (const z of shut) this.keep.push([z[0] * LSTEP - 0.01, z[1] * LSTEP]);
            let bends = false, most = 0; const A = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                let back = 0; // the last place, for anybody standing between i - 1 and i, that is still too close
                for (let j = Math.min(n - 1, i + far + 4), h = Math.max(0, i - 1); j >= i + near; j--) {
                    const dx = X[j] - X[i], dy = Y[j] - Y[i], ex = X[j] - X[h], ey = Y[j] - Y[h];
                    if (Math.min(dx * dx + dy * dy, ex * ex + ey * ey) < D2 - 1e-6) { back = j + 1; bends = true; break; }
                }
                A[i] = most = Math.max(most, back * LSTEP);
            }
            this.after = bends ? A : null;
            this.places = this.room();
        }
        // stretches [from, to) in steps that come too close to an earlier part of the line
        folds(from) {
            const X = this.xs, Y = this.ys, n = X.length, D2 = 0.45 * 0.45, far = Math.round(1.1 / LSTEP), out = [];
            for (let j = Math.max(from, far); j < n; j++) {
                let hit = false;
                for (let i = 0; i <= j - far; i++) { const dx = X[j] - X[i], dy = Y[j] - Y[i], q = dx * dx + dy * dy; if (q < D2) { hit = true; break; } i += Math.max(0, Math.floor((Math.sqrt(q) - 0.45) / LSTEP) - 1); }
                if (!hit) continue;
                const z = out[out.length - 1]; if (z && z[1] >= j - 1) z[1] = j + 1; else out.push([j, j + 1]);
            }
            return out;
        }        full() { return this.tailS() > this.maxS; }
        // Somebody walked through the line at s. Do that often enough and the line learns to leave a gap.
        crossed(s) {
            if (!this.cross) this.cross = new Float32Array(Math.ceil(MAX_LINE_M / 0.5) + 4);
            this.cross[Math.floor(s / 0.5)]++;
        }
        updateGaps() { // about once a second
            const C = this.cross; if (!C) return;
            const sum = k => C[k] + (k ? C[k - 1] : 0) + C[k + 1];
            this.gaps = this.gaps.filter(z => sum(z[2]) > 1);
            let best = -1, bv = 3;
            for (let k = 3; k < C.length - 2; k++) {
                C[k] *= 0.994;
                const v = sum(k);
                if (v > bv && !this.gaps.some(z => Math.abs(z[2] - k) < 6)) { bv = v; best = k; }
            }
            if (best >= 0) this.gaps.push([best * 0.5 + 0.25 - 0.55, best * 0.5 + 0.25 + 0.55, best]);
        }
    }

    // Lay the drawn path, then grow it sensibly if the line gets longer than drawn.
    function layLine(line, grid, pts, comp) {
        // resample the drawn polyline
        let blockedAt = null, carry = 0;
        const push = (x, y) => {
            if (blockedAt) return;
            if (grid.clr(x, y) < BODY || grid.comp[grid.nearCell(x, y, 0.3)] !== comp) { blockedAt = { x, y }; return; }
            line.add(x, y);
        };
        push(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i], L = hyp(b.x - a.x, b.y - a.y);
            if (L < 1e-9) continue;
            let d = LSTEP - carry;
            for (; d <= L + 1e-9; d += LSTEP) push(a.x + (b.x - a.x) * d / L, a.y + (b.y - a.y) * d / L);
            carry = L - (d - LSTEP);
        }
        // a line that doubles back on top of itself has no room for people from there on
        const bad = line.folds(0).find(z => (z[1] - z[0]) * LSTEP > 1.2);
        if (bad) line.xs.length = line.ys.length = bad[0];
        line.drawn = line.xs.length * LSTEP;
        return blockedAt;
    }
    // Make the line longer than it was drawn, the way a real line grows: along the
    // cheapest route away from its end, where standing between chairs, in doorways,
    // on a walkway or near another line is expensive and standing along a wall is
    // cheap. When a leg runs out of room the line folds and starts another.
    // extra(i) = added cost per metre of standing in cell i.
    function growLine(line, grid, extra, comp, maxM) {
        const { cols, rows, clear, cost } = grid, LIMIT = Math.min(maxM || MAX_LINE_M, MAX_LINE_M);
        Search.ensure(grid.n);
        let tight = false, fussy = 0.15; // how much a metre in a bad place has to be worth
        for (let leg = 0; leg < 6 && line.maxS < LIMIT - 1; leg++) {
            const n = line.xs.length, ex = line.xs[n - 1], ey = line.ys[n - 1];
            const s = grid.nearCell(ex, ey, 0.6, comp); if (s < 0) return;
            const own = new Set(); // our own line, not to be walked back over
            for (let i = 0; i < n - 3; i++) { // and no hairpin at the end either
                const R = Math.min(tight ? 0.6 : 0.78, (n - 1 - i) * LSTEP * 0.9);
                const c0 = Math.floor(line.xs[i] / CELL), r0 = Math.floor(line.ys[i] / CELL);
                for (let r = r0 - 4; r <= r0 + 4; r++) for (let c = c0 - 4; c <= c0 + 4; c++)
                    if (r >= 0 && c >= 0 && r < rows && c < cols && hyp((c + 0.5) * CELL - line.xs[i], (r + 0.5) * CELL - line.ys[i]) < R) own.add(r * cols + c);
            }
            own.delete(s);
            // the first steps must lead away from the people already standing at the end
            const bent = (x, y, L) => {
                for (let i = n - 1, q = L; i >= 0 && q < 1.2; i--, q += LSTEP) if (q > 0.45 && hyp(x - line.xs[i], y - line.ys[i]) < Math.min(0.55, q * 0.9 - 0.2)) return true; // (cells are coarse)
                return false;
            };
            const need = (fussy < 0.1 ? Math.min(LIMIT, 13) : LIMIT) - line.maxS, len = Search.len;
            const gen = ++Search.gen, G = Search.g, came = Search.came, mark = Search.mark;
            // prefer to carry on in the direction the line already has
            const k0 = Math.max(0, n - 9); let dx = ex - line.xs[k0], dy = ey - line.ys[k0]; const l0 = hyp(dx, dy); if (l0 > 1e-6) { dx /= l0; dy /= l0; } else dx = dy = 0;
            Search.hn = 0; G[s] = 0; len[s] = 0; came[s] = -1; mark[s] = gen; Search.push(0, s);
            // every metre of line is worth something, the first few the most
            const value = L => 8 * Math.log(1 + (S0 + L) / 8), S0 = line.maxS, base = value(0), top = value(need) - base;
            let end = -1, bestW = 0.4;
            while (Search.hn) {
                const key = Search.hf[0], i = Search.pop();
                if (key > G[i] + 1e-3) continue;
                const L = len[i];
                const worth = value(L) - base - fussy * key;
                if (worth > bestW) { bestW = worth; end = i; }
                if (L >= need) continue;
                if (top - fussy * key < bestW) break; // nothing further out can beat it
                const c = i % cols, r = (i / cols) | 0;
                for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
                    if (!dr && !dc) continue;
                    const nc = c + dc, nr = r + dr;
                    if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
                    const j = nr * cols + nc;
                    if (!cost[j] || clear[j] < 0.27 || own.has(j) || (cost[j] >= 3 && line.maxS + L > 8)) continue;
                    if (dr && dc && (!cost[r * cols + nc] || !cost[nr * cols + c])) continue;
                    const d = dr && dc ? CELL * 1.4142 : CELL;
                    if (L + d < 1.2 && bent((nc + 0.5) * CELL, (nr + 0.5) * CELL, L + d)) continue;
                    // what is in the way matters most near the front: lines are rarely that long
                    let ex = extra(j) + (cost[j] >= 3 ? 5 : 0); if (ex <= 15) ex *= 8 / (8 + S0 + L);
                    let w = 1 + ex + (clear[j] < 0.55 ? 0 : 0.35);
                    if (L < 1) w += 1.5 * (1 - (dx * dc + dy * dr) / hyp(dc, dr));
                    const ng = G[i] + d * w;
                    if (mark[j] !== gen || ng < G[j] - 1e-5) { mark[j] = gen; G[j] = ng; came[j] = i; len[j] = L + d; Search.push(ng, j); }
                }
            }
            if (end < 0 || len[end] < (tight ? 0.8 : 1.5)) {
                // far too short: put up with a worse place for a few metres, then with a tight fold
                if (fussy > 0.1 && line.maxS < 9) fussy = 0.05; else if (!tight && line.maxS < 5) tight = true; else return;
                continue;
            }
            const cells = []; for (let i = end; i !== -1; i = came[i]) cells.push(i);
            cells.reverse();
            let pts = cells.map(i => ({ x: grid.cx(i), y: grid.cy(i) })); pts[0] = { x: ex, y: ey };
            for (let pass = 0; pass < 6; pass++) pts = pts.map((p, i) => { // round off the grid's corners
                if (!i || i === pts.length - 1) return p;
                const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)], x = (a.x + b.x + p.x) / 3, y = (a.y + b.y + p.y) / 3;
                return grid.clr(x, y) >= 0.27 && !own.has(grid.idx(x, y)) && !(i < 7 && bent(x, y, i * CELL * 1.1)) ? { x, y } : p;
            });
            let carry = 0;
            for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1], b = pts[i], L = hyp(b.x - a.x, b.y - a.y); let d = LSTEP - carry;
                for (; d <= L + 1e-9; d += LSTEP) line.add(a.x + (b.x - a.x) * d / L, a.y + (b.y - a.y) * d / L);
                carry = L - (d - LSTEP);
            }
        }
    }

    // =====================================================================
    // World: everything about a layout that does not change while running
    // =====================================================================
    class World {
        constructor(layout) {
            this.layout = layout;
            this.issues = [];
            this.floors = layout.floors.map((f, i) => ({
                index: i, id: f.id, src: f, ppm: f.pxPerMeter,
                grid: new Grid(f.width / f.pxPerMeter, f.height / f.pxPerMeter)
            }));
            this.floorIndex = new Map(this.floors.map(f => [f.id, f.index]));
            this.buildConnectors();
            this.buildGrids();
            this.buildEntrances();
            this.buildPortals();
            this.buildRestrooms();
            this.buildStations();
            this.buildSeats();
            this.checkConnectors();
        }
        issue(level, code, msg, floor, x, y, ref) { // x,y in metres
            const f = this.floors[floor];
            this.issues.push({ level, code, msg, floor, x: x == null || !f ? null : x * f.ppm, y: y == null || !f ? null : y * f.ppm, ref: ref || null });
        }

        buildConnectors() {
            this.connectors = [];
            for (const c of this.layout.connectors || []) {
                const fi = c.ends && c.ends.map(e => this.floorIndex.get(e.floor));
                if (!fi || fi.length !== 2 || fi[0] == null || fi[1] == null || fi[0] === fi[1]) {
                    this.issue('error', 'connector-floors', `"${c.name || c.kind}" must join two different floors.`, 0, null, null, c.id);
                    continue;
                }
                const ends = c.ends.map((e, k) => {
                    const ppm = this.floors[fi[k]].ppm, b = boxOf({ ...e, rot: 0 }, ppm), n = SIDES[e.side] || SIDES.s;
                    const depth = n[0] ? b.hw * 2 : b.hh * 2, width = n[0] ? b.hh * 2 : b.hw * 2;
                    return { floor: fi[k], box: b, n, t: [-n[1], n[0]], depth, width,
                        edge: { x: b.cx + n[0] * depth / 2, y: b.cy + n[1] * depth / 2 },
                        far: { x: b.cx - n[0] * depth / 2, y: b.cy - n[1] * depth / 2 } };
                });
                const kind = c.kind === 'elevator' ? 'elevator' : 'stairs';
                const width = Math.min(ends[0].width, ends[1].width);
                const lanes = Math.max(1, Math.floor(width / 0.65));
                // Stairs drawn as one full flight on both floors swap floors half way along;
                // two half flights that meet at a landing swap there. Pick whichever lines up.
                const mid = (e, u) => ({ x: e.edge.x - e.n[0] * e.depth * u, y: e.edge.y - e.n[1] * e.depth * u });
                const miss = u => { const a = mid(ends[0], u), b = mid(ends[1], u); return hyp(a.x - b.x, a.y - b.y); };
                const part = miss(0.5) < miss(1) - 0.05 ? 0.5 : 1;
                for (const e of ends) e.walk = e.depth * part; // metres walked on this floor's part
                // two flights that do not quite meet: people cross a landing between them, half of it on each floor
                const A = mid(ends[0], part), B = mid(ends[1], part), gap = hyp(B.x - A.x, B.y - A.y), land = kind === 'stairs' && gap > 0.1 && gap < 4.5 ? gap : 0;
                ends.forEach((e, k) => { const s = k ? -1 : 1; e.land = land / 2; e.over = land ? [(B.x - A.x) / gap * s, (B.y - A.y) / gap * s] : [0, 0]; });
                const run = Math.max(1, ends[0].walk + ends[1].walk + land);
                const auto = kind === 'elevator' ? 10 : Math.max(5, run / 0.6);
                this.connectors.push({ id: c.id, kind, name: c.name || kind, src: c, ends, lanes, dir: c.dir || 'both', index: this.connectors.length, appeal: clamp(+c.appeal || 1, 0.25, 4),
                    travel: c.travelSec > 0 ? c.travelSec : auto, capacity: Math.max(1, c.capacity || 8), run, usable: true });
            }
        }

        buildGrids() {
            for (const f of this.floors) {
                const k = 1 / f.ppm, g = f.grid, s = f.src;
                const inside = (o, name, id) => {
                    const x = (o.x + o.w / 2) * k, y = (o.y + o.h / 2) * k;
                    if (x < 0 || y < 0 || x > g.w || y > g.h) this.issue('warn', 'outside-plan', `${name} is outside the plan of "${s.name}".`, f.index, clamp(x, 0, g.w), clamp(y, 0, g.h), id);
                };
                for (const o of s.stations || []) inside(o, `"${o.name || 'Station'}"`, o.id);
                for (const o of s.tables || []) inside(o, 'A table', o.id);
                for (const o of s.restrooms || []) inside(o, `"${o.name || 'Restroom'}"`, o.id);
                for (const c of this.connectors) for (const e of c.src.ends) if (e.floor === f.id) inside(e, `"${c.name}"`, c.id);
                for (const w of s.walls || []) {
                    if (w.kind === 'line') {
                        const half = (w.thick || 12) / 2 * k;
                        for (let i = 1; i < w.pts.length; i++) g.addSeg(w.pts[i - 1].x * k, w.pts[i - 1].y * k, w.pts[i].x * k, w.pts[i].y * k, half);
                    } else g.addBox(boxOf(w, f.ppm));
                }
                for (const st of s.stations || []) g.addBox(boxOf(st, f.ppm), st);
                for (const t of s.tables || []) t.shape === 'round' ? g.addEllipse(boxOf(t, f.ppm), t) : g.addBox(boxOf(t, f.ppm), t);
                for (const r of s.restrooms || []) g.addBox(boxOf(r, f.ppm), r);
                for (const c of this.connectors) for (const e of c.ends) if (e.floor === f.index) g.addBox(e.box);
                f.chairs = [];
                for (const t of s.tables || []) for (const p of chairSpots(t, f.ppm)) f.chairs.push({ ...p, tableId: t.id });
                // chairs drawn back to back: tuck each one in a little
                for (let i = 0; i < f.chairs.length; i++) for (let j = i + 1; j < f.chairs.length; j++) {
                    const a = f.chairs[i], b = f.chairs[j];
                    if (a.tableId === b.tableId || a.tucked || b.tucked || hyp(a.x - b.x, a.y - b.y) > 0.42) continue;
                    for (const c of [a, b]) { c.x += c.fx * 0.13; c.y += c.fy * 0.13; c.tucked = true; }
                }
                g.finish(f.chairs);
                // walking right behind the people at a walk-along counter is nobody's first choice
                f.tracks = new Map();
                for (const st of s.stations || []) if (st.style === 'walkalong') {
                    const t = walkTrack(st, f.ppm, g); f.tracks.set(st, t);
                    if (!t.L) continue;
                    for (let u = 0.35; u < t.L; u += 0.1) for (let v = 0.1; v < 0.98; v += 0.1) {
                        const o = v - t.off, i = g.idx(t.x + t.tx * u - t.fx * o, t.y + t.ty * u - t.fy * o);
                        if (g.cost[i]) g.cost[i] = Math.max(g.cost[i], 3);
                    }
                }
            }
        }

        buildEntrances() {
            this.entrances = []; this.exits = [];
            for (const f of this.floors) {
                const g = f.grid;
                for (const [list, out, what] of [[f.src.entrances, this.entrances, 'Entrance'], [f.src.exits, this.exits, 'Exit']]) {
                    for (const e of list || []) {
                        const x = e.x / f.ppm, y = e.y / f.ppm, p = g.legal(x, y, 2);
                        if (!p) { this.issue('error', 'door-blocked', `${what} "${e.name || ''}" is inside a wall.`, f.index, x, y, e.id); continue; }
                        out.push({ id: e.id, name: e.name || what, floor: f.index, x: p.x, y: p.y, weight: e.weight == null ? 1 : Math.max(0, +e.weight || 0),
                            comp: g.comp[g.nearCell(p.x, p.y, 0.5)] });
                    }
                }
            }
            if (!this.entrances.length) this.issue('error', 'no-entrance', 'There is no usable entrance, so nobody can arrive.', 0);
            if (!this.exits.length && this.entrances.length) {
                this.issue('warn', 'no-exit', 'There is no exit. Students will leave by the entrance.', 0);
                this.exits = this.entrances.map(e => ({ ...e }));
            }
        }

        // Portals are the places you get on or off a connector. All walking between
        // floors is routed through them.
        buildPortals() {
            this.portals = [];
            for (const c of this.connectors) {
                c.portals = c.ends.map((e, k) => {
                    const g = this.floors[e.floor].grid;
                    const want = { x: e.edge.x + e.n[0] * 0.5, y: e.edge.y + e.n[1] * 0.5 };
                    const p = g.legal(want.x, want.y, 0.8);
                    const pt = p || want;
                    const portal = { conn: c, end: k, floor: e.floor, x: pt.x, y: pt.y, ok: !!p, comp: p ? g.comp[g.nearCell(p.x, p.y, 0.5)] : 0, field: null };
                    portal.field = p ? distanceField(g, p.x, p.y) : null;
                    if (!p) this.issue('error', 'connector-blocked', `"${c.name}" is blocked: nobody can stand at its open side.`, e.floor, want.x, want.y, c.id);
                    this.portals.push(portal);
                    return portal;
                });
                c.usable = c.portals.every(p => p.ok);
            }
            // who can be reached from the entrances (component ids per floor)
            this.reach = this.floors.map(() => new Set());
            const q = [];
            const visit = (f, comp) => { if (comp && !this.reach[f].has(comp)) { this.reach[f].add(comp); q.push([f, comp]); } };
            for (const e of this.entrances) visit(e.floor, e.comp);
            while (q.length) {
                const [f, comp] = q.pop();
                for (const p of this.portals) {
                    if (p.floor !== f || p.comp !== comp || !p.conn.usable || !this.linkAllows(p)) continue;
                    const o = p.conn.portals[1 - p.end];
                    visit(o.floor, o.comp);
                }
            }
            this.matrix = [this.portalMatrix(false), this.portalMatrix(true)];
        }
        // Doors, and the places people stand to go through them.
        buildRestrooms() {
            this.restrooms = [];
            for (const f of this.floors) for (const o of f.src.restrooms || []) {
                const g = f.grid, b = boxOf(o, f.ppm), [nx, ny] = SIDES[o.side] || SIDES.s, at = o.doorAt == null ? 0.5 : clamp(+o.doorAt || 0, 0, 1);
                const half = nx ? b.hh : b.hw, t = clamp((at * 2 - 1) * half, -Math.max(0, half - 0.3), Math.max(0, half - 0.3)); // a whole person has to fit through
                const e = nx ? boxPoint(b, nx * b.hw, t) : boxPoint(b, t, ny * b.hh), n = [nx * b.ux - ny * b.uy, nx * b.uy + ny * b.ux];
                const r = { id: o.id, name: o.name || 'Restroom', kind: o.kind === 'men' || o.kind === 'women' ? o.kind : 'all', src: o, floor: f.index, box: b,
                    door: e, n, t: [-n[1], n[0]], stalls: Math.max(0, Math.round(o.stalls == null ? 4 : +o.stalls || 0)), mean: Math.max(1, +o.meanSec || 150), line: new Line(f.index), front: null, comp: 0, ok: false };
                this.restrooms.push(r);
                const want = { x: e.x + n[0] * 0.5, y: e.y + n[1] * 0.5 }, p = g.legal(want.x, want.y, 0.5);
                // the doorway may cut through a thin wall drawn along the edge, but not through anything else
                let clear = !!p;
                if (p) for (let q = 0; q <= 10; q++) { const u = q / 10, ex = e.x + n[0] * 0.22, ey = e.y + n[1] * 0.22; if (g.exact(ex + (p.x - ex) * u, ey + (p.y - ey) * u, o) < 0.1) { clear = false; break; } }
                const comp = clear ? g.comp[g.nearCell(p.x, p.y, 0.5)] : 0;
                r.front = { floor: f.index, x: p ? p.x : want.x, y: p ? p.y : want.y, field: null };
                if (!clear || !this.reach[f.index].has(comp)) {
                    if (this.entrances.length) this.issue('warn', 'restroom-blocked', `Students cannot get to the door of "${r.name}", so nobody will use it.`, f.index, e.x, e.y, o.id);
                    r.line.add(r.front.x, r.front.y);
                    continue;
                }
                r.comp = comp; r.front.field = distanceField(g, p.x, p.y);
                r.ok = this.exits.some(x => this.route(r.front, x, false).cost < Infinity);
                if (o.closed || !r.stalls) this.issue('info', 'restroom-closed', `"${r.name}" is closed.`, f.index, e.x, e.y, o.id);
            }
        }
        linkAllows(p) { const d = p.conn.dir; return d === 'both' || (d === 'up') === (p.end === 0); }
        linkCost(c) { return c.kind === 'elevator' ? (c.travel * 1.5 + 12) * 1.3 : c.travel * 1.3 * 1.15; } // metres-equivalent at 1.3 m/s
        // L[p][q]: cost of taking the connector at portal p and ending up at portal q
        portalMatrix(stepFree) {
            const P = this.portals, n = P.length;
            const D = P.map((p, i) => P.map((q, j) => i === j ? 0 :
                p.floor === q.floor && p.ok && q.ok && p.comp === q.comp ? p.field[this.floors[q.floor].grid.nearCell(q.x, q.y, 0.5)] : Infinity));
            const usable = p => p.conn.usable && this.linkAllows(p) && !(stepFree && p.conn.kind !== 'elevator');
            P.forEach((p, i) => { if (usable(p)) { const j = P.indexOf(p.conn.portals[1 - p.end]); D[i][j] = Math.min(D[i][j], this.linkCost(p.conn)); } });
            for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
                if (D[i][k] + D[k][j] < D[i][j]) D[i][j] = D[i][k] + D[k][j];
            return P.map((p, i) => {
                if (!usable(p)) return null;
                const o = P.indexOf(p.conn.portals[1 - p.end]), base = this.linkCost(p.conn);
                return P.map((q, j) => base + D[o][j]);
            });
        }
        // Cost of getting from a to b, and which portal to head for first (null = just walk).
        // Points are {floor,x,y,field?}; a field makes the answer exact instead of estimated.
        // taste(connector) = how long that way feels to this person, 1 = as long as it is. `keep` =
        // the connector they are already heading for: they only change their mind if it is much worse.
        // The answer's cost is the real one either way.
        route(a, b, stepFree, congestion, taste, keep) {
            const ga = this.floors[a.floor].grid, gb = this.floors[b.floor].grid;
            const ia = ga.nearCell(a.x, a.y, 1.2), ib = gb.nearCell(b.x, b.y, 1.2);
            let cost = Infinity, via = null;
            if (ia < 0 || ib < 0) return { cost, via };
            if (a.floor === b.floor && ga.comp[ia] === gb.comp[ib])
                cost = b.field ? b.field[ia] : a.field ? a.field[ib] : hyp(a.x - b.x, a.y - b.y) * 1.25;
            if (a.floor === b.floor && cost < Infinity) return { cost, via };
            const M = this.matrix[stepFree ? 1 : 0], P = this.portals, ways = taste ? [] : null;
            for (let i = 0; i < P.length; i++) {
                const p = P[i];
                if (!M[i] || p.floor !== a.floor || p.comp !== ga.comp[ia]) continue;
                const start = p.field[ia] + (congestion ? congestion(p) : 0);
                if (start >= cost && !ways) continue;
                let way = Infinity;
                for (let j = 0; j < P.length; j++) {
                    const q = P[j];
                    if (q.floor !== b.floor || !q.ok || q.comp !== gb.comp[ib]) continue;
                    const c = start + M[i][j] + q.field[ib];
                    if (c < way) way = c;
                }
                if (ways && way < Infinity) ways.push([p, way]);
                if (way < cost) { cost = way; via = p; }
            }
            if (ways && ways.length > 1) { // near-ties are a matter of taste, a long way round is not
                const least = cost, kept = keep && ways.find(w => w[0].conn === keep && w[1] <= least * 1.6 + 5);
                if (kept) return { cost: kept[1], via: kept[0] };
                let feels = Infinity;
                for (const [p, c] of ways) { const v = c * taste(p.conn); if (c <= least * 1.4 + 3 && v < feels) { feels = v; via = p; cost = c; } }
            }
            return { cost, via };
        }

        buildStations() {
            this.stations = [];
            for (const f of this.floors) for (const s of f.src.stations || []) {
                const g = f.grid, b = boxOf(s, f.ppm), k = 1 / f.ppm;
                const name = s.name || 'Station';
                const st = { id: s.id, name, kind: s.kind || 'food', src: s, floor: f.index, box: b, color: s.color,
                    menu: s.menu || [], reachable: true, front: null, field: null, line: new Line(f.index), spots: [], comp: 0,
                    style: s.style === 'walkalong' ? 'walkalong' : 'counter', track: null };
                this.stations.push(st);
                let q = (s.queue || []).map(p => ({ x: p.x * k, y: p.y * k }));
                if (!q.length) { const p = boxPoint(b, 0, b.hh + 1.1); q = [p, boxPoint(b, 0, b.hh + 4)]; }
                const front = g.legal(q[0].x, q[0].y, 1.0);
                if (!front || !this.reach[f.index].has(g.comp[g.nearCell(front.x, front.y, 0.5)])) {
                    st.reachable = false;
                    this.issue('error', 'station-unreachable', front ? `Students cannot reach "${name}". Check for walls around it.` : `The front of the line at "${name}" is inside a wall or counter.`, f.index, q[0].x, q[0].y, s.id);
                    st.front = { floor: f.index, x: q[0].x, y: q[0].y, field: null };
                    st.line.add(q[0].x, q[0].y);
                    continue;
                }
                st.comp = g.comp[g.nearCell(front.x, front.y, 0.5)];
                q[0] = front;
                const hit = layLine(st.line, g, q, st.comp);
                if (!st.line.xs.length) st.line.add(front.x, front.y);
                const before = Math.round(st.line.drawn / LINE_GAP);
                if (hit) this.issue('warn', 'queue-blocked', `The line for "${name}" runs into something ${before ? `after ${count(before, 'person', 'people')}` : 'right at the front'}. Past that point it finds its own way.`, f.index, hit.x, hit.y, s.id);
                st.front = { floor: f.index, x: front.x, y: front.y, field: distanceField(g, front.x, front.y) };
                if (st.style === 'walkalong') this.layTrack(st, f); else st.spots = this.serviceSpots(st, s.servers || 1);
                if (st.kind !== 'dish' && !st.menu.length) this.issue('warn', 'no-menu', `"${name}" has an empty menu, so nobody will go there.`, f.index, b.cx, b.cy, s.id);
            }
            for (const c of this.connectors) c.lines = c.ends.map(e => new Line(e.floor));
            for (const f of this.floors) this.layLines(f);
            for (const o of [...this.connectors.flatMap(c => c.lines), ...this.restrooms.map(r => r.line)]) if (o.xs.length) o.settle();
            for (const st of this.stations) {
                if (!st.reachable) continue;
                this.keepClear(st); st.line.settle();
                const cap = st.line.places;
                if (cap < 6) this.issue('warn', 'queue-short', `There is only room for about ${count(cap, 'person', 'people')} in line at "${st.name}".`, st.floor, st.front.x, st.front.y, st.id);
            }
            const open = this.stations.filter(s => s.reachable && !s.src.closed);
            if (!open.some(s => s.kind === 'food' && s.menu.length)) this.issue('error', 'no-food', 'No reachable food station with a menu. Everyone will leave hungry.', 0);
            if (!open.some(s => s.kind === 'dish')) this.issue('warn', 'no-dish', 'There is no dish return. Students will walk out after eating.', 0);
            for (const d of DIETS) {
                if (!open.some(s => s.kind === 'food' && s.menu.some(m => canEat(d, m))))
                    if (open.some(s => s.kind === 'food' && s.menu.length)) this.issue('warn', 'diet-gap', `Nothing on any menu suits ${DIET_LABEL[d].toLowerCase()} students.`, 0);
            }
        }

        // Walk-along counters: check the track, and mark the places along it.
        layTrack(st, f) {
            const g = f.grid, t = { ...f.tracks.get(st.src) }, say = (code, msg, p, level) => this.issue(level || 'warn', code, msg, f.index, p.x, p.y, st.id);
            const end = t.startEnd, other = end === 'left' ? 'right' : 'left', near = p => g.comp[g.nearCell(p.x, p.y, 0.3)];
            if (t.none || near(t) !== st.comp) {
                // nowhere to walk: people take turns at the front of the line
                say('walk-no-room', `There is no room to walk along "${st.name}", so people take turns at the front of the line. Clear about ${feet(1)} of floor in front of it.`, st.front);
                Object.assign(t, { x: st.front.x, y: st.front.y, L: 0, none: false, skip: 0, cut: 0, stuck: true });
            }
            st.track = t;
            const far = trackAt(t, t.L);
            if (t.skip > 0.35) say('walk-start-blocked', `People cannot stand at the ${end} end of "${st.name}", because something is in the way. They start ${feet(t.skip)} further along.`, t);
            if (t.cut > 0.35) say('walk-end-blocked', `Something is in the way along "${st.name}". People leave the counter ${feet(t.cut)} before its ${other} end.`, far);
            // a step past the far end, so that nobody turns round into the next person
            t.past = null;
            for (const [a, o] of [[0.6, 0.2], [0.5, 0.45], [0.45, 0], [0.3, 0.6]]) {
                const p = { x: far.x + t.tx * a - t.fx * o, y: far.y + t.ty * a - t.fy * o };
                if (g.ok(p.x, p.y) && near(p) === st.comp && g.sees(far.x, far.y, p.x, p.y, false)) { t.past = p; break; }
            }
            if (t.L > 1) {
                if (this.deadEnd(st, g, far)) say('walk-dead-end', `The ${other} end of "${st.name}" is a dead end: people who are done have to squeeze back past everyone else. Leave about ${feet(1)} of floor free there.`, far);
                const d = hyp(st.front.x - t.x, st.front.y - t.y);
                if (d > 3) say('walk-line-far', `The line for "${st.name}" begins ${feet(d)} from its ${end} end, where people start. Redraw the line so that it begins just before that end.`, st.front);
            } else if (!t.stuck) say('walk-short', `"${st.name}" is only long enough for ${t.L >= ALONG_GAP ? 'two people' : 'one person'} at a time.`, t, 'info');
            const n = Math.floor(t.L / ALONG_GAP + 1e-6) + 1;
            for (let i = 0; i < n; i++) st.spots.push({ ...trackAt(t, n > 1 ? t.L * i / (n - 1) : t.L / 2), fx: t.fx, fy: t.fy, who: null });
        }
        // Is the far end of a track walled in, except for the way back along it?
        deadEnd(st, g, far) {
            const t = st.track, seen = new Set(), s = g.nearCell(far.x, far.y, 0.4, st.comp); if (s < 0) return false;
            const q = [s]; seen.add(s);
            while (q.length) {
                const i = q.pop(), x = g.cx(i) - t.x, y = g.cy(i) - t.y;
                if (seen.size > 700) return false; // plenty of floor
                const u = x * t.tx + y * t.ty, v = -(x * t.fx + y * t.fy); // along the track, and away from the counter
                if (u < t.L - 0.7 && u > 0 && v > 0.55) return false; // room to walk back behind them
                const c = i % g.cols;
                for (const j of [c > 0 ? i - 1 : -1, c < g.cols - 1 ? i + 1 : -1, i - g.cols, i + g.cols]) {
                    if (j < 0 || j >= g.n || !g.cost[j] || seen.has(j)) continue;
                    const a = (g.cx(j) - t.x) * t.tx + (g.cy(j) - t.y) * t.ty, b = -((g.cx(j) - t.x) * t.fx + (g.cy(j) - t.y) * t.fy);
                    if (a > 0 && a < t.L - 0.7 && Math.abs(b) <= 0.55) continue;
                    seen.add(j); q.push(j);
                }
            }
            return true;
        }

        // Let every line on a floor grow, and remember which cells belong to lines.
        layLines(f) {
            const g = f.grid, { cols, rows } = g, near = new Float32Array(g.n), mine = this.stations.filter(s => s.floor === f.index && s.reachable);
            const paint = (A, x, y, r, w) => {
                const c0 = Math.max(0, Math.floor((x - r) / CELL)), c1 = Math.min(cols - 1, Math.floor((x + r) / CELL));
                const r0 = Math.max(0, Math.floor((y - r) / CELL)), r1 = Math.min(rows - 1, Math.floor((y + r) / CELL));
                for (let rr = r0; rr <= r1; rr++) for (let c = c0; c <= c1; c++) { const d = hyp((c + 0.5) * CELL - x, (rr + 0.5) * CELL - y); if (d < r) A[rr * cols + c] = Math.max(A[rr * cols + c], w); }
            };
            // walkways: the shortest ways from the doors and stairs to each line and on to the
            // dish return. The more of them share a stretch, the more it has to stay open.
            const doors = [...this.entrances, ...this.exits, ...this.portals].filter(d => d.floor === f.index && d.comp);
            const starts = doors.concat(mine.filter(s => s.kind !== 'dish').map(s => s.front)), use = new Float32Array(g.n);
            const wcs = this.restrooms.filter(r => r.floor === f.index && r.comp);
            for (const st of mine.concat(wcs)) for (const d of starts) {
                if (d === st.front || (st.kind !== 'dish' && !doors.includes(d))) continue;
                let i = g.nearCell(d.x, d.y, 1, st.comp); const F = st.front.field;
                for (let guard = 0; i >= 0 && F[i] > 1 && guard < 2000; guard++) {
                    use[i]++;
                    const c = i % cols; let b = i;
                    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const j = i + dr * cols + dc; if (c + dc >= 0 && c + dc < cols && j >= 0 && j < g.n && F[j] < F[b]) b = j; }
                    if (b === i) break; i = b;
                }
            }
            for (let i = 0; i < g.n; i++) if (use[i]) { // in a corridor the whole width counts
                const c = i % cols, r = (i / cols) | 0, w = g.span(c, r, 3);
                paint(near, g.cx(i), g.cy(i), w < Infinity ? w / 2 + 0.3 : 0.6, Math.min(10, (w < Infinity ? 1 : 0.5) + use[i] * 0.3));
            }
            // between chairs there is no room to line up, and doorways must stay open
            for (const p of f.chairs) paint(near, p.x, p.y, 0.75, 1.5);
            for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const i = r * cols + c; if (g.cost[i] && g.pinch(c, r)) paint(near, g.cx(i), g.cy(i), 0.5, 5); }
            for (const d of doors) paint(near, d.x, d.y, 1.4, 4);
            for (const r of wcs) paint(near, r.front.x, r.front.y, 0.8, 30);
            for (const s of mine) { // never between a counter and its customers
                const b = s.box, R = Math.max(b.hw, b.hh) + 1.2;
                for (let r = Math.max(0, Math.floor((b.cy - R) / CELL)); r < Math.min(rows, (b.cy + R) / CELL); r++) for (let c = Math.max(0, Math.floor((b.cx - R) / CELL)); c < Math.min(cols, (b.cx + R) / CELL); c++)
                    if (sdBox(b, (c + 0.5) * CELL, (r + 0.5) * CELL) < 0.95) near[r * cols + c] = Math.max(near[r * cols + c], 60);
                for (const p of s.spots) paint(near, p.x, p.y, 0.8, 80);
            }
            const lines = mine.map(s => ({ line: s.line, comp: s.comp }));
            // the head of a line waits beside a door so that people can get out
            const beside = (edge, n, t, p) => {
                let best = null, bc = -1;
                for (const side of [1, -1]) for (const off of [0.85, 0.6]) {
                    const x = edge.x + n[0] * 0.55 + t[0] * off * side, y = edge.y + n[1] * 0.55 + t[1] * off * side;
                    const v = g.clr(x, y); if (v >= 0.27 && g.comp[g.idx(x, y)] === p.comp && v + off > bc + 0.05) { bc = v + off; best = { x, y }; }
                }
                return best || p;
            };
            for (const c of this.connectors) c.ends.forEach((e, k) => {
                if (e.floor !== f.index) return;
                const p = c.portals[k], line = c.lines[k];
                if (c.kind !== 'elevator' || !p.ok) { line.add(p.x, p.y); return; }
                const h = beside(e.edge, e.n, e.t, p);
                line.add(h.x, h.y);
                lines.push({ line, comp: p.comp, short: 12 });
            });
            for (const r of wcs) { const h = beside(r.door, r.n, r.t, { x: r.front.x, y: r.front.y, comp: r.comp }); r.line.add(h.x, h.y); lines.push({ line: r.line, comp: r.comp, short: 12 }); }
            // stay off the lines other stations have drawn. Per cell: the strongest claim, whose it is,
            // and the strongest claim of anybody else.
            const top = new Float32Array(g.n), owner = new Int16Array(g.n).fill(-1), rest = new Float32Array(g.n);
            const claim = (k, x, y, R, w) => {
                const c0 = Math.max(0, Math.floor((x - R) / CELL)), c1 = Math.min(cols - 1, Math.floor((x + R) / CELL)), r1 = Math.min(rows - 1, Math.floor((y + R) / CELL));
                for (let r = Math.max(0, Math.floor((y - R) / CELL)); r <= r1; r++) for (let c = c0; c <= c1; c++) {
                    const dx = (c + 0.5) * CELL - x, dy = (r + 0.5) * CELL - y; if (dx * dx + dy * dy >= R * R) continue;
                    const i = r * cols + c;
                    if (owner[i] === k) { if (w > top[i]) top[i] = w; } else if (w > top[i]) { rest[i] = top[i]; top[i] = w; owner[i] = k; } else if (w > rest[i]) rest[i] = w;
                }
            };
            const claimLine = (k, l, from) => { for (let i = from; i < l.xs.length; i += 3) { claim(k, l.xs[i], l.ys[i], 0.95, 4); claim(k, l.xs[i], l.ys[i], 0.62, 40); } };
            lines.forEach((o, k) => claimLine(k, o.line, 0));
            lines.forEach((o, k) => {
                const n0 = o.line.xs.length;
                growLine(o.line, g, i => Math.max(near[i], owner[i] === k ? rest[i] : top[i]), o.comp, o.short);
                claimLine(k, o.line, n0);
            });
            // which line (and how far along it) each cell belongs to
            f.lines = lines.map(o => o.line); f.lineAt = new Int32Array(g.n).fill(-1);
            f.lines.forEach((l, k) => { for (let i = l.xs.length - 1; i >= 0; i--) f.lineAt[g.idx(l.xs[i], l.ys[i])] = k * 1024 + i; });
            // places to stay out of when just standing around
            f.busy = new Float32Array(g.n);
            for (const l of f.lines) for (let i = 0; i < Math.min(l.xs.length, 100); i += 3) paint(f.busy, l.xs[i], l.ys[i], 0.7, 1);
            for (const s of mine) for (const p of s.spots) paint(f.busy, p.x, p.y, 0.8, 1);
            for (const d of doors) paint(f.busy, d.x, d.y, 1.2, 1);
            for (const r of wcs) paint(f.busy, r.front.x, r.front.y, 1, 1);
        }
        // Nobody in a line may stand on top of someone being served, and where a line
        // crosses an older one it leaves the crossing open.
        keepClear(st) {
            const l = st.line, mine = this.stations.filter(o => o.floor === st.floor && o.reachable), older = mine.slice(0, mine.indexOf(st)).map(o => o.line);
            const served = i => mine.some(o => o.spots.some(p => hyp(p.x - l.xs[i], p.y - l.ys[i]) < 0.42));
            const crosses = i => older.some(o => {
                for (let k = 0; k < o.xs.length; k += 2) { const dx = o.xs[k] - l.xs[i], dy = o.ys[k] - l.ys[i]; if (dx * dx + dy * dy < 0.25) return true; }
                return false;
            });
            l.keep = [];
            const N = l.xs.length - 1;
            for (let i = 0; i < N; i++) if (served(i)) { const z = [i * LSTEP - 0.01, 0]; while (i < N && served(i)) i++; z[1] = i * LSTEP; l.keep.push(z); }
            for (let i = 0; i < N; i++) if (crosses(i)) {
                const from = i; while (i < N && crosses(i)) i++;
                if ((i - from) * LSTEP < 2.5) l.keep.push([from * LSTEP - 0.01, i * LSTEP]);
                else if (from * LSTEP > Math.max(5, l.drawn)) { l.xs.length = l.ys.length = from; return; } // no room of its own from here on
            }
        }

        // Where people stand while being served: spread along the counter edge that
        // faces the front of the line.
        serviceSpots(st, servers) {
            const b = st.box, g = this.floors[st.floor].grid, fr = st.front;
            const dx = fr.x - b.cx, dy = fr.y - b.cy;
            const lx = dx * b.ux + dy * b.uy, ly = -dx * b.uy + dy * b.ux;
            const over = [[ly - b.hh, 's'], [-ly - b.hh, 'n'], [lx - b.hw, 'e'], [-lx - b.hw, 'w']].sort((a, c) => c[0] - a[0])[0][1];
            const [nx, ny] = SIDES[over], len = nx ? b.hh * 2 : b.hw * 2;
            const n = Math.max(1, Math.round(servers)), fit = Math.max(1, Math.floor((len + 0.5) / 0.55));
            const m = Math.min(n, fit), spots = [];
            const span = Math.max(len, (m - 1) * 0.55 + 0.01) ;
            for (let i = 0; i < m; i++) {
                // a single server stands where the line ends; several spread out along the counter
                const t = m === 1 ? clamp(nx ? ly : lx, -Math.max(0, len / 2 - 0.3), Math.max(0, len / 2 - 0.3)) : ((i + 0.5) / m - 0.5) * span;
                const c = nx ? boxPoint(b, nx * (b.hw + 0.42), t) : boxPoint(b, t, ny * (b.hh + 0.42));
                const p = g.legal(c.x, c.y, 1.0, st.comp);
                if (!p || spots.some(s => hyp(s.x - p.x, s.y - p.y) < 0.4)) continue;
                spots.push({ x: p.x, y: p.y, fx: -(nx * b.ux - ny * b.uy), fy: -(nx * b.uy + ny * b.ux), who: null });
            }
            if (!spots.length) spots.push({ x: fr.x, y: fr.y, fx: -dx, fy: -dy, who: null });
            if (spots.length < n && !st.warnedSpots) {
                st.warnedSpots = true;
                this.issue('warn', 'servers-dont-fit', `Only ${spots.length} of ${n} servers ${spots.length === 1 ? 'fits' : 'fit'} along the counter at "${st.name}".`, st.floor, b.cx, b.cy, st.id);
            }
            return spots;
        }

        buildSeats() {
            this.seats = []; this.tables = [];
            for (const f of this.floors) {
                const g = f.grid, lost = [];
                for (const t of f.src.tables || []) {
                    const b = boxOf(t, f.ppm), tab = { id: t.id, floor: f.index, x: b.cx, y: b.cy, seats: [], probe: null };
                    for (const p of f.chairs.filter(c => c.tableId === t.id)) {
                        const seat = { id: this.seats.length, floor: f.index, x: p.x, y: p.y, fx: p.fx, fy: p.fy, table: tab, who: null, slide: null, tuck: 0, blocks: [] };
                        // a chair may be nudged a little so it is not inside a wall
                        const j = g.nearCell(p.x, p.y, 0.45), q = g.ok(p.x, p.y) ? p : j >= 0 ? { x: g.cx(j), y: g.cy(j) } : null;
                        if (q && j >= 0 && this.reach[f.index].has(g.comp[j]) && (q === p || this.atTable(g, q.x, q.y, seat, t))) { seat.x = q.x; seat.y = q.y; }
                        else if (!this.slideIn(f, seat, t)) { lost.push(p); continue; }
                        if (tab.seats.some(s => hyp(s.x - seat.x, s.y - seat.y) < 0.4)) { lost.push(p); continue; }
                        tab.seats.push(seat); this.seats.push(seat);
                    }
                    if (!tab.seats.length) continue;
                    const s = tab.seats.find(o => !o.slide) || tab.seats[0];
                    tab.probe = s.slide ? { floor: f.index, x: s.slide.xs[0], y: s.slide.ys[0] } : { floor: f.index, x: s.x, y: s.y };
                    this.tables.push(tab);
                }
                // who sits in the way of whom
                for (const s of this.seats) if (s.slide && s.floor === f.index) {
                    const l = s.slide, n = l.xs.length;
                    for (const o of this.seats) {
                        if (o === s || o.floor !== s.floor || Math.abs(o.x - s.x) > SLIDE_MAX || Math.abs(o.y - s.y) > SLIDE_MAX) continue;
                        for (let i = 0; i < n; i++) if (hyp(l.xs[i] - o.x, l.ys[i] - o.y) < 0.36) { l.past.push(o); o.blocks.push(s); o.tuck = -1; break; }
                    }
                }
                for (const s of this.seats) if (s.tuck < 0) { // how far they can lean in to let someone by
                    s.tuck = 0;
                    while (s.tuck < 0.16 && g.exact(s.x + s.fx * (s.tuck + 0.02), s.y + s.fy * (s.tuck + 0.02)) >= BODY) s.tuck += 0.02;
                }
                if (lost.length) this.issue(lost.length > f.chairs.length * 0.1 ? 'warn' : 'info', 'seats-lost', `${lost.length} of ${count(f.chairs.length, 'chair', 'chairs')} on "${f.src.name}" cannot be reached (against a wall, or boxed in), so nobody will sit there.`, f.index, lost[0].x, lost[0].y);
            }
            if (!this.seats.length) this.issue('error', 'no-seats', 'There is nowhere to sit.', 0);
        }
        // A chair with no walkable floor beside it: find a way to shuffle in sideways, past other
        // chairs, from floor that can be reached. Works with exact distances: the middle of the body
        // stays BODY away from every table, wall and counter, all the way. False if there is none.
        slideIn(f, seat, table) {
            const g = f.grid, H = 0.05, ok = this.reach[f.index], chairs = f.chairs;
            if (!ok.size) return false;
            if (!f.cut) { // whole rooms that are cut off are no place to squeeze through (index = component)
                const size = new Int32Array(g.n + 1); for (let i = 0; i < g.n; i++) size[g.comp[i]]++;
                f.cut = c => c > 0 && size[c] > 400 && !ok.has(c); f.hopeless = new Set();
            }
            if (!f.fine) { f.fineCols = Math.ceil(g.w / H) + 1; f.fine = new Float32Array(f.fineCols * (Math.ceil(g.h / H) + 1)).fill(-2); }
            const cols = f.fineCols, rows = f.fine.length / cols, clr = i => { let v = f.fine[i]; if (v < -1) v = f.fine[i] = g.exact((i % cols) * H, ((i / cols) | 0) * H); return v; };
            if (g.exact(seat.x, seat.y) < BODY) { // drawn a little too close to something: tuck it in or shift it
                let best = null, bd = 0.32;
                for (let dy = -0.3; dy <= 0.301; dy += 0.05) for (let dx = -0.3; dx <= 0.301; dx += 0.05) {
                    const d = hyp(dx, dy), x = seat.x + dx, y = seat.y + dy;
                    if (d < bd && g.exact(x, y) >= BODY && this.atTable(g, x, y, seat, table)) { bd = d; best = { x, y }; }
                }
                if (!best) return false;
                seat.x = best.x; seat.y = best.y;
            }
            const cost = i => { // keep to the middle of the gap, and behind other chairs where there is room
                const x = (i % cols) * H, y = ((i / cols) | 0) * H; let w = 1 + Math.max(0, 0.32 - clr(i)) * 4;
                for (const c of f.chairNear(x, y)) if (hyp(c.x - x, c.y - y) < 0.3 && hyp(c.x - seat.x, c.y - seat.y) > 0.3) { w += 1; break; }
                return w;
            };
            if (!f.chairNear) {
                const m = new Map(), key = (c, r) => r * 4096 + c;
                for (const c of chairs) for (let r = Math.floor(c.y - 0.3); r <= Math.floor(c.y + 0.3); r++) for (let q = Math.floor(c.x - 0.3); q <= Math.floor(c.x + 0.3); q++) { const k = key(q, r); if (!m.has(k)) m.set(k, []); m.get(k).push(c); }
                f.chairNear = (x, y) => m.get(key(Math.floor(x), Math.floor(y))) || [];
            }
            const G = new Map(), came = new Map(), s = Math.round(seat.y / H) * cols + Math.round(seat.x / H);
            if (clr(s) < BODY - 0.03 || f.hopeless.has(s)) return false;
            Search.hn = 0; G.set(s, 0); came.set(s, -1); Search.push(0, s);
            // it starts in the middle of a cell, so that there is no doubt about which floor it is on
            const open = (x0, y0, x1, y1) => { for (let k = 0; k <= 4; k++) if (g.exact(x0 + (x1 - x0) * k / 4, y0 + (y1 - y0) * k / 4) < BODY) return false; return true; };
            let end = -1, foot = null, all = true;
            while (Search.hn) {
                const k = Search.hf[0], i = Search.pop(), gi = G.get(i); if (k > gi + 1e-3) continue;
                if (k > SLIDE_MAX * 2.2) { all = false; break; }
                const c = i % cols, r = (i / cols) | 0, n = g.idx(c * H, r * H);
                if (f.cut(g.comp[n])) continue;
                if (g.cost[n] && ok.has(g.comp[n]) && g.ok(g.cx(n), g.cy(n)) && open(c * H, r * H, g.cx(n), g.cy(n))) { end = i; foot = { x: g.cx(n), y: g.cy(n), g: k + 1 }; break; }
                for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
                    if ((!dr && !dc) || c + dc < 0 || r + dr < 0 || c + dc >= cols || r + dr >= rows) continue;
                    const j = i + dr * cols + dc; if (clr(j) < BODY) continue;
                    const v = gi + (dr && dc ? H * 1.4142 : H) * cost(j), o = G.get(j);
                    if (o === undefined || v < o - 1e-5) { G.set(j, v); came.set(j, i); Search.push(v, j); }
                }
            }
            if (end < 0) { if (all) for (const i of G.keys()) f.hopeless.add(i); return false; }
            const P = []; for (let i = end; i !== -1; i = came.get(i)) P.push({ x: (i % cols) * H, y: ((i / cols) | 0) * H, g: G.get(i) });
            P[P.length - 1] = { x: seat.x, y: seat.y, g: 0 }; if (hyp(foot.x - P[0].x, foot.y - P[0].y) > 0.01) P.unshift(foot);
            // straighten it wherever that is no worse, then lay it out in even steps
            const line = { xs: [P[0].x], ys: [P[0].y], past: [], len: 0, access: null };
            for (let a = 0; a < P.length - 1;) {
                let z = a + 1;
                for (let q = P.length - 1; q > z; q--) {
                    const L = hyp(P[q].x - P[a].x, P[q].y - P[a].y), n = Math.ceil(L / 0.04); let w = 0, good = true;
                    for (let k = 1; k <= n && good; k++) { const x = P[a].x + (P[q].x - P[a].x) * k / n, y = P[a].y + (P[q].y - P[a].y) * k / n; if (g.exact(x, y) < BODY) good = false; else w += L / n * cost(Math.round(y / H) * cols + Math.round(x / H)); }
                    if (good && w <= (P[a].g - P[q].g) * 1.03 + 0.02) { z = q; break; }
                }
                const L = hyp(P[z].x - P[a].x, P[z].y - P[a].y), n = Math.max(1, Math.round(L / H));
                for (let k = 1; k <= n; k++) { line.xs.push(P[a].x + (P[z].x - P[a].x) * k / n); line.ys.push(P[a].y + (P[z].y - P[a].y) * k / n); }
                line.len += L; a = z;
            }
            if (line.len > SLIDE_MAX) return false;
            line.step = line.len / (line.xs.length - 1) || H;
            seat.slide = line;
            return true;
        }
        // is (x, y) at the table's edge with nothing in between?
        atTable(g, x, y, seat, table) {
            for (let d = 0; d < 0.65; d += 0.04) { const px = x + seat.fx * d, py = y + seat.fy * d; if (g.exact(px, py) < 0.03) return g.exact(px, py, table) > 0.03; }
            return false;
        }

        checkConnectors() {
            this.floors.forEach(f => {
                const has = (f.src.stations || []).length || (f.src.tables || []).length;
                if (has && !this.reach[f.index].size) this.issue('error', 'floor-cut-off', `"${f.src.name}" cannot be reached. Add stairs or an elevator from another floor.`, f.index);
            });
            // anywhere you can get to, you must be able to leave from
            const known = new Map(), exitOk = (floor, x, y) => { // the same for a whole connected area
                const g = this.floors[floor].grid, k = floor + ':' + g.comp[Math.max(0, g.nearCell(x, y, 1.2))];
                if (!known.has(k)) known.set(k, this.exits.some(e => this.route({ floor, x, y }, e, false).cost < Infinity));
                return known.get(k);
            };
            const cut = this.seats.find(s => s.slide ? !exitOk(s.floor, s.slide.xs[0], s.slide.ys[0]) : !exitOk(s.floor, s.x, s.y));
            if (cut) this.issue('error', 'no-way-out', 'Students could get to some seats but not back to an exit. Check for one-way stairs.', cut.floor, cut.x, cut.y);
        }
    }

    // =====================================================================
    // Simulation
    // =====================================================================
    class Sim {
        constructor(layout, settings, opts) {
            opts = opts || {};
            this.world = new World(layout);
            this.layout = layout;
            this.settings = Object.assign({}, DEFAULT_SETTINGS, settings);
            this.seed = opts.seed == null ? 1 : opts.seed;
            this.due = null; this.owed = 0; this.replans = 0; // arrivals
            this.time = 0; this.done = false; this.stepNo = 0;
            this.agents = []; this.nextId = 1; this.pending = [];
            this.issues = this.world.issues;
            this.seats = this.world.seats; this.tables = this.world.tables;
            this.stations = this.world.stations.map(s => Object.assign(s, {
                servers: Math.max(1, Math.round(s.src.servers || 1)), open: !s.src.closed && s.reachable,
                served: 0, waits: [], maxLine: 0, busyT: 0, openT: 0, balked: 0, gaveUp: 0, lineT: 0, coming: 0, bins: [], extra: [],
                walkers: [], pace: null, paceFor: ''
            }));
            for (const s of this.stations) if (s.track) s.servers = s.spots.length;
            this.restrooms = this.world.restrooms.map(r => Object.assign(r, { open: r.ok && r.stalls > 0 && !r.src.closed, inside: [], passing: null, used: 0, waits: [], maxLine: 0, gaveUp: 0 }));
            this.sliders = this.world.floors.map(() => []); // people shuffling along a row of chairs
            this.connectors = this.world.connectors;
            for (const c of this.connectors) {
                Object.assign(c, { up: 0, down: 0, asked: [-99, -99], run1: 0, inRow: 0, waits: [], delay: 0, lastIn: new Float64Array(c.lanes).fill(-99),
                    laneQ: Array.from({ length: c.lanes }, () => []) });
                if (c.kind === 'elevator') c.car = { at: 0, phase: 'open', timer: 0, riders: [], boarding: 0 };
            }
            this.stats = {
                entered: 0, left: 0, fed: 0, hungry: 0, hungryWhy: {}, seatWaiters: 0, seatWaitT: 0, toGo: 0,
                visits: [], waitPer: [], walkPer: [], peakInside: 0, peakSeated: 0, peakAt: 0, forced: 0,
                dietServed: {}, dietHungry: {}, dietWait: {}
            };
            for (const d of DIETS) { this.stats.dietServed[d] = 0; this.stats.dietHungry[d] = 0; this.stats.dietWait[d] = []; }
            this.series = []; this.nextSample = 0; this.satOn = this.world.floors.map(() => 0);
            this.thoughts = new Map();
            this.heats = this.world.floors.map(f => {
                const cols = Math.ceil(f.grid.w / HEAT_CELL), rows = Math.ceil(f.grid.h / HEAT_CELL);
                return { cols, rows, cell: HEAT_CELL, crowd: new Float32Array(cols * rows), slow: new Float32Array(cols * rows), traffic: new Float32Array(cols * rows) };
            });
            this.hash = this.world.floors.map(f => {
                const cols = Math.ceil(f.grid.w / 1.25) + 1, rows = Math.ceil(f.grid.h / 1.25) + 1;
                return { cols, rows, head: new Int32Array(cols * rows).fill(-1), used: [] };
            });
            this.nextIdx = new Int32Array(1024);
            this.crowdAt = 0;
            const mix = this.partyMix();
            this.avgParty = mix.reduce((a, [n, p]) => a + n * p, 0);
        }

        // ---------- arrivals ----------
        partyMix() {
            const g = clamp(this.settings.pGroup, 0, 1);
            return [[1, 1 - g], [2, g * 0.5], [3, g * 0.28], [4, g * 0.22]];
        }
        rateAt(t) { // students per minute
            const s = this.settings;
            return t < s.durationMin * 60 ? Math.max(0, +s.arrivalRates[Math.floor(t / 60 / s.binMin)] || 0) : 0;
        }
        // The arrivals chart is a head count, not a guess: every stretch of the chart brings as many
        // students as it says (groups can shift one or two to the next stretch, never in total). Who
        // comes together and at what moment is up to the seed, whatever the step size.
        planArrivals(from) {
            const s = this.settings, bin = s.binMin * 60, end = s.durationMin * 60, k = Math.floor(from / bin + 1e-9), to = Math.min((k + 1) * bin, end);
            const rate = this.rateAt(from), more = to < end - 1e-6 && this.rateAt(to + 1e-3) > 0, R = makeRng(mixSeed(mixSeed(this.seed, 77), k * 97 + this.replans)), mix = this.partyMix();
            const owed = this.owed + rate * (to - from) / 60, sizes = [];
            let left = rate > 0 ? Math.round(owed) : 0; this.owed = owed;
            while (left > 0) {
                let size = R.weighted(mix, m => m[1])[0];
                if (size > left) { if (!more) size = left; else if (size - left > left) break; } // whichever comes closer
                sizes.push(size); left -= size; this.owed -= size;
            }
            // somewhere in the stretch, each group on its own
            const at = sizes.map(() => from + R() * (to - from)).sort((p, q) => p - q);
            this.due = { from, to, rate, bin, end, groups: sizes.map((size, i) => ({ at: at[i], size, door: R.weighted(this.world.entrances, d => d.weight) || this.world.entrances[0], gaps: Array.from({ length: size }, () => R.range(0.5, 1.1)) })) };
        }
        arrive(dt) {
            const s = this.settings;
            if (this.world.entrances.length) {
                let p = this.due;
                if (p && this.time < p.to && (p.rate !== this.rateAt(this.time) || p.bin !== s.binMin * 60 || p.end !== s.durationMin * 60)) { // the chart was changed while running
                    for (const g of p.groups) this.owed += g.size;
                    this.owed -= p.rate * (p.to - this.time) / 60; this.replans++; this.planArrivals(this.time); p = this.due;
                }
                for (;;) {
                    while (p && p.groups.length && p.groups[0].at <= this.time) {
                        const g = p.groups.shift(), party = { size: g.size, members: [], table: null, home: null };
                        let at = g.at;
                        for (let i = 0; i < g.size; i++) { this.pending.push({ at, door: g.door, party }); at += g.gaps[i]; }
                    }
                    const from = p ? p.to : 0;
                    if (from > this.time || from >= s.durationMin * 60 - 1e-6) break;
                    this.planArrivals(p && from < this.time - s.binMin * 60 ? this.time : from); p = this.due;
                }
            }
            for (let i = 0; i < this.pending.length;) {
                const p = this.pending[i];
                if (p.at <= this.time && this.doorClear(p.door)) { this.spawn(p.door, p.party); this.pending.splice(i, 1); } else i++;
            }
        }
        doorClear(door) {
            for (const a of this.agents) if (a.floor === door.floor && a.mode === 'walk' && hyp(a.x - door.x, a.y - door.y) < 0.4) return false;
            return true;
        }
        spawn(door, party) {
            const id = this.nextId++, set = this.settings, rng = makeRng(mixSeed(this.seed, id * 31 + 5));
            const g = this.world.floors[door.floor].grid;
            let p = { x: door.x, y: door.y };
            const j = { x: door.x + rng.range(-0.3, 0.3), y: door.y + rng.range(-0.3, 0.3) };
            if (g.ok(j.x, j.y) && g.comp[g.idx(j.x, j.y)] === door.comp) p = j;
            const patience = clamp(rng.gauss(set.patienceMin, set.patienceMin * 0.35), set.patienceMin * 0.3, set.patienceMin * 2.2) * 60;
            const lo = Math.min(set.eatMinMin, set.eatMaxMin), hi = Math.max(set.eatMinMin, set.eatMaxMin);
            const a = {
                id, rng, floor: door.floor, x: p.x, y: p.y, vx: 0, vy: 0, hx: 0, hy: 1,
                diet: rng.weighted(DIETS, d => +set.dietMix[d] || 0) || 'omnivore',
                decisive: rng() < set.pDecisive, stepFree: rng() < set.pStepFree,
                speed: clamp(rng.gauss(set.walkSpeed, 0.17), 0.6, 2.1),
                patience, eatT: rng.range(lo, hi) * 60, lat: rng.range(-0.32, 0.32), gap: rng.range(0.55, 0.7),
                react: rng.range(0.12, 0.35), taste: {}, party, seat: null,
                state: 'deciding', mode: 'walk', dest: null, path: null, via: null, timer: rng.range(0.3, 1.5), next: null,
                stn: null, spot: null, line: null, lineS: 0, lineMove: false, joinT: 0, waited: 0, checkT: 0,
                slowT: 0, repathT: 0, seeT: 0, squeeze: 1, browse: null, saw: false, balks: 0, turned: false, hops: 0, seekT: 0, doneT: 0, from: null, avoid: new Set(),
                item: null, ate: false, course: 'meal', rounds: 0, wantsDrink: false, seatWaitT: 0,
                inT: this.time, waitT: 0, walkT: 0, ride: null, log: [], thoughts: [],
                // declared up front so every agent has the same shape (much faster)
                lost: false, lane: 0, boardT: 0, lineLag: 0, lineOff: 0, hold: 0, cell: -1, tail: null, moaned: false, seated: false, hungryWhy: null,
                along: null, past: null, pastT: 0, slide: null, lean: 0, up: false, wc: '', wcKind: 'all', room: null, wcNext: '', ateAt: null, way: null, likes: null
            };
            // drawn from numbers of their own, so that restrooms do not change anything else about the day
            const own = makeRng(mixSeed(this.seed, id * 31 + 7)); a.wcKind = own() < 0.5 ? 'men' : 'women';
            if (own() < (set.pRestroom == null ? 0 : +set.pRestroom || 0)) { const u = own(); a.wc = u < 0.2 ? 'first' : u < 0.65 ? 'dishes' : 'leave'; }
            for (const s of this.stations) a.taste[s.id] = rng.range(0.15, 1);
            party.members.push(a);
            this.agents.push(a);
            this.stats.entered++;
            this.note(a, 'Walked in' + (party.size > 1 ? ` with ${party.size - 1} friend${party.size > 2 ? 's' : ''}` : ''));
        }

        note(a, text) { a.log.push({ t: this.time, text }); if (a.log.length > 40) a.log.shift(); }
        think(a, key, text, tone) {
            a.thoughts.push({ t: this.time, text, tone }); if (a.thoughts.length > 6) a.thoughts.shift();
            const e = this.thoughts.get(key) || { key, text, tone, n: 0, last: 0 };
            e.n++; e.last = this.time; e.text = text; this.thoughts.set(key, e);
        }

        // ---------- main step ----------
        step(dt) {
            if (this.done) return;
            this.stepNo++;
            this.arrive(dt);
            this.updateCrowd();
            this.rebuildHash();
            for (const a of this.agents) this.updateAgent(a, dt);
            this.noteCrossings();
            for (const s of this.stations) this.updateStation(s, dt);
            for (const c of this.connectors) this.updateConnector(c, dt);
            for (const r of this.restrooms) this.updateRestroom(r, dt);
            this.separate();
            this.record(dt);
            let w = 0;
            for (const a of this.agents) if (a.state !== 'gone') this.agents[w++] = a;
            this.agents.length = w;
            this.time += dt;
            const over = this.time - this.settings.durationMin * 60;
            if (over >= 0 && !this.agents.length && !this.pending.length) this.done = true;
            else if (over > 90 * 60) { this.stats.forced = this.agents.length; this.done = true; }
        }

        get inside() { return this.agents.length; }
        clock() {
            const m = /^(\d{1,2}):(\d{2})/.exec(this.settings.openTime || '') || [0, 11, 0];
            return +m[1] * 60 + +m[2] + this.time / 60; // minutes since midnight
        }

        rebuildHash() {
            for (const h of this.hash) { for (const i of h.used) h.head[i] = -1; h.used.length = 0; }
            if (this.nextIdx.length < this.agents.length) this.nextIdx = new Int32Array(this.agents.length * 2);
            for (let i = 0; i < this.agents.length; i++) {
                const a = this.agents[i];
                if (a.state === 'eating' || a.state === 'lingering' || a.mode === 'ride' || a.mode === 'inside' || a.state === 'gone') continue;
                const h = this.hash[a.floor], k = Math.floor(a.y / 1.25) * h.cols + Math.floor(a.x / 1.25);
                if (h.head[k] < 0) h.used.push(k);
                this.nextIdx[i] = h.head[k]; h.head[k] = i;
            }
        }
        near(a, r, out) {
            out.length = 0;
            const h = this.hash[a.floor];
            const c0 = Math.max(0, Math.floor((a.x - r) / 1.25)), c1 = Math.min(h.cols - 1, Math.floor((a.x + r) / 1.25));
            const r0 = Math.max(0, Math.floor((a.y - r) / 1.25)), r1 = Math.min(h.rows - 1, Math.floor((a.y + r) / 1.25));
            for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++)
                for (let i = h.head[y * h.cols + x]; i >= 0; i = this.nextIdx[i]) {
                    const o = this.agents[i];
                    if (o !== a && o.floor === a.floor && o.mode !== 'ride') { const dx = o.x - a.x, dy = o.y - a.y; if (dx * dx + dy * dy < r * r) out.push(o); }
                }
            return out;
        }

        // lines remember where other people walk through them
        noteCrossings() {
            for (const a of this.agents) {
                if (a.mode !== 'walk' || a.state === 'eating' || a.state === 'lingering' || a.state === 'serving' || (a.vx === 0 && a.vy === 0)) continue;
                const f = this.world.floors[a.floor], i = f.grid.idx(a.x, a.y);
                if (i === a.cell) continue;
                a.cell = i;
                const v = f.lineAt[i]; if (v < 0) continue;
                const l = f.lines[v >> 10], s = (v & 1023) * LSTEP;
                if (!l.members.length || s > l.members[l.members.length - 1].lineS || s < 1.5) continue;
                const p = l.at(s - 0.3), q = l.at(s + 0.3), sp = hyp(a.vx, a.vy) || 1, d = hyp(q.x - p.x, q.y - p.y) || 1;
                if (Math.abs((q.x - p.x) * a.vx + (q.y - p.y) * a.vy) / sp / d < 0.8) l.crossed(s);
            }
        }

        // people standing around make the floor under them expensive to path through
        updateCrowd() {
            if (this.time < this.crowdAt) return;
            this.crowdAt = this.time + 1;
            for (const s of this.stations) s.coming = 0;
            for (const a of this.agents) if (a.state === 'toLine') a.stn.coming++;
            for (const f of this.world.floors) for (const l of f.lines) l.updateGaps();
            for (const f of this.world.floors) { const g = f.grid; for (const i of g.crowdCells) g.crowd[i] = 0; g.crowdCells.length = 0; }
            for (const a of this.agents) {
                if (a.mode === 'ride' || a.mode === 'inside' || a.state === 'eating' || a.state === 'lingering') continue;
                const still = a.mode !== 'walk' || hyp(a.vx, a.vy) < 0.25;
                const w = still ? 2.2 : 0.35, g = this.world.floors[a.floor].grid;
                const c = Math.floor(a.x / CELL), r = Math.floor(a.y / CELL);
                for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
                    if (dr * dr + dc * dc > 5) continue;
                    const cc = c + dc, rr = r + dr;
                    if (cc < 0 || rr < 0 || cc >= g.cols || rr >= g.rows) continue;
                    const i = rr * g.cols + cc;
                    if (!g.crowd[i]) g.crowdCells.push(i);
                    g.crowd[i] = Math.min(5, g.crowd[i] + w);
                }
            }
        }

        // ---------- walking ----------
        goTo(a, dest) { a.dest = dest; a.slowT = 0; a.squeeze = 1; this.plan(a); }
        plan(a) {
            const W = this.world, d = a.dest, g = W.floors[a.floor].grid;
            a.repathT = 0.6; a.via = null;
            let tx = d.x, ty = d.y;
            if (d.floor !== a.floor) {
                const keep = a.way && a.way.dest === d && a.way.floor === a.floor ? a.way.conn : null;
                const r = W.route(a, d, a.stepFree, p => p.conn.delay, c => this.taste(a, c), keep);
                a.via = r.via; a.way = r.via ? { dest: d, floor: a.floor, conn: r.via.conn } : null;
                if (!a.via) { a.path = null; a.lost = true; return; }
                const e = this.portalEntry(a, a.via);
                tx = e.x; ty = e.y;
            }
            a.lost = false;
            a.path = this.pathTo(a, tx, ty);
            if (!a.path) { a.lost = true; return; }
            // people do not all walk exactly the same line round a corner
            for (let i = a.past ? 1 : 0; i < a.path.length - 1; i++) {
                const p = i ? a.path[i - 1] : a, q = a.path[i], n = a.path[i + 1];
                const dx = n.x - p.x, dy = n.y - p.y, l = hyp(dx, dy) || 1;
                const nx = q.x - dy / l * a.lat, ny = q.y + dx / l * a.lat;
                if (g.clr(nx, ny) > 0.26 && g.sees(p.x, p.y, nx, ny, true) && g.sees(nx, ny, n.x, n.y, true)) { q.x = nx; q.y = ny; }
            }
        }
        // Stuck: look for a way that does not lead through whoever is standing right here.
        planRound(a) {
            const g = this.world.floors[a.floor].grid, cells = [], was = [];
            for (const o of this.near(a, 1.3, this._round || (this._round = []))) {
                if (o.mode === 'walk' && o.vx * o.vx + o.vy * o.vy > 0.01) continue;
                const c = Math.floor(o.x / CELL), r = Math.floor(o.y / CELL);
                for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
                    const i = (r + dr) * g.cols + c + dc; if (i < 0 || i >= g.n) continue;
                    cells.push(i); was.push(g.crowd[i]); g.crowd[i] = 30;
                }
            }
            this.plan(a);
            for (let k = cells.length - 1; k >= 0; k--) g.crowd[cells[k]] = was[k];
        }
        // Everybody has their own idea of which stairs are the handy ones; it stays the same all visit.
        taste(a, c) {
            const L = a.likes || (a.likes = this.connectors.map((o, k) => 0.8 * Math.pow(1.25 / 0.8, makeRng(mixSeed(this.seed, a.id * 131 + k * 7919 + 11))()) / o.appeal));
            return L[c.index];
        }
        // Someone who has just walked along a counter first takes the step past its end.
        pathTo(a, x, y) {
            const g = this.world.floors[a.floor].grid, p = a.past;
            if (!p) return findPath(g, a.x, a.y, x, y);
            const path = findPath(g, p.x, p.y, x, y);
            if (path) path.unshift({ x: p.x, y: p.y });
            return path;
        }
        portalEntry(a, portal) {
            const c = portal.conn, e = c.ends[portal.end];
            if (c.kind === 'elevator') { const s = Math.min(c.lines[portal.end].tailS(a.gap), c.lines[portal.end].maxS); return c.lines[portal.end].at(s); }
            const lane = this.pickLane(c, portal.end === 0 ? 1 : -1, a);
            a.lane = lane;
            const g = this.world.floors[e.floor].grid;
            let off = this.laneOffset(c, e, lane);
            if (c.lanes === 1 && c.dir === 'both') { // wait beside the stairs, not in the way of people coming off
                for (const o of [0.5, -0.5]) if (g.clr(e.edge.x + e.n[0] * 0.5 + e.t[0] * o, e.edge.y + e.n[1] * 0.5 + e.t[1] * o) > 0.24) { off = o; break; }
            }
            return g.legal(e.edge.x + e.n[0] * 0.5 + e.t[0] * off, e.edge.y + e.n[1] * 0.5 + e.t[1] * off, 0.8, portal.comp) || portal;
        }
        // two-way stairs: everyone keeps right
        pickLane(c, updown, a) {
            let lo = 0, hi = c.lanes;
            if (c.dir === 'both' && c.lanes > 1) { const mid = Math.floor(c.lanes / 2); if (updown > 0) hi = mid; else lo = mid; }
            let best = lo, bt = Infinity;
            for (let i = lo; i < hi; i++) { const t = Math.max(c.lastIn[i], this.time - 5) + a.lat * 0.5 * (i - lo); if (t < bt) { bt = t; best = i; } }
            return best;
        }
        laneOffset(c, e, lane) {
            const o = ((lane + 0.5) / c.lanes - 0.5) * (e.width - 0.2);
            // lanes are numbered as seen going up from the lower end
            return e === c.ends[0] || this.flipped(c) ? o : -o;
        }
        flipped(c) { const a = c.ends[0].n, b = c.ends[1].n; return a[0] === b[0] && a[1] === b[1]; }

        // Walk towards a.dest. Returns true on arrival.
        travel(a, dt) {
            if (a.lost || !a.path) {
                a.repathT -= dt; a.slowT += dt; a.vx = a.vy = 0;
                if (a.repathT <= 0) { this.plan(a); a.repathT = 2; }
                return false;
            }
            if (a.via && a.via.conn.kind === 'elevator') {
                const line = a.via.conn.lines[a.via.end];
                if (this.approach(a, line, dt)) { a.mode = 'lift'; a.ride = { conn: a.via.conn, end: a.via.end, t0: this.time }; }
                return false;
            }
            const last = a.path[a.path.length - 1];
            const d = hyp(last.x - a.x, last.y - a.y);
            if (a.path.length === 1 && d < (a.via ? 0.4 : 0.16)) {
                if (!a.via) { a.vx = a.vy = 0; return true; }
                this.boardStairs(a, dt);
                return false;
            }
            this.follow(a, dt);
            return false;
        }
        follow(a, dt) {
            const g = this.world.floors[a.floor].grid;
            a.seeT -= dt; a.repathT -= dt;
            while (a.path.length > 1) {
                const p = a.path[0];
                const close = hyp(p.x - a.x, p.y - a.y) < 0.3;
                if (a.past) { if (!close && this.time < a.pastT) break; a.past = null; a.path.shift(); continue; }
                if (close || (a.seeT <= 0 && g.sees(a.x, a.y, a.path[1].x, a.path[1].y, true))) { a.path.shift(); if (!close) break; } else break;
            }
            if (a.seeT <= 0) a.seeT = 0.3;
            const p = a.path[0], end = a.path.length === 1;
            const dist = hyp(p.x - a.x, p.y - a.y);
            let v = a.speed * (a.course === 'meal' && a.state === 'toSeat' ? 0.85 : 1); // careful with the tray
            if (end) v = Math.min(v, Math.max(0.35, dist * 1.6));
            else { // ease off for sharp turns
                const n = a.path[1], ax = (p.x - a.x) / (dist || 1), ay = (p.y - a.y) / (dist || 1);
                const bl = hyp(n.x - p.x, n.y - p.y) || 1, cos = (ax * (n.x - p.x) + ay * (n.y - p.y)) / bl;
                if (dist < 0.8 && cos < 0.5) v *= 0.7;
            }
            this.steer(a, p.x, p.y, v, dt);
            const sp = hyp(a.vx, a.vy);
            a.walkT += dt;
            if (sp < 0.3 * v) a.slowT += dt; else a.slowT = Math.max(0, a.slowT - dt * 1.5);
            a.squeeze = a.slowT > 3.5 ? 0.35 : a.slowT > 1.2 ? 0.7 : 1; // turn sideways, say excuse me
            if (a.slowT > 2.5 && a.repathT <= 0) { const k = a.slowT; this.planRound(a); a.slowT = k; a.repathT = 2 + a.rng() * 1.5 + Math.min(6, k * 0.3); }
        }

        // Pick a velocity close to what we want that will not walk into anyone.
        steer(a, tx, ty, v0, dt) {
            const g = this.world.floors[a.floor].grid;
            let dx = tx - a.x, dy = ty - a.y;
            const d = hyp(dx, dy) || 1e-6; dx /= d; dy /= d;
            let bx = dx * v0, by = dy * v0;
            const nb = this.near(a, 2.4, this._nb || (this._nb = []));
            let m = 0;
            const T = this._t || (this._t = []);
            for (const o of nb) { // only people who could matter
                const ox = o.x - a.x, oy = o.y - a.y, dd = hyp(ox, oy);
                if (dd > 0.7 && (ox * dx + oy * dy) / dd < -0.2) continue;
                T[m++] = o;
            }
            if (m) {
                const cost = (vx, vy) => {
                    let c = 0;
                    for (let i = 0; i < m; i++) {
                        const o = T[i], still = o.mode !== 'walk' || (o.vx === 0 && o.vy === 0);
                        const rx = o.x - a.x, ry = o.y - a.y;
                        const R = (still ? 0.36 : 2 * RADIUS + 0.06) * a.squeeze;
                        // share the avoiding with people who are also moving
                        const ux = still ? vx : 2 * vx - a.vx - o.vx, uy = still ? vy : 2 * vy - a.vy - o.vy;
                        const rr = rx * rx + ry * ry, uu = ux * ux + uy * uy, ru = rx * ux + ry * uy;
                        if (rr < R * R) { // already touching: get out of it, and never both stand still
                            const apart = -ru / Math.sqrt(rr + 1e-6);
                            c += apart < 0 ? 3 - 2 * apart : apart < 0.3 ? 1.2 * (1 - apart / 0.3) : 0;
                            continue;
                        }
                        if (ru <= 0 || uu < 1e-6) continue;
                        const disc = ru * ru - uu * (rr - R * R);
                        if (disc <= 0) continue;
                        const t = (ru - Math.sqrt(disc)) / uu;
                        if (t < 2.2) c += 0.9 / (t + 0.25) - 0.367;
                    }
                    return c;
                };
                const c0 = cost(bx, by);
                if (c0 > 0.02) {
                    let best = c0, px = bx, py = by;
                    const base = Math.atan2(dy, dx);
                    for (const ang of ANGLES) {
                        const ca = Math.cos(base + ang), sa = Math.sin(base + ang);
                        const look = Math.min(0.45, d);
                        if (g.clr(a.x + ca * look, a.y + sa * look) < BODY + 0.02) continue;
                        for (const f of SPEEDS) {
                            if (f === 0 && ang !== 0) continue;
                            const vx = ca * v0 * f, vy = sa * v0 * f;
                            const c = cost(vx, vy) + 0.9 * hyp(vx - bx, vy - by) / v0 + 0.25 * hyp(vx - a.vx, vy - a.vy) / v0 + (ang < 0 ? 0.06 : 0);
                            if (c < best) { best = c; px = vx; py = vy; }
                        }
                    }
                    bx = px; by = py;
                }
            }
            // people cannot change speed instantly
            const k = Math.min(1, dt / 0.28);
            a.vx += (bx - a.vx) * k; a.vy += (by - a.vy) * k;
            const ox = a.x, oy = a.y;
            this.shift(a, a.vx * dt, a.vy * dt);
            a.vx = (a.x - ox) / dt; a.vy = (a.y - oy) / dt;
            const sp = hyp(a.vx, a.vy);
            if (sp > 0.15) this.turn(a, a.vx / sp, a.vy / sp, dt);
        }
        turn(a, x, y, dt) {
            const k = Math.min(1, dt / 0.25);
            a.hx += (x - a.hx) * k; a.hy += (y - a.hy) * k;
            const l = hyp(a.hx, a.hy); if (l > 1e-3) { a.hx /= l; a.hy /= l; } else { a.hx = y; a.hy = -x; }
        }
        // The only way an agent's position changes while on foot. Never enters an obstacle.
        shift(a, mx, my) {
            const g = this.world.floors[a.floor].grid;
            const here = g.clr(a.x, a.y), need = Math.min(BODY, here);
            const can = (x, y) => g.clr(x, y) >= need;
            if (can(a.x + mx, a.y + my)) { a.x += mx; a.y += my; return true; }
            // slide along the wall
            const e = 0.05;
            let gx = g.clr(a.x + e, a.y) - g.clr(a.x - e, a.y), gy = g.clr(a.x, a.y + e) - g.clr(a.x, a.y - e);
            const l = hyp(gx, gy);
            if (l > 1e-6) {
                gx /= l; gy /= l;
                const into = mx * gx + my * gy;
                if (into < 0) { const sx = mx - gx * into, sy = my - gy * into; if (can(a.x + sx, a.y + sy)) { a.x += sx; a.y += sy; return true; }
                    const sm = hyp(mx, my) * 0.3; if (can(a.x + sx + gx * sm, a.y + sy + gy * sm)) { a.x += sx + gx * sm; a.y += sy + gy * sm; return true; } }
            }
            if (can(a.x + mx, a.y)) { a.x += mx; return true; }
            if (can(a.x, a.y + my)) { a.y += my; return true; }
            return false;
        }
        // Resolve any remaining overlap between people on foot.
        separate() {
            const out = this._sep || (this._sep = []);
            for (const a of this.agents) {
                // people in line only budge while they are still finding their place
                if (a.mode === 'line' || a.mode === 'lift') { if (a.lineOff < 0.12) continue; }
                else if (a.mode !== 'walk' || a.state === 'eating' || a.state === 'lingering' || a.state === 'gone' || a.state === 'serving') continue;
                this.near(a, 0.4, out);
                for (const o of out) {
                    if (o.state === 'gone') continue;
                    const min = (o.mode === 'walk' ? 0.38 : 0.34) * Math.max(0.6, Math.min(a.squeeze, o.squeeze));
                    let dx = a.x - o.x, dy = a.y - o.y, d = hyp(dx, dy);
                    if (d >= min) continue;
                    if (d < 1e-3) { dx = a.id > o.id ? 1 : -1; dy = 0.3; d = 1; }
                    const push = Math.min(0.05, (min - d) * 0.35);
                    this.shift(a, dx / d * push, dy / d * push);
                }
            }
        }

        // ---------- lines ----------
        // Walk to the end of a line and join it. True once in line.
        approach(a, line, dt) {
            const s = line.tailS(a.gap);
            const p = line.at(Math.min(s, line.maxS)), d = hyp(p.x - a.x, p.y - a.y);
            if (s <= line.maxS && (d < 0.45 || (d < 1.6 && a.slowT > 1))) { this.joinLine(a, line, s); return true; }
            const last = a.path && a.path[a.path.length - 1];
            if (!last || a.lost || (a.repathT <= 0 && hyp(last.x - p.x, last.y - p.y) > Math.max(0.4, d * 0.15))) {
                const k = a.slowT;
                a.path = this.pathTo(a, p.x, p.y); a.lost = !a.path; a.repathT = 0.5; a.slowT = k;
                if (!a.path) { a.repathT = 2; return false; }
            }
            if (s > line.maxS && (d < 1.5 || (d < 5 && a.slowT > 0.8))) { a.vx = a.vy = 0; a.slowT += dt; a.squeeze = 1; return false; } // no room yet: hang back
            // follow() may re-plan: it has to aim at where the line ends NOW, and keep the elevator choice
            const via = a.via, dest = a.dest, now = a.tail || (a.tail = { floor: 0, x: 0, y: 0 });
            now.floor = a.floor; now.x = p.x; now.y = p.y; a.via = null; a.dest = now;
            this.follow(a, dt);
            a.via = via; a.dest = dest;
            return false;
        }
        joinLine(a, line, s) {
            a.line = line; a.lineS = s; a.lineMove = true; a.lineLag = 0; a.hold = 0; a.lineOff = 0; a.mode = 'line'; a.joinT = this.time; a.checkT = 0;
            a.path = null; a.slowT = 0; a.squeeze = 1;
            // two people arriving together: whoever is nearer the place in front gets it
            const M = line.members, b = M[M.length - 1];
            if (b && b.lineOff > 0.25) {
                const p = line.at(b.lineS);
                if (hyp(a.x - p.x, a.y - p.y) < hyp(b.x - p.x, b.y - p.y) - 0.05) { a.lineS = b.lineS; b.lineS = s; b.lineMove = true; M.splice(M.length - 1, 0, a); return; }
            }
            M.push(a);
        }
        quitLine(a) {
            const i = a.line ? a.line.members.indexOf(a) : -1;
            if (i >= 0) a.line.members.splice(i, 1);
            a.line = null; a.mode = 'walk'; a.vx = a.vy = 0;
        }
        // Everyone shuffles forward one after another, never overtaking.
        updateLine(line, dt) {
            const M = line.members;
            for (let i = 0; i < M.length; i++) {
                const a = M[i], want = i ? line.next(M[i - 1].lineS, a.gap) : line.place(0), gap = a.lineS - want;
                if (!a.lineMove && gap > 0.22) { a.lineLag += dt; if (a.lineLag > a.react) a.lineMove = true; }
                if (a.lineMove) {
                    if (gap <= 0.02) { a.lineMove = false; a.lineLag = 0; }
                    else if (a.hold < 3 && this.someoneInFront(a, line)) a.hold += dt; // let them pass first
                    else { a.hold = Math.max(0, a.hold - dt); a.lineS -= Math.min(gap, clamp(gap * 1.8, 0.25, a.speed * 0.8) * dt); }
                }
                const p = line.at(a.lineS), q = line.at(a.lineS - 0.4), r = line.at(a.lineS + 0.4);
                let tx = q.x - r.x, ty = q.y - r.y; const l = hyp(tx, ty) || 1; tx /= l; ty /= l;
                // stand slightly off the exact line, as people do
                const g = this.world.floors[a.floor].grid, ox = p.x - ty * a.lat * 0.25, oy = p.y + tx * a.lat * 0.25;
                const to = g.clr(ox, oy) > BODY + 0.03 ? { x: ox, y: oy } : p;
                const dx = to.x - a.x, dy = to.y - a.y, d = hyp(dx, dy), m = Math.min(d, a.speed * 0.9 * dt);
                const x0 = a.x, y0 = a.y;
                a.lineOff = d - m;
                if (d > 1e-3) this.shift(a, dx / d * m, dy / d * m);
                a.vx = (a.x - x0) / dt; a.vy = (a.y - y0) / dt;
                this.turn(a, tx, ty, dt);
            }
        }

        someoneInFront(a, line) {
            const p = line.at(a.lineS - 0.35), L = this._sif || (this._sif = []);
            for (const o of this.near(a, 0.75, L)) if (o.mode === 'walk' && (o.vx || o.vy) && hyp(o.x - p.x, o.y - p.y) < 0.33) return true;
            return false;
        }

        // ---------- stations ----------
        // seconds between customers while there is a line
        perPerson(s) { return s.track ? this.paceOf(s).every : Math.max(1, +s.src.serviceMean || 1) / s.spots.length; }
        expectedWait(s) {
            if (s.track) return s.line.members.length * this.perPerson(s) + (s.line.members.length || !this.startClear(s) ? this.perPerson(s) * 0.5 : 0);
            return (s.line.members.length + s.spots.filter(p => p.who).length * 0.5) * this.perPerson(s);
        }
        paceOf(s) {
            const mean = Math.max(1, +s.src.serviceMean || 1), sd = Math.max(0, +s.src.serviceSd || 0), key = mean + '/' + sd;
            if (s.paceFor !== key) { s.paceFor = key; s.pace = walkPace(s.track.L, mean, sd, 0.6 + hyp(s.front.x - s.track.x, s.front.y - s.track.y) / 1.1); }
            return s.pace;
        }
        // ---- walk-along counters: s.walkers holds the people along it, furthest first
        startClear(s) { const W = s.walkers, b = W[W.length - 1]; return !b || (b.state === 'serving' && b.along.u >= Math.min(ALONG_GAP, s.track.L + 1)); }
        beginAlong(a, s) {
            const m = Math.max(1, +s.src.serviceMean || 1), sd = Math.max(0, +s.src.serviceSd || 0), T = Math.max(0.5, m * 0.25, a.rng.gauss(m, sd)), t = s.track;
            const i = s.walkers.indexOf(a), u = clamp((a.x - t.x) * t.tx + (a.y - t.y) * t.ty, 0, Math.min(t.L, i ? Math.max(0, s.walkers[i - 1].along.u - ALONG_GAP) : t.L, 0.6));
            a.along = Object.assign({ u, L: t.L, now: 0, lag: 0, go: true, k: 0 }, planAlong(a.rng, t.L, T, a.speed * 0.8));
            a.state = 'serving'; a.path = null;
        }
        updateAlong(s, dt, B) {
            const W = s.walkers, t = s.track;
            let lead = null, along = 0;
            for (let i = 0; i < W.length; i++) {
                const a = W[i], q = a.along;
                if (a.state !== 'serving') continue;
                along++;
                const stop = q.stops[q.k], goal = stop ? stop.u : t.L, room = lead ? Math.max(q.u, lead.along.u - ALONG_GAP) : t.L;
                let v = 0;
                if (stop && q.u >= stop.u - 0.01) { stop.t -= dt; if (stop.t <= 0) { q.k++; } } // taking what they want
                else {
                    const to = Math.min(goal, room), d = to - q.u;
                    if (!q.go && d > Math.min(0.25, goal - q.u - 1e-3)) { q.lag += dt; if (q.lag > a.react) q.go = true; }
                    if (q.go) { v = Math.min(q.v, q.now + ALONG_ACC * dt, Math.sqrt(2 * ALONG_ACC * d) + 0.02, d / dt); if (d < 0.01) { v = 0; if (to < goal - 0.01) { q.go = false; q.lag = 0; } } }
                }
                q.now = v; q.u = Math.min(t.L, q.u + v * dt);
                const p = trackAt(t, q.u), dx = p.x - a.x, dy = p.y - a.y, d = hyp(dx, dy), m = Math.min(d, Math.max(0.5, v * 1.3) * dt), x0 = a.x, y0 = a.y;
                if (d > 1e-4) this.shift(a, dx / d * m, dy / d * m);
                a.vx = (a.x - x0) / dt; a.vy = (a.y - y0) / dt;
                const lean = v > 0.05 ? 0.55 : 0; this.turn(a, t.fx + t.tx * lean, t.fy + t.ty * lean, dt);
                lead = a;
            }
            // done: only ever the person at the far end
            const a = W[0];
            if (a && a.state === 'serving' && a.along.k >= a.along.stops.length && a.along.u >= t.L - 0.01) {
                W.shift(); a.spot.who = null; a.spot = null; a.along = null; s.served++; if (B) B.served++;
                a.past = t.past; a.pastT = this.time + 5;
                this.served(a, s);
            }
            return Math.min(1, along / this.paceOf(s).full);
        }
        updateStation(s, dt) {
            this.updateLine(s.line, dt);
            const n = s.line.members.length;
            if (n > s.maxLine) s.maxLine = n;
            s.lineT += n * dt;
            if (s.open) s.openT += dt * s.spots.length;
            const bin = Math.floor(this.time / 900), B = s.bins[bin] || (s.bins[bin] = { busy: 0, open: 0, served: 0, wait: 0, line: 0, t: 0 });
            B.t += dt; B.line += n * dt; if (s.open) B.open += dt * s.spots.length;
            if (s.track) { // how full it is, compared with how full it gets with a line waiting
                const b = this.updateAlong(s, dt, B) * s.spots.length * dt;
                if (s.open) { s.busyT += b; B.busy += b; }
            } else for (const p of s.spots.concat(s.extra)) {
                const a = p.who;
                if (!a || a.state !== 'serving') continue;
                s.busyT += dt; B.busy += dt;
                a.timer -= dt;
                if (a.timer <= 0) {
                    p.who = null; p.last = a; p.freeAt = this.time; a.spot = null; s.served++; B.served++;
                    this.served(a, s);
                }
            }
            if (s.extra.length) s.extra = s.extra.filter(p => p.who);
            // call the next person
            for (;;) {
                const a = s.line.members[0];
                if (!a || a.lineS > s.line.place(0) + 0.35 || a.lineOff > 0.5 || !s.open) break;
                const spot = this.freeSpot(s, a);
                if (!spot) break;
                this.quitLine(a);
                this.stepUp(a, s, spot);
            }
        }
        stepUp(a, s, spot) {
            const w = this.time - a.joinT, B = s.bins[Math.floor(this.time / 900)];
            s.waits.push(w); a.waitT += w; if (B) B.wait += w;
            if (s.kind === 'food') this.stats.dietWait[a.diet].push(w);
            spot.who = a; a.spot = spot; a.state = 'toCounter';
            if (s.track) s.walkers.push(a);
            this.goTo(a, { floor: s.floor, x: s.track ? s.track.x : spot.x, y: s.track ? s.track.y : spot.y });
        }
        freeSpot(s, a) {
            if (s.track) return this.startClear(s) ? s.spots.find(p => !p.who) || null : null;
            let spot = null, bd = Infinity;
            for (const p of s.spots) if (this.spotReady(s, p)) { const d = hyp(p.x - a.x, p.y - a.y); if (d < bd) { bd = d; spot = p; } }
            return spot;
        }
        // free, and whoever was there has stepped away
        spotReady(s, p) {
            if (p.who) return false;
            const l = p.last;
            if (l) { if (l.state !== 'gone' && l.floor === s.floor && this.time - p.freeAt < 3 && hyp(l.x - p.x, l.y - p.y) < 0.6) return false; p.last = null; }
            for (const e of s.extra) if (e.who && hyp(e.x - p.x, e.y - p.y) < 0.5) return false;
            return true;
        }
        // live controls for the UI
        setServers(id, n) {
            const s = this.stations.find(x => x.id === id);
            if (!s || !s.reachable || s.track) return; // people serve themselves along a walk-along counter
            s.servers = clamp(Math.round(n) || 1, 1, 20);
            const old = s.spots.filter(p => p.who);
            s.spots = this.world.serviceSpots(s, s.servers); s.servers = s.spots.length;
            for (const o of this.stations) if (o.floor === s.floor && o.reachable) this.world.keepClear(o);
            for (const p of old) {
                const a = p.who;
                let to = null, bd = 0.3;
                for (const q of s.spots) if (!q.who) { const d = hyp(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; to = q; } }
                if (to) { to.who = a; a.spot = to; } else {
                    // finish where they are; block the nearest new spot until then
                    s.extra.push(p);
                }
            }
        }
        setOpen(id, open) {
            const s = this.stations.find(x => x.id === id);
            if (!s || !s.reachable) return;
            s.open = !!open;
            if (open) return;
            for (const a of s.line.members.slice()) { this.quitLine(a); this.think(a, 'closed:' + s.id, `${s.name} just closed!`, 'bad'); this.rethink(a, s); }
        }

        // ---------- connectors ----------
        // Position on a flight of stairs: `m` metres along it from the end where you got on.
        // Slightly below 0 or above c.run is the floor just outside.
        stairPoint(c, from, lane, m) {
            const a = c.ends[from], b = c.ends[1 - from], first = m < a.walk + a.land, e = first ? a : b, u = first ? m : c.run - m;
            const off = this.laneOffset(c, e, lane), up = Math.min(u, e.walk), over = u - up;
            return { x: e.edge.x - e.n[0] * up + e.t[0] * off + e.over[0] * over, y: e.edge.y - e.n[1] * up + e.t[1] * off + e.over[1] * over, e, dir: first ? -1 : 1 };
        }
        boardStairs(a, dt) {
            const c = a.via.conn, L = a.lane, from = a.via.end, dir = from === 0 ? 1 : -1;
            const q = c.laneQ[L], tail = q[q.length - 1];
            a.boardT = a.boardT || this.time;
            let clear = (this.time - c.lastIn[L] > 0.5) && (!tail || tail.ride.dir !== dir || tail.ride.m > 0.25);
            if (clear && c.dir === 'both' && c.lanes === 1) { // too narrow to pass: take turns
                c.asked[from] = this.time;
                const other = this.time - c.asked[1 - from] < 1;
                if (q.some(o => o.ride.dir !== dir)) clear = false;
                else if (other && c.run1 === dir && c.inRow >= 5) clear = false; // give the other side a go
            }
            if (!clear) {
                a.vx = a.vy = 0;
                if (c.lanes > 1 && this.time - a.boardT > 2) { const t = a.boardT; this.plan(a); a.boardT = Math.min(t, this.time - 0.5); }
                return;
            }
            const w = this.time - a.boardT; a.boardT = 0;
            c.waits.push(w); c.delay = c.delay * 0.9 + w * 1.3 * 0.1;
            c.lastIn[L] = this.time;
            c.inRow = c.run1 === dir ? c.inRow + 1 : 1; c.run1 = dir;
            if (dir > 0) c.up++; else c.down++;
            const e = c.ends[from], m = -((a.x - e.edge.x) * e.n[0] + (a.y - e.edge.y) * e.n[1]);
            const p = this.stairPoint(c, from, L, m);
            a.mode = 'ride';
            a.ride = { conn: c, end: from, dir, p: 0, m, lane: L, ox: a.x - p.x, oy: a.y - p.y, t: 0, hold: 0 };
            q.push(a);
            this.note(a, `Took ${c.name} ${dir > 0 ? 'up' : 'down'}`);
        }
        placeOnStairs(a, dt) {
            const r = a.ride, c = r.conn, q = this.stairPoint(c, r.end, r.lane, r.m), k = Math.max(0, 1 - r.t / 1.2);
            const x = q.x + r.ox * k, y = q.y + r.oy * k, same = a.floor === q.e.floor;
            a.vx = same ? (x - a.x) / dt : 0; a.vy = same ? (y - a.y) / dt : 0;
            a.floor = q.e.floor; a.x = x; a.y = y;
            this.turn(a, q.e.n[0] * q.dir, q.e.n[1] * q.dir, dt);
        }
        // Step back onto the floor.
        alight(a) {
            const r = a.ride, c = r.conn, e = c.ends[1 - r.end], g = this.world.floors[e.floor].grid;
            a.floor = e.floor;
            if (!g.ok(a.x, a.y) || !g.cost[g.nearCell(a.x, a.y, 0.3)]) { const p = g.legal(a.x, a.y, 0.8, c.portals[1 - r.end].comp) || c.portals[1 - r.end]; a.x = p.x; a.y = p.y; }
            a.mode = 'walk'; a.ride = null; a.via = null; a.cell = -1;
            if (a.dest) this.plan(a);
        }
        updateConnector(c, dt) {
            if (c.kind === 'elevator') return this.updateElevator(c, dt);
            c.delay *= Math.exp(-dt / 120);
            for (const q of c.laneQ) {
                for (let i = 0; i < q.length; i++) {
                    const a = q[i], r = a.ride;
                    let m = r.m + dt * c.run / c.travel * clamp(a.speed / 1.3, 0.6, 1.3);
                    for (let j = i - 1; j >= 0; j--) if (q[j].ride.dir === r.dir) { m = Math.min(m, Math.max(r.m, q[j].ride.m - 0.6)); break; }
                    if (m > c.run - 0.15 && r.hold < 3) { // wait for the landing to clear
                        const e = c.ends[1 - r.end], p = this.stairPoint(c, r.end, r.lane, c.run + 0.45);
                        p.floor = e.floor;
                        if (this.near(p, 0.36, this._land || (this._land = [])).length) { m = Math.min(m, Math.max(r.m, c.run - 0.15)); r.hold += dt; }
                    }
                    r.m = m; r.t += dt; r.p = clamp(m / c.run, 0, 1);
                    this.placeOnStairs(a, dt);
                }
                for (let i = 0; i < q.length;) if (q[i].ride.m >= c.run + 0.4) { const a = q[i]; q.splice(i, 1); this.alight(a); } else i++;
            }
        }
        updateElevator(c, dt) {
            const car = c.car;
            for (const l of c.lines) this.updateLine(l, dt);
            const allowed = k => c.dir === 'both' || (c.dir === 'up') === (k === 0);
            const waiting = k => allowed(k) ? c.lines[k].members.length : 0;
            car.timer -= dt;
            const E = c.ends[car.at], pad = Math.min(0.32, E.width / 2, E.depth / 2), cols = 1 + Math.max(0, Math.floor((E.width - pad * 2) / 0.45)); // clear of the walls
            // where rider number i stands, on the floor the car is at
            const slot = i => { const u = cols > 1 ? ((i % cols) / (cols - 1) - 0.5) * (E.width - pad * 2) : 0, v = Math.min(E.depth - pad, pad + Math.floor(i / cols) * 0.45);
                return { x: E.far.x + E.n[0] * v + E.t[0] * u, y: E.far.y + E.n[1] * v + E.t[1] * u }; };
            let busy = false, getOff = null;
            for (const a of car.riders) {
                const r = a.ride;
                let to = slot(r.slot);
                if (r.out) { // through the door first, then onto the floor
                    const p = { x: E.edge.x + E.n[0] * 0.55, y: E.edge.y + E.n[1] * 0.55 }, side = (a.x - E.edge.x) * E.n[0] + (a.y - E.edge.y) * E.n[1];
                    to = side < -0.1 ? { x: E.edge.x, y: E.edge.y } : p;
                }
                const dx = to.x - a.x, dy = to.y - a.y, d = hyp(dx, dy), m = Math.min(d, a.speed * 0.8 * dt);
                if (d > 1e-6) { a.x += dx / d * m; a.y += dy / d * m; }
                a.vx = d > 1e-6 ? dx / d * m / dt : 0; a.vy = d > 1e-6 ? dy / d * m / dt : 0;
                if (d > 0.2) { this.turn(a, dx / d, dy / d, dt); busy = true; } else this.turn(a, E.n[0], E.n[1], dt);
                if (r.out && (a.x - E.edge.x) * E.n[0] + (a.y - E.edge.y) * E.n[1] > 0.4) getOff = a;
            }
            if (getOff) { car.riders.splice(car.riders.indexOf(getOff), 1); this.alight(getOff); }
            if (car.phase === 'open') {
                if (car.timer > 0) return;
                let out = null; // whoever is nearest the door gets out first
                for (const a of car.riders) if (a.ride.end !== car.at && !a.ride.out && (!out || a.ride.slot > out.ride.slot)) out = a;
                if (out) { out.ride.out = true; car.timer = 0.8; car.idle = 0; return; }
                if (car.riders.some(a => a.ride.out)) return;
                const a = allowed(car.at) && car.riders.length < c.capacity ? c.lines[car.at].members[0] : null;
                if (a && a.lineS < 0.5 && a.lineOff < 0.4) {
                    const w = this.time - a.ride.t0; c.waits.push(w); c.delay = c.delay * 0.8 + Math.max(0, w - c.travel) * 1.3 * 0.2;
                    let k = 0; while (car.riders.some(o => o.ride.slot === k)) k++;
                    this.quitLine(a); a.mode = 'ride'; a.ride = { conn: c, end: car.at, p: 0, slot: k, out: false }; a.waitT += w;
                    if (car.at === 0) c.up++; else c.down++;
                    car.riders.push(a); car.timer = 0.9; car.idle = 0; this.note(a, `Took ${c.name} ${car.at === 0 ? 'up' : 'down'}`);
                    return;
                }
                if (a || busy) return; // someone is still stepping in
                car.idle = (car.idle || 0) + dt;
                if ((car.riders.length && car.idle > 2.5) || (!car.riders.length && waiting(1 - car.at))) { car.phase = 'moving'; car.timer = c.travel; car.idle = 0; }
            } else if (car.timer <= 0) {
                const from = E, to = c.ends[1 - car.at];
                for (const a of car.riders) { // same place in the car, one floor on
                    const F = from.box, T = to.box;
                    a.floor = to.floor; a.x = T.cx + clamp(a.x - F.cx, -T.hw, T.hw); a.y = T.cy + clamp(a.y - F.cy, -T.hh, T.hh);
                }
                car.at = 1 - car.at; car.phase = 'open'; car.timer = 1.5;
            }
        }

        // ---------- restrooms ----------
        // seconds until a stall is free for somebody who joins the line now
        roomWait(r) { const n = r.line.members.length + 1 - (r.stalls - r.inside.length - (r.passing && r.passing.state === 'toDoor' ? 1 : 0)); return n > 0 ? n * r.mean / r.stalls : 0; }
        // Which one, if any? `then` = when: 'first' (before food), 'dishes' (after returning them) or 'leave'.
        pickRestroom(a, then, not) {
            let best = null, bc = 600; // nobody spends ten minutes getting there
            const home = r => this.world.exits.reduce((m, e) => { if (!e.field) e.field = distanceField(this.world.floors[e.floor].grid, e.x, e.y); return Math.min(m, this.costTo(r, e, a.stepFree)); }, Infinity) / a.speed;
            const now = then === 'leave' ? home(a) : 0;
            for (const r of this.restrooms) {
                if (!r.open || r === not || (r.kind !== 'all' && r.kind !== a.wcKind)) continue;
                const walk = this.costTo(a, r.front) / a.speed;
                if (!(walk < Infinity)) continue;
                const back = home(r.front); if (!(back < Infinity)) continue; // a step-free student could get stuck there
                const c = walk + (r.line.full() ? 900 : this.roomWait(r)) + (r.floor === a.floor ? 0 : 45) + (then === 'leave' ? Math.max(0, back - now) : 0);
                if (c < bc) { bc = c; best = r; }
            }
            return best;
        }
        // True if they are on their way to a restroom now; what they were about to do waits.
        needsRestroom(a, when) {
            if (a.wc !== when || !this.restrooms.length) return false;
            const r = this.pickRestroom(a, when); a.wc = '';
            if (!r) return false;
            a.wcNext = when; this.goRestroom(a, r); return true;
        }
        goRestroom(a, r) {
            this.note(a, `Headed for ${r.name}`);
            a.room = r; a.stn = null; a.state = 'toRestroom'; a.mode = 'walk'; a.saw = false;
            this.goTo(a, a.floor === r.floor ? { floor: r.floor, ...r.line.at(Math.min(r.line.tailS(a.gap), r.line.maxS)) } : r.front);
        }
        afterRestroom(a) {
            const next = a.wcNext; a.room = null; a.wcNext = '';
            if (next === 'first') this.startMeal(a); else if (next === 'dishes') this.afterDishes(a); else this.leave(a);
        }
        // The line is hopeless: try another one, or do without.
        skipRestroom(a, r) {
            r.gaveUp++; this.think(a, 'wc:' + r.id, 'The line for the restroom is long', 'bad');
            const o = this.pickRestroom(a, a.wcNext, r);
            if (o && !o.line.full() && this.roomWait(o) < this.roomWait(r) * 0.6) { this.goRestroom(a, o); return; }
            this.note(a, `Skipped ${r.name}, line too long`); this.afterRestroom(a);
        }
        updateRestroom(r, dt) {
            this.updateLine(r.line, dt);
            if (r.line.members.length > r.maxLine) r.maxLine = r.line.members.length;
            for (const a of r.inside) a.timer -= dt;
            const a = r.passing;
            if (a && a.mode === 'door') { // through the door, one at a time
                const q = a.ride, to = q.out ? r.front : { x: r.door.x - r.n[0] * 0.4, y: r.door.y - r.n[1] * 0.4 };
                // square up to the doorway first when coming in at an angle
                const depth = (a.x - r.door.x) * r.n[0] + (a.y - r.door.y) * r.n[1], off = Math.abs((a.x - r.door.x) * r.t[0] + (a.y - r.door.y) * r.t[1]);
                const mid = { x: r.door.x + r.n[0] * 0.24, y: r.door.y + r.n[1] * 0.24 }, aim = q.out ? (depth < 0.2 ? mid : to) : depth > 0.24 && off > 0.06 ? mid : to;
                const dx = aim.x - a.x, dy = aim.y - a.y, d = hyp(dx, dy);
                q.v = Math.min(a.speed * 0.8, (q.v || 0) + 3 * dt);
                const m = Math.min(d, q.v * dt);
                if (d > 1e-6) { a.x += dx / d * m; a.y += dy / d * m; a.vx = dx / d * m / dt; a.vy = dy / d * m / dt; this.turn(a, dx / d, dy / d, dt); }
                if (aim === to && d - m < 0.05) {
                    a.ride = null; r.passing = null; a.cell = -1;
                    if (q.out) { a.mode = 'walk'; this.afterRestroom(a); }
                    else { a.mode = 'inside'; a.vx = a.vy = 0; a.timer = Math.max(r.mean * 0.3, a.rng.gauss(r.mean, r.mean * 0.35)); r.inside.push(a); r.used++; }
                }
            }
            if (r.passing) return;
            const out = r.inside.find(o => o.timer <= 0);
            if (out) {
                const p = { floor: r.floor, x: r.front.x, y: r.front.y };
                if (out.timer > -3 && this.near(p, 0.4, this._land || (this._land = [])).length) return; // let whoever is outside step away
                r.inside.splice(r.inside.indexOf(out), 1); r.passing = out;
                out.mode = 'door'; out.ride = { out: true, v: 0 }; out.x = r.door.x - r.n[0] * 0.4; out.y = r.door.y - r.n[1] * 0.4; out.hx = r.n[0]; out.hy = r.n[1];
                return;
            }
            const b = r.line.members[0];
            if (b && r.open && r.inside.length < r.stalls && b.lineS < r.line.place(0) + 0.35 && b.lineOff < 0.5) { this.quitLine(b); this.toDoor(b, r); }
        }
        toDoor(a, r) {
            const w = this.time - a.joinT; r.waits.push(w); a.waitT += w; r.passing = a; a.state = 'toDoor';
            this.goTo(a, { floor: r.floor, x: r.front.x, y: r.front.y });
        }

        // ---------- choosing ----------
        options(a, kind) {
            return this.stations.filter(s => s.open && s.kind === kind && !a.avoid.has(s.id) &&
                (kind === 'dish' || s.menu.some(m => canEat(a.diet, m))));
        }
        costTo(a, target, stepFree) { return this.world.route(a, target, stepFree || a.stepFree, p => p.conn.delay).cost; }
        // How much people would rather not change floors for this, in seconds.
        stairs(a, s) {
            const kind = s.kind, home = a.party.size > 1 && a.course === 'meal' ? a.party.home : null;
            let c = 0;
            if (s.floor !== a.floor) c = kind === 'dish' ? STAIRS_DISH : kind === 'food' ? (a.turned ? STAIRS_AGAIN * (1 + a.hops) : STAIRS_FOOD) : 0;
            if (kind === 'food' && home != null && s.floor !== home) c += WITH_FRIENDS;
            return c;
        }
        // Before going hungry: whatever takes least long, even on another floor (but only once).
        quickest(a) {
            let best = null, bt = a.patience * 1.2;
            for (const s of this.options(a, 'food')) if (!s.line.full() && (s.floor === a.floor || !a.hops)) { const t = this.expectedWait(s) + s.coming * 0.6 * this.perPerson(s) + this.costTo(a, s.front) / a.speed; if (t < bt) { bt = t; best = s; } }
            return best;
        }
        // The first of a group to pick a place decides on which floor they all eat.
        settleOn(a, s) { if (s.kind === 'food' && a.course === 'meal' && a.party.home == null) a.party.home = s.floor; }
        choose(a, kind, informed) {
            let best = null, bs = -Infinity, list = this.options(a, kind);
            if (kind === 'food' && a.turned && a.hops) { // been to the other floor already, and it is full there too: no more stairs
                const here = this.stations.filter(s => s.open && s.kind === kind && s.floor === a.floor && s.menu.some(m => canEat(a.diet, m)));
                const fresh = here.filter(s => !a.avoid.has(s.id));
                if (fresh.length) list = fresh;
                else if (here.length) { // go round once more, as long as they feel like it
                    if (this.time - a.seekT > a.patience) return null;
                    for (const s of here) if (s !== a.stn) a.avoid.delete(s.id);
                    list = here;
                }
            }
            for (const s of list) {
                const walk = this.costTo(a, s.front) / a.speed;
                if (!(walk < Infinity)) continue;
                // others are already heading there: it will be longer, or full, by the time we arrive
                let wait = this.expectedWait(s) + (informed ? s.coming * 0.6 * this.perPerson(s) : 0);
                if (s.line.full()) wait = kind === 'dish' ? wait + 150 : 3600; else if (kind !== 'dish' && s.line.members.length + s.coming * 0.7 >= s.line.places) wait += SOON_FULL;
                let v;
                if (kind === 'food') {
                    let pop = 0;
                    for (const m of s.menu) if (canEat(a.diet, m)) pop = Math.max(pop, +m.pop || 1);
                    v = 320 * a.taste[s.id] * Math.sqrt(pop) - wait * (informed ? 1 : 0.35) - walk * 0.8;
                } else if (kind === 'drinks' && a.seat) v = -wait - walk * 1.2 - this.world.route(s.front, a.seat, a.stepFree).cost / a.speed * 1.2;
                else v = -wait - walk * 1.2 + (kind === 'dessert' ? 40 * a.taste[s.id] : 0);
                v -= this.stairs(a, s);
                if (v > bs) { bs = v; best = s; }
            }
            return best;
        }
        goStation(a, s) {
            if (s.kind !== 'dish') this.note(a, `Headed for ${s.name}`);
            this.settleOn(a, s);
            if (s.kind === 'food' && s.floor !== a.floor) a.hops++;
            a.stn = s; a.state = 'toLine'; a.saw = false; a.mode = 'walk'; s.coming++;
            this.goTo(a, a.floor === s.floor ? { floor: s.floor, ...s.line.at(Math.min(s.line.tailS(a.gap), s.line.maxS)) } : s.front);
        }
        leaveHungry(a, why) {
            a.hungryWhy = why;
            this.think(a, 'hungry:' + why, why === 'options' ? `There is nothing here I can eat (${DIET_LABEL[a.diet].toLowerCase()})` : 'I give up. I\'ll eat somewhere else', 'bad');
            this.leave(a);
        }
        // Give up on station s and find something else to do.
        rethink(a, s) {
            const kind = s.kind;
            a.stn = null;
            if (kind === 'drinks') { a.wantsDrink = false; this.findSeat(a); return; }
            if (kind === 'dish' || kind === 'dessert') { if (kind === 'dish' && !this.options(a, 'dish').length) { this.leave(a); return; } if (kind === 'dessert') { this.leave(a); return; } }
            a.avoid.add(s.id);
            const o = kind === 'food' && a.ate && a.turned ? null : this.choose(a, kind, true); // seconds are not worth a tour of the building
            if (o) this.goStation(a, o);
            else if (kind === 'food' && !a.ate) this.leaveHungry(a, this.optionsAtAll(a) ? 'lines' : 'options');
            else this.leave(a);
        }
        optionsAtAll(a) { return this.stations.some(s => s.open && s.kind === 'food' && s.menu.some(m => canEat(a.diet, m))); }

        startMeal(a) {
            a.seekT = this.time;
            const o = this.options(a, 'food');
            if (!o.length) { this.leaveHungry(a, 'options'); return; }
            if (!a.decisive && o.length > 1 && a.course === 'meal') {
                // look at two or three places, nearest first with some whim
                const list = o.map(s => ({ s, c: this.costTo(a, s.front) + this.stairs(a, s) * a.speed + a.rng() * 14 })).filter(e => e.c < Infinity).sort((p, q) => p.c - q.c);
                a.browse = list.slice(0, 2 + (a.rng() < 0.4 ? 1 : 0)).map(e => e.s);
                if (a.browse.length) { this.nextBrowse(a); return; }
            }
            const s = this.choose(a, 'food', a.course !== 'meal');
            if (s) this.goStation(a, s); else this.leaveHungry(a, 'lines');
        }
        nextBrowse(a) {
            const s = a.browse.shift(); this.settleOn(a, s);
            const F = this.world.floors[s.floor], g = F.grid;
            // stand back from the counter, out of the way of the line
            const b = s.box; let nx = s.front.x - b.cx, ny = s.front.y - b.cy; const l = hyp(nx, ny) || 1; nx /= l; ny /= l;
            let best = null, bs = Infinity;
            for (let i = 0; i < 10; i++) {
                const side = a.rng.range(-2.6, 2.6), out = a.rng.range(0.9, 2.4);
                const x = s.front.x + nx * out - ny * side, y = s.front.y + ny * out + nx * side;
                const j = g.idx(x, y);
                if (!g.ok(x, y) || g.comp[j] !== s.comp || g.cost[j] >= 3) continue;
                let sc = g.crowd[j] * 2 + Math.abs(side) * 0.1 + F.busy[j] * 2;
                if (sc < bs) { bs = sc; best = { floor: s.floor, x, y }; }
            }
            if (!best) { // no room to stand back: look on from beside the end of the line
                const l = s.line, u = Math.min(l.tailS(), l.maxS), p = l.at(u), q = l.at(Math.max(0, u - 0.4)), k = hyp(p.x - q.x, p.y - q.y) || 1, tx = (p.x - q.x) / k, ty = (p.y - q.y) / k;
                for (let i = 0; i < 16; i++) {
                    const side = (i % 2 ? 1 : -1) * a.rng.range(0.6, 1.6), back = a.rng.range(-0.8, 1.2), x = p.x + tx * back - ty * side, y = p.y + ty * back + tx * side, j = g.idx(x, y);
                    if (!g.ok(x, y) || g.comp[j] !== s.comp || g.cost[j] >= 3) continue;
                    const sc = g.crowd[j] * 2 + F.busy[j] * 4 + Math.abs(back) * 0.3; if (sc < bs) { bs = sc; best = { floor: s.floor, x, y }; }
                }
                if (!best) best = { floor: s.floor, x: p.x, y: p.y };
            }
            a.stn = s; a.state = 'browsing';
            this.goTo(a, best);
        }

        served(a, s) {
            a.stn = null; a.avoid.clear(); a.balks = 0; a.turned = false; a.hops = 0; a.from = this.leftAt(s);
            if (s.kind === 'dish') { this.note(a, 'Returned dishes'); this.afterDishes(a); return; }
            const ok = s.menu.filter(m => canEat(a.diet, m));
            const item = a.rng.weighted(ok, m => +m.pop || 1) || ok[0];
            this.note(a, `Got ${item ? item.name : 'food'} at ${s.name}`);
            if (s.kind === 'dessert') {
                a.item = item; a.course = 'dessert';
                if (a.rng() < 0.5) this.leave(a); else this.findSeat(a); // cone to go
                return;
            }
            if (s.kind === 'food') {
                a.item = item; if (!a.ate) { a.ate = true; this.stats.fed++; this.stats.dietServed[a.diet]++; }
                a.wantsDrink = a.course === 'meal' && a.rng() < this.settings.pDrink;
                if (a.wantsDrink) { // pick a table first, then the drinks that suit the walk there
                    if (!a.seat) this.claimSeat(a);
                    const d = this.choose(a, 'drinks', true); if (d) { this.goStation(a, d); return; }
                }
            }
            this.findSeat(a);
        }

        // where people come away from a station: past the far end of a salad bar
        leftAt(s) {
            const p = s.track && s.track.past;
            if (!p) return s.front;
            if (!s.leftAt) { const g = this.world.floors[s.floor].grid, q = g.legal(p.x, p.y, 1, s.comp); s.leftAt = q ? { floor: s.floor, x: q.x, y: q.y, field: distanceField(g, q.x, q.y) } : s.front; }
            return s.leftAt;
        }

        // ---------- seats ----------
        findSeat(a) {
            if (a.seat || this.claimSeat(a)) { this.walkToSeat(a); return; } // a friend may have saved one
            if (a.state !== 'waitSeat') {
                this.stats.seatWaiters++; a.state = 'waitSeat';
                this.think(a, 'noseat', 'I can\'t find anywhere to sit', 'bad'); this.note(a, 'No free seats');
                this.stepAside(a);
            }
            else if (!a.path) { const F = this.world.floors[a.floor], i = F.grid.idx(a.x, a.y); if (F.busy[i] || F.grid.crowd[i] > 2.5) this.stepAside(a); }
            a.timer = 4;
        }
        // Choose a table and save chairs for everyone still getting food. False if the hall is full.
        claimSeat(a) {
            const mates = a.party.members.filter(m => m !== a && m.state !== 'gone' && m.state !== 'leaving' && !m.seat && !m.seated && a.course === 'meal' && m.course === 'meal');
            const need = 1 + mates.length, stepFree = a.stepFree || mates.some(m => m.stepFree);
            const from = { floor: a.floor, x: a.x, y: a.y, field: a.from && a.from.floor === a.floor ? a.from.field : null }; // distances as people walk, not through walls
            const group = a.party.size > 1 && a.course === 'meal' ? a.party.home : null;
            // where are friends already sitting?
            const home = a.party.members.find(m => m !== a && m.seat && (m.state === 'eating' || m.state === 'lingering' || m.state === 'toSeat'));
            let best = null, bs = Infinity;
            for (const t of this.tables) {
                let free = 0, taken = 0, hard = 0;
                for (const s of t.seats) if (s.who) taken++; else { if (s.slide) { if (stepFree) continue; hard++; } free++; }
                if (!free) continue;
                const r = this.world.route(from, t.probe, stepFree, p => p.conn.delay);
                if (r.cost === Infinity) continue;
                let sc = r.cost + a.rng() * 9 + (t.floor === a.floor ? 0 : 12) + (group != null && t.floor !== group ? 60 : 0); // not up the stairs with a tray
                if (free - hard < need) sc += 4; // somebody would have to squeeze in
                if (free < need) sc += 25 * (need - free);
                if (home && home.seat.table === t) sc -= 200;
                else if (taken) sc += 7 + 10 * taken / t.seats.length; // rather not sit with strangers
                if (t.seats.length > need + 3 && !taken) sc += 2;
                if (sc < bs) { bs = sc; best = t; }
            }
            if (!best) return false;
            const free = best.seats.filter(s => !s.who && !(stepFree && s.slide));
            // sliding in is fine, climbing past people who already sit there is not much fun. So the
            // inner chairs of a row go first, and nobody likes to be the one who blocks the way in.
            const climb = s => {
                let n = 0; if (s.slide) for (const o of s.slide.past) if (o.who && !a.party.members.includes(o.who)) n++;
                let c = s.slide ? 0.5 + n * 0.8 - (n ? 0 : Math.min(0.9, s.slide.len * 0.3)) : 0;
                let shut = 0; for (const o of s.blocks) if (!o.who) shut++; if (shut) c += 0.6 + (shut - 1) * 0.3;
                return c;
            };
            // sit next to each other: take the tightest cluster around one chair
            let set = null, sb = Infinity;
            for (const s of free) {
                const near = free.map(o => ({ o, d: hyp(o.x - s.x, o.y - s.y) })).sort((p, q) => p.d - q.d).slice(0, need);
                let sc = near.reduce((n, e) => n + e.d + climb(e.o), 0) + a.rng() * 0.2;
                for (const o of best.seats) if (o.who && !a.party.members.includes(o.who)) sc += 0.5 / (0.4 + hyp(o.x - s.x, o.y - s.y));
                if (sc < sb) { sb = sc; set = near.map(e => e.o); }
            }
            // whoever has the food first takes the innermost chair, so that the others need not climb over
            set.sort((p, q) => (q.slide ? q.slide.len : 0) - (p.slide ? p.slide.len : 0));
            const who = [a, ...mates];
            set.forEach((s, i) => { s.who = who[i]; who[i].seat = s; });
            return true;
        }
        // Find somewhere to stand with a tray that is in nobody's way.
        stepAside(a) {
            const F = this.world.floors[a.floor], g = F.grid, comp = g.comp[g.nearCell(a.x, a.y, 1)];
            let best = null, bs = Infinity;
            for (let i = 0; i < 24; i++) {
                const x = a.x + a.rng.range(-6, 6), y = a.y + a.rng.range(-6, 6), j = g.idx(x, y);
                if (!g.ok(x, y) || !g.cost[j] || g.cost[j] >= 3 || g.comp[j] !== comp) continue;
                let sc = g.crowd[j] * 3 + F.busy[j] * 3 + hyp(x - a.x, y - a.y) * 0.2;
                for (const o of this.agents) if (o !== a && o.state === 'waitSeat' && o.dest && o.floor === a.floor && hyp(o.dest.x - x, o.dest.y - y) < 0.7) sc += 6;
                if (sc < bs) { bs = sc; best = { floor: a.floor, x, y }; }
            }
            if (best) this.goTo(a, best); else { a.dest = null; a.path = null; }
        }
        walkToSeat(a) {
            const s = a.seat, l = s.slide;
            a.state = 'toSeat'; a.mode = 'walk'; this.goTo(a, { floor: s.floor, x: l ? l.xs[0] : s.x, y: l ? l.ys[0] : s.y });
        }
        sitDown(a) {
            a.state = 'eating'; a.mode = 'walk'; a.path = null; a.timer = a.course === 'dessert' ? a.rng.range(3, 7) * 60 : a.eatT; a.ateAt = a.seat.table; a.lean = 0;
            this.satOn[a.floor]++; this.note(a, 'Sat down');
        }
        // Stay on the chair, facing the table; lean in while someone squeezes past behind.
        sit(a, dt) {
            const s = a.seat; let lean = 0;
            if (s.tuck) for (const o of this.sliders[s.floor]) if (o !== a && hyp(o.x - s.x, o.y - s.y) < 0.75) { lean = s.tuck; break; }
            a.lean += clamp(lean - a.lean, -0.35 * dt, 0.35 * dt);
            const dx = s.x + s.fx * a.lean - a.x, dy = s.y + s.fy * a.lean - a.y, d = hyp(dx, dy);
            if (d > 1e-3) { // ease into the chair
                const m = Math.min(d, Math.max(0.15, Math.min(d * 3, 0.8)) * dt);
                if (s.slide || s.tuck) { a.x += dx / d * m; a.y += dy / d * m; } else this.shift(a, dx / d * m, dy / d * m);
            }
            this.turn(a, s.fx, s.fy, dt);
        }
        // May this person start along the row now? Two people cannot pass each other in it.
        rowClear(a, out) {
            const l = a.seat.slide, n = l.xs.length - 1;
            for (const o of this.sliders[a.floor]) {
                const q = o.slide, k = q.seat.slide, near = Math.abs(k.xs[0] - l.xs[0]) + Math.abs(k.ys[0] - l.ys[0]) < 0.5;
                if (near && q.out === out && (out ? Math.abs(q.m - l.len) > 0.65 : q.m > 0.65)) continue; // same way, one behind the other
                const i0 = q.out ? 0 : Math.floor(q.m / k.step), i1 = q.out ? Math.ceil(q.m / k.step) : k.xs.length - 1;
                for (let i = i0; i <= Math.min(i1, k.xs.length - 1); i += 3) for (let j = 0; j <= n; j += 3) if (hyp(k.xs[i] - l.xs[j], k.ys[i] - l.ys[j]) < 0.42) return false;
            }
            return true;
        }
        startSlide(a, out) {
            a.slide = { seat: a.seat, out, m: out ? a.seat.slide.len : 0, v: 0, hold: 0 }; a.mode = 'slide'; a.path = null; a.via = null; a.up = false; a.slowT = 0; a.squeeze = 1; a.lean = 0;
            this.sliders[a.floor].push(a);
        }
        // Sideways along the row. `m` is how far in they are, in metres from the open floor.
        updateSlide(a, dt) {
            const q = a.slide, l = q.seat.slide, end = q.out ? 0 : l.len, x0 = a.x, y0 = a.y;
            let left = Math.abs(end - q.m), block = Infinity;
            for (const o of this.sliders[a.floor]) if (o !== a && o.slide.out === q.out && Math.abs(o.slide.seat.slide.xs[0] - l.xs[0]) + Math.abs(o.slide.seat.slide.ys[0] - l.ys[0]) < 0.5) {
                const gap = q.out ? q.m - o.slide.m : o.slide.m - q.m; if (gap > 0 && gap < block) block = gap; }
            if (q.out && left < 0.5 && q.hold < 3) { // wait for a clear spot to step out onto
                const p = { floor: a.floor, x: l.xs[0], y: l.ys[0] };
                if (this.near(p, 0.36, this._land || (this._land = [])).some(o => o !== a)) { left = Math.max(0, left - 0.4); if (left < 0.02) q.hold += dt; }
            }
            q.v = Math.min(0.62, q.v + 1.5 * dt, Math.max(0.15, left * 2.2), Math.max(0, (block - 0.5) * 2));
            q.m += (q.out ? -1 : 1) * Math.min(q.v * dt, left);
            const k = clamp(q.m / l.step, 0, l.xs.length - 1), i = Math.min(Math.floor(k), l.xs.length - 2), f = k - i;
            const px = l.xs[i] + (l.xs[i + 1] - l.xs[i]) * f, py = l.ys[i] + (l.ys[i + 1] - l.ys[i]) * f, dx = px - a.x, dy = py - a.y, d = hyp(dx, dy), m = Math.min(d, Math.max(0.5, q.v * 1.4) * dt);
            if (d > 1e-6) { a.x += dx / d * m; a.y += dy / d * m; }
            a.vx = (a.x - x0) / dt; a.vy = (a.y - y0) / dt; a.walkT += dt;
            const sp = hyp(a.vx, a.vy);
            if (!q.out && l.len - q.m < 0.45) this.turn(a, q.seat.fx, q.seat.fy, dt); else if (sp > 0.1) this.turn(a, a.vx / sp, a.vy / sp, dt);
            if (Math.abs(end - q.m) < 0.01 && d - m < 0.02) {
                const L = this.sliders[a.floor]; L.splice(L.indexOf(a), 1); a.slide = null; a.mode = 'walk'; a.cell = -1;
                if (q.out) { this.freeSeat(a); this.doneEating(a); } else this.sitDown(a);
            }
        }
        // The dish return on this floor is packed: stay put for a few minutes instead of standing around with a tray.
        dishesJam(a) {
            let any = false;
            for (const s of this.stations) if (s.kind === 'dish' && s.open && s.floor === a.floor) { any = true; if (s.line.members.length + s.coming < s.line.places - 3) return false; }
            if (!any || this.time - a.doneT > 480) return false;
            return true;
        }
        // Finished: get up, if need be along the row.
        getUp(a) {
            if (!a.up) { if (!a.doneT) a.doneT = this.time; if (this.dishesJam(a)) return; a.doneT = 0; }
            if (!a.seat.slide) { this.doneEating(a); return; }
            a.up = true;
            if (this.rowClear(a, true)) { a.state = 'gettingUp'; this.startSlide(a, true); }
        }
        freeSeat(a) { if (a.seat) { if (a.seat.who === a) a.seat.who = null; a.seat = null; } }

        doneEating(a) {
            this.freeSeat(a); a.seated = true;
            if (a.course === 'dessert') { this.leave(a); return; }
            this.bringDishes(a);
        }
        bringDishes(a) {
            const d = this.choose(a, 'dish', true);
            if (d) this.goStation(a, d); else this.afterDishes(a);
        }
        afterDishes(a) {
            if (this.needsRestroom(a, 'dishes')) return;
            const set = this.settings, r = a.rng();
            if (a.rounds < 2) {
                if (r < set.pDessert) { const s = this.choose(a, 'dessert', true); if (s) { a.rounds++; a.course = 'dessert'; this.goStation(a, s); return; } }
                else if (r < set.pDessert + set.pSeconds) { a.rounds++; a.course = 'seconds'; a.eatT *= 0.5; const s = this.choose(a, 'food', true); if (s) { this.note(a, 'Going back for seconds'); this.goStation(a, s); return; } }
            }
            this.leave(a);
        }
        leave(a) {
            this.freeSeat(a);
            if (a.ate && a.wc === 'leave' && this.needsRestroom(a, 'leave')) return;
            a.state = 'leaving'; a.mode = 'walk';
            let best = null, bc = Infinity;
            for (const e of this.world.exits) {
                if (!e.field) e.field = distanceField(this.world.floors[e.floor].grid, e.x, e.y);
                const c = this.costTo(a, e); if (c < bc) { bc = c; best = e; }
            }
            if (!best) { // step-free student on a floor with no elevator, or a broken layout
                if (a.stepFree) { a.stepFree = false; this.leave(a); return; }
                this.goodbye(a); this.stats.forced++; return;
            }
            this.goTo(a, best);
        }
        goodbye(a) {
            const st = this.stats, T = this.time - a.inT;
            this.note(a, a.ate ? 'Went home' : 'Went home without eating');
            a.state = 'gone'; st.left++;
            if (a.ate) { st.visits.push(T); st.waitPer.push(a.waitT); st.walkPer.push(a.walkT); }
            else { st.hungry++; st.dietHungry[a.diet]++; const w = a.hungryWhy || 'lines'; st.hungryWhy[w] = (st.hungryWhy[w] || 0) + 1; }
        }

        // ---------- per-person logic ----------
        updateAgent(a, dt) {
            if (a.mode === 'ride' || a.mode === 'lift' || a.mode === 'inside' || a.mode === 'door' || a.state === 'gone') return;
            if (a.mode === 'slide') { this.updateSlide(a, dt); return; }
            switch (a.state) {
                case 'deciding':
                    a.timer -= dt;
                    if (a.timer <= 0 && !this.needsRestroom(a, 'first')) this.startMeal(a);
                    break;
                case 'toRestroom': {
                    const r = a.room, wait = this.roomWait(r);
                    if (a.lost && a.slowT > 10) { this.afterRestroom(a); break; }
                    if (a.floor !== r.floor || a.via) { this.travel(a, dt); break; }
                    const tail = r.line.at(Math.min(r.line.tailS(a.gap), r.line.maxS));
                    if (!a.saw && hyp(tail.x - a.x, tail.y - a.y) < 4) {
                        a.saw = true;
                        if (r.line.full() || wait > Math.min(480, a.patience * 0.7)) { this.skipRestroom(a, r); break; }
                    }
                    if (!r.line.members.length && !r.passing && r.inside.length < r.stalls && !r.inside.some(o => o.timer < 3) && hyp(r.front.x - a.x, r.front.y - a.y) < 3) { a.joinT = this.time; this.toDoor(a, r); break; }
                    if (this.approach(a, r.line, dt)) { a.state = 'restroomLine'; this.note(a, `Joined the line for ${r.name} (${r.line.members.length - 1} ahead)`); }
                    else if (r.line.full() && a.slowT > 8) this.skipRestroom(a, r);
                    break;
                }
                case 'restroomLine': {
                    a.checkT += dt;
                    if (a.checkT < 5) break;
                    a.checkT = 0;
                    const r = a.room, w = this.time - a.joinT;
                    if (!r.open || (w > a.patience && r.line.members.indexOf(a) > 1)) { this.quitLine(a); this.skipRestroom(a, r); }
                    break;
                }
                case 'toDoor':
                    if (this.travel(a, dt) || (a.slowT > 2 && hyp(a.dest.x - a.x, a.dest.y - a.y) < 0.6)) { a.mode = 'door'; a.state = 'restroom'; a.path = null; a.ride = { out: false, v: 0.4 }; }
                    break;
                case 'browsing':
                    if (this.travel(a, dt)) { a.state = 'looking'; a.timer = a.rng.range(2, 6); }
                    else if (a.slowT > 6 && !a.via) { a.state = 'looking'; a.timer = 1; }
                    break;
                case 'looking': {
                    const b = a.stn.box, dx = b.cx - a.x, dy = b.cy - a.y, l = hyp(dx, dy) || 1;
                    this.turn(a, dx / l, dy / l, dt); a.vx = a.vy = 0;
                    a.timer -= dt;
                    if (a.timer <= 0) {
                        if (a.browse.length) this.nextBrowse(a);
                        else { const s = this.choose(a, 'food', true); if (s) this.goStation(a, s); else this.leaveHungry(a, 'lines'); }
                    }
                    break;
                }
                case 'toLine': {
                    const s = a.stn;
                    if (!s.open) { this.rethink(a, s); break; }
                    if (a.floor !== s.floor || a.via) { this.travel(a, dt); break; }
                    const tail = s.line.at(Math.min(s.line.tailS(a.gap), s.line.maxS));
                    if (!a.saw && hyp(tail.x - a.x, tail.y - a.y) < 5) { // close enough to see how bad it is
                        a.saw = true;
                        const w = this.expectedWait(s), full = s.line.full();
                        const limit = s.kind === 'food' ? a.patience * 0.85 : s.kind === 'dish' ? 1e9 : a.patience * 0.35;
                        if ((w > limit || full) && a.balks < 3) {
                            a.balks++; a.avoid.add(s.id);
                            const first = s.kind === 'food' ? this.choose(a, 'food', true) : null;
                            if (s.kind !== 'food' && s.kind !== 'dish') { s.balked++; this.rethink(a, s); break; }
                            const last = !a.ate && s.kind === 'food' && w > a.patience * 1.7 ? this.quickest(a) : null, alt = full || (first && this.expectedWait(first) < w * 0.75) ? first : last;
                            if (alt) {
                                s.balked++; a.turned = true; this.think(a, 'long:' + s.id, `The line at ${s.name} is too long`, 'bad');
                                this.note(a, `Skipped ${s.name}, line too long`); this.goStation(a, alt); break;
                            }
                            a.avoid.delete(s.id);
                            if (w > a.patience * 1.7 && s.kind === 'food' && !a.ate) { s.balked++; this.leaveHungry(a, 'lines'); break; }
                        }
                    }
                    if (!s.line.members.length && hyp(s.front.x - a.x, s.front.y - a.y) < 4) {
                        const p = this.freeSpot(s, a);
                        if (p) { a.joinT = this.time; this.stepUp(a, s, p); break; }
                    }
                    if (this.approach(a, s.line, dt)) { a.state = 'inLine'; this.note(a, `Joined the line at ${s.name} (${s.line.members.length - 1} ahead)`); }
                    else if (s.line.full() && a.slowT > 8) { a.slowT = 0; if (s.kind === 'food') { s.balked++; a.turned = true; this.think(a, 'long:' + s.id, `The line at ${s.name} is too long`, 'bad'); this.note(a, `No room in the line at ${s.name}`); this.rethink(a, s); } }
                    else if (a.slowT > 15 && s.kind !== 'dish') { a.slowT = 0; s.balked++; this.note(a, `Could not get through to the line at ${s.name}`); this.rethink(a, s); }
                    break;
                }
                case 'inLine': {
                    a.checkT += dt;
                    if (a.checkT < 5) break;
                    a.checkT = 0;
                    const s = a.stn, w = this.time - a.joinT, i = s.line.members.indexOf(a);
                    if (w > a.patience * 0.6 && !a.moaned) { a.moaned = true; this.think(a, 'slow:' + s.id, `I've been in line at ${s.name} for ages`, 'bad'); }
                    if (w < a.patience || i < 2 || s.kind === 'dish') break;
                    const here = (i + 1) * this.perPerson(s);
                    if (s.kind === 'food') {
                        a.avoid.add(s.id);
                        const alt = this.choose(a, 'food', true);
                        if (alt && this.expectedWait(alt) < here * 0.7) { s.gaveUp++; this.quitLine(a); this.note(a, `Gave up on ${s.name}`); this.goStation(a, alt); break; }
                        a.avoid.delete(s.id);
                        if (w > a.patience * 1.5 && here > 60 && !a.ate) { s.gaveUp++; this.quitLine(a); this.leaveHungry(a, 'lines'); }
                    } else { s.gaveUp++; this.quitLine(a); this.rethink(a, s); }
                    break;
                }
                case 'toCounter':
                    if (this.travel(a, dt) || (a.slowT > 2 && hyp(a.dest.x - a.x, a.dest.y - a.y) < 0.6)) {
                        if (a.stn.track) { a.vx = a.vy = 0; this.beginAlong(a, a.stn); break; }
                        const m = Math.max(1, +a.stn.src.serviceMean || 1), sd = Math.max(0, +a.stn.src.serviceSd || 0);
                        a.state = 'serving'; a.vx = a.vy = 0; a.timer = Math.max(m * 0.25, a.rng.gauss(m, sd));
                    }
                    break;
                case 'serving':
                    if (a.spot && !a.along) {
                        const dx = a.spot.x - a.x, dy = a.spot.y - a.y, d = hyp(dx, dy), m = Math.min(d, 0.5 * dt);
                        if (d > 0.01) this.shift(a, dx / d * m, dy / d * m);
                        this.turn(a, a.spot.fx, a.spot.fy, dt);
                    }
                    break;
                case 'waitSeat':
                    a.seatWaitT += dt; this.stats.seatWaitT += dt; a.timer -= dt;
                    if (a.path && (this.travel(a, dt) || a.slowT > 3)) { a.path = null; a.vx = a.vy = 0; a.slowT = 0; a.squeeze = 1; }
                    if (a.timer <= 0) this.findSeat(a);
                    if (a.state === 'waitSeat' && a.seatWaitT > Math.max(120, a.patience)) { // enough: box it up
                        this.stats.toGo++; this.think(a, 'togo', 'No table came free, so I\'m taking my food to go', 'bad'); this.note(a, 'Took the food to go'); this.leave(a);
                    }
                    break;
                case 'toSeat':
                    if (a.lost && a.slowT > 6) { this.freeSeat(a); this.findSeat(a); break; } // no way to get there after all
                    if (a.seat.slide) { // the last stretch is along a row of chairs
                        const d = hyp(a.dest.x - a.x, a.dest.y - a.y);
                        if (!a.via && a.floor === a.seat.floor && d < 1.2 && !this.rowClear(a, false)) { a.vx = a.vy = 0; break; }
                        if (this.travel(a, dt) || (a.slowT > 4 && !a.via && a.floor === a.seat.floor && d < 0.5)) this.startSlide(a, false);
                        break;
                    }
                    if (this.travel(a, dt) || (a.slowT > 4 && !a.via && a.floor === a.seat.floor && hyp(a.seat.x - a.x, a.seat.y - a.y) < 0.7)) { a.vx = a.vy = 0; this.sitDown(a); }
                    break;
                case 'eating':
                    this.sit(a, dt);
                    a.timer -= dt;
                    if (a.timer <= 0) { a.state = 'lingering'; a.timer = a.party.size > 1 && a.course !== 'dessert' ? 360 : 0; }
                    break;
                case 'lingering':
                    this.sit(a, dt);
                    a.timer -= dt; a.checkT += dt;
                    if (a.up) { this.getUp(a); break; } // waiting for the row to clear
                    if (a.timer <= 0 || a.checkT > 1) {
                        a.checkT = 0;
                        // wait for friends who are still eating
                        if (a.timer <= 0 || !a.party.members.some(m => m !== a && ((m.state === 'eating' && m.seat && m.seat.table === a.seat.table)))) this.getUp(a);
                    }
                    break;
                case 'leaving':
                    if (this.travel(a, dt) || (a.slowT > 5 && a.floor === a.dest.floor && hyp(a.dest.x - a.x, a.dest.y - a.y) < 1.2)) this.goodbye(a);
                    else if (a.lost && a.slowT > 20) { this.stats.forced++; this.goodbye(a); }
                    break;
            }
        }

        // ---------- recording ----------
        record(dt) {
            for (const a of this.agents) {
                if (a.mode === 'ride' || a.mode === 'inside' || a.state === 'eating' || a.state === 'lingering' || a.state === 'gone') continue;
                const h = this.heats[a.floor], i = clamp(Math.floor(a.y / HEAT_CELL), 0, h.rows - 1) * h.cols + clamp(Math.floor(a.x / HEAT_CELL), 0, h.cols - 1);
                h.crowd[i] += dt;
                if (a.mode === 'walk' && a.path) { const v = hyp(a.vx, a.vy); h.traffic[i] += v * dt / HEAT_CELL; if (a.state !== 'waitSeat') h.slow[i] += Math.max(0, 1 - v / a.speed) * dt; }
            }
            if (this.time < this.nextSample) return;
            this.nextSample += 20;
            let seated = 0, waiting = 0, walking = 0, riding = 0, restroom = 0;
            const perFloor = this.world.floors.map(() => 0);
            for (const a of this.agents) {
                perFloor[a.floor]++;
                if (a.state === 'eating' || a.state === 'lingering') seated++;
                else if (a.mode === 'line' || a.mode === 'lift' || a.state === 'waitSeat') waiting++;
                else if (a.mode === 'ride') riding++;
                else if (a.mode === 'inside') restroom++;
                else walking++;
            }
            const st = this.stats;
            if (this.agents.length > st.peakInside) { st.peakInside = this.agents.length; st.peakAt = this.time; }
            if (seated > st.peakSeated) st.peakSeated = seated;
            const lines = {}, waits = {};
            for (const s of this.stations) { lines[s.id] = s.line.members.length; waits[s.id] = this.expectedWait(s); }
            this.series.push({ t: this.time, inside: this.agents.length, seated, waiting, walking, riding, restroom, perFloor, lines, waits });
        }

        // ---------- summary ----------
        report() {
            const st = this.stats, mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
            const all = []; for (const s of this.stations) if (s.kind === 'food') for (const w of s.waits) all.push(w);
            return {
                time: this.time, done: this.done, entered: st.entered, left: st.left, fed: st.fed, hungry: st.hungry, hungryWhy: { ...st.hungryWhy },
                forced: st.forced, avgVisit: mean(st.visits), avgWaitTotal: mean(st.waitPer), avgWalk: mean(st.walkPer),
                foodWait: mean(all), foodWaitP90: percentile(all, 0.9), peakInside: st.peakInside, peakAt: st.peakAt, peakSeated: st.peakSeated,
                seats: this.seats.length, seatWaiters: st.seatWaiters, seatWaitT: st.seatWaitT, toGo: st.toGo,
                diets: DIETS.map(d => ({ diet: d, label: DIET_LABEL[d], served: st.dietServed[d], hungry: st.dietHungry[d], wait: mean(st.dietWait[d]),
                    choices: this.stations.filter(s => s.open && s.kind === 'food' && s.menu.some(m => canEat(d, m))).length })),
                stations: this.stations.map(s => ({
                    id: s.id, name: s.name, kind: s.kind, color: s.color, floor: s.floor, style: s.style, servers: s.spots.length, open: s.open, served: s.served,
                    wait: mean(s.waits), waitP90: percentile(s.waits, 0.9), waitMax: s.waits.reduce((a, b) => Math.max(a, b), 0),
                    maxLine: s.maxLine, avgLine: this.time ? s.lineT / this.time : 0, util: s.openT ? s.busyT / s.openT : 0,
                    balked: s.balked, gaveUp: s.gaveUp, bins: s.bins.map(b => b && ({ util: b.open ? b.busy / b.open : 0, line: b.t ? b.line / b.t : 0, served: b.served }))
                })),
                restrooms: this.restrooms.map(r => ({ id: r.id, name: r.name, kind: r.kind, floor: r.floor, open: r.open, used: r.used, wait: mean(r.waits), waitMax: r.waits.reduce((a, b) => Math.max(a, b), 0), maxLine: r.maxLine, gaveUp: r.gaveUp })),
                floors: this.world.floors.map((f, i) => ({
                    id: f.id, name: f.src.name, seats: this.seats.reduce((n, s) => n + (s.floor === i ? 1 : 0), 0),
                    door: this.world.entrances.some(e => e.floor === i), peak: this.series.reduce((m, p) => Math.max(m, p.perFloor[i]), 0), sat: this.satOn[i]
                })),
                connectors: this.connectors.map(c => ({ id: c.id, name: c.name, kind: c.kind, up: c.up, down: c.down, wait: mean(c.waits), waitMax: c.waits.reduce((a, b) => Math.max(a, b), 0) })),
                thoughts: [...this.thoughts.values()].sort((a, b) => b.n - a.n).slice(0, 12).map(t => ({ ...t }))
            };
        }
    }
    const ANGLES = [0, 14, -14, 28, -28, 45, -45, 65, -65, 90, -90].map(d => d * Math.PI / 180);
    const SPEEDS = [1, 0.6, 0.25, 0];

    return {
        VERSION: 3, DIETS, DIET_LABEL, STATE_LABEL, DEFAULT_SETTINGS, BODY,
        Sim, World, findPath, canEat, chairSpots, boxOf, boxPoint, sdBox, percentile, makeRng,
        validate(layout) { return new World(layout).issues; },
        // run to the end without drawing anything
        run(layout, settings, opts) {
            const sim = new Sim(layout, settings, opts), dt = (opts && opts.dt) || 0.2;
            while (!sim.done) sim.step(dt);
            return sim;
        }
    };
}

const DiningEngine = DiningEngineFactory();
DiningEngine.source = '(' + DiningEngineFactory.toString() + ')()';
if (typeof module !== 'undefined') module.exports = { DiningEngine };
