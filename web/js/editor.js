// editor.js - edit mode: drawing and changing the layout.
// The interface App uses is at the bottom and in docs/ARCHITECTURE.md.
//
// Rules this file follows
// - Layout.undo() replaces every object, so nothing here keeps layout objects between
//   events. The selection is a list of {t: type, id} and get() looks the object up.
// - During a drag Layout.data is changed directly. Layout.changed() is called once, when
//   the drag ends. snapshot()/restore() put things back if the drag is abandoned.
// - Distances on a floor are that floor's pixels unless the name ends in M (metres).
'use strict';

const Editor = (() => {
    // =====================================================================
    // Constants and small helpers
    // =====================================================================
    const GAP_M = 0.62, BODY_M = 0.19;     // spacing in line, body clearance (same as the engine)
    const PINE = '#17493B', INK = '#10231d', PAPER = '#fffdf6', GUIDE = '#c2187a', BAD = '#c62f1d';
    const LISTS = { station: 'stations', table: 'tables', wall: 'walls', entrance: 'entrances', exit: 'exits', restroom: 'restrooms' };
    const SIDE = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }, OPP = { n: 's', s: 'n', e: 'w', w: 'e' };
    const SIDE_NAME = { n: 'Top', e: 'Right', s: 'Bottom', w: 'Left' };
    const KIND_NAME = { station: 'Station', table: 'Table', wall: 'Wall', entrance: 'Entrance', exit: 'Exit', restroom: 'Restroom' };
    const DOOR_M = 0.9;      // width of a restroom door
    const hyp = Math.hypot, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), copy = o => JSON.parse(JSON.stringify(o));
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
    const trim = (v, d) => String(+(+v).toFixed(d));

    // Feet and inches come first, with the metric length beside them.
    const feet = m => Layout.feet(m), metric = m => trim(m, m < 10 ? 2 : 1) + ' m', parseLen = (t, unit) => Layout.parseLen(t, unit);
    const lenText = m => feet(m) + ' (' + metric(m) + ')';
    const sizeText = (w, h) => feet(w) + ' × ' + feet(h) + ' (' + trim(w, 2) + ' × ' + trim(h, 2) + ' m)';
    const EITHER = 'You can type 5\'6 or 1.7 m.';

    // =====================================================================
    // State
    // =====================================================================
    let el = null, active = false;
    let tool = 'select', multi = false, sel = [], selPt = -1, hover = null, here = { x: 0, y: 0 };
    let drag = null;      // a pointer drag in progress
    let poly = null;      // points being clicked one by one: {k:'wall'|'line', pts, id, snap}
    let lastAsk = null;   // the card or drawing the phone panel was last raised for
    let card = null;      // a question or a flow shown at the top of the panel: {k, ...}
    let clip = null, pastes = 0, guides = [], ping = null, tapWatch = null, quietUntil = 0;
    let pending = null, nudgeTimer = 0;   // snapshot from before an unfinished field edit or arrow-key nudge
    let touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, showBelow = true, confirmDelete = false, mine = 0;
    let made = { rect: { w: 1.6, h: 0.8, rot: 0, seats: 0 }, round: { w: 1.2, h: 1.2, rot: 0, seats: 0 } }; // last table sizes (m)

    const app = () => typeof App !== 'undefined' ? App : {};
    const toast = t => { if (app().toast) App.toast(t); };
    const scale = () => Render.view.scale || 1;
    const data = () => Layout.data;
    const floorNo = () => clamp(Render.floor | 0, 0, data().floors.length - 1);
    const floor = () => data().floors[floorNo()];
    const canvas = () => Render.canvas || document.querySelector('canvas');
    const same = (a, b) => !!a && !!b && a.t === b.t && a.id === b.id;
    const isSel = r => sel.some(s => same(s, r));

    // ---------- looking things up ----------
    // For a connector, get() returns the end that stands on the floor.
    function get(r, f) {
        f = f || floor();
        if (!r) return null;
        if (r.t === 'connector') { const c = conn(r.id); return c && c.ends.find(e => e.floor === f.id) || null; }
        return f[LISTS[r.t]].find(o => o.id === r.id) || null;
    }
    const conn = id => data().connectors.find(c => c.id === id) || null;
    const one = t => sel.length === 1 && (!t || sel[0].t === t) ? get(sel[0]) : null;
    function items(f) {
        const out = [];
        for (const t in LISTS) for (const o of f[LISTS[t]]) out.push({ t, id: o.id, o });
        for (const c of data().connectors) for (const e of c.ends) if (e.floor === f.id) out.push({ t: 'connector', id: c.id, o: e });
        return out;
    }
    const nameOf = r => r.t === 'connector' ? conn(r.id).name : r.t === 'table' || r.t === 'wall' ? KIND_NAME[r.t] : get(r).name;

    // ---------- geometry (px) ----------
    const box = o => DiningEngine.boxOf(o, 1), at = DiningEngine.boxPoint;
    const toLocal = (b, x, y) => { x -= b.cx; y -= b.cy; return { x: x * b.ux + y * b.uy, y: -x * b.uy + y * b.ux }; };
    const square = o => Math.abs(((o.rot || 0) % 90 + 90) % 90) < 0.01;
    const lineLen = p => { let l = 0; for (let i = 1; i < p.length; i++) l += hyp(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y); return l; };
    function segDist(a, b, x, y) {
        const dx = b.x - a.x, dy = b.y - a.y, q = dx * dx + dy * dy, t = q ? clamp(((x - a.x) * dx + (y - a.y) * dy) / q, 0, 1) : 0;
        return hyp(x - a.x - dx * t, y - a.y - dy * t);
    }
    const pathDist = (pts, x, y) => { let d = Infinity; for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(pts[i - 1], pts[i], x, y)); return d; };
    function dist(o, x, y) { // below zero = inside
        if (o.pts) return pathDist(o.pts, x, y) - o.thick / 2;
        if (o.w == null) return hyp(x - o.x, y - o.y) - 0.45 * floor().pxPerMeter;
        const b = box(o);
        return o.shape === 'round' ? hyp(x - b.cx, y - b.cy) - (b.hw + b.hh) / 2 : DiningEngine.sdBox(b, x, y);
    }
    const area = o => o.pts ? lineLen(o.pts) * o.thick : o.w == null ? 0 : o.w * o.h;
    function bounds(o) {
        if (o.pts) {
            const X = o.pts.map(p => p.x), Y = o.pts.map(p => p.y), t = o.thick / 2;
            return { l: Math.min(...X) - t, r: Math.max(...X) + t, t: Math.min(...Y) - t, b: Math.max(...Y) + t };
        }
        if (o.w == null) return { l: o.x, r: o.x, t: o.y, b: o.y };
        const b = box(o), ex = Math.abs(b.hw * b.ux) + Math.abs(b.hh * b.uy), ey = Math.abs(b.hw * b.uy) + Math.abs(b.hh * b.ux);
        return { l: b.cx - ex, r: b.cx + ex, t: b.cy - ey, b: b.cy + ey };
    }
    const union = L => L.reduce((a, b) => ({ l: Math.min(a.l, b.l), r: Math.max(a.r, b.r), t: Math.min(a.t, b.t), b: Math.max(a.b, b.b) }));
    const centre = o => { const b = bounds(o); return { x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 }; };
    const clampPt = (p, f) => ({ x: clamp(p.x, 0, f.width), y: clamp(p.y, 0, f.height) });
    const inFloor = p => clampPt(p, floor());

    // ---------- moving, turning, resizing ----------
    // Put `o` where the copy `o0` was, shifted. A station takes its line along.
    function shift(o, o0, dx, dy) {
        if (o.pts) { o.pts.forEach((p, i) => { p.x = o0.pts[i].x + dx; p.y = o0.pts[i].y + dy; }); return; }
        o.x = o0.x + dx; o.y = o0.y + dy;
        if (o.queue) o.queue.forEach((p, i) => { p.x = o0.queue[i].x + dx; p.y = o0.queue[i].y + dy; });
    }
    function turnTo(o, o0, deg) {
        o.rot = +(((deg % 360) + 360) % 360).toFixed(2);
        if (!o.queue) return;
        const b = box(o0), a = (o.rot - (o0.rot || 0)) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        o.queue.forEach((p, i) => { const x = o0.queue[i].x - b.cx, y = o0.queue[i].y - b.cy; p.x = b.cx + x * c - y * s; p.y = b.cy + x * s + y * c; });
    }
    const frontSide = o => Layout.frontSide(o);
    const isWalk = o => o.style === 'walkalong';
    const walkOf = (o, f, end) => Layout.walkOf(f, o, end);
    // How far the front of the line is from where people start, in metres.
    const frontGap = (s, f) => { const w = walkOf(s, f); return hyp(s.queue[0].x - w.start.x, s.queue[0].y - w.start.y) / f.pxPerMeter; };
    // After a counter changes size, keep the line the same distance from the edge it serves.
    function keepLine(o, o0) {
        if (!o.queue) return;
        const s = SIDE[frontSide(o0)], a = box(o0), b = box(o);
        if (isWalk(o0)) { // and at the end where people start
            const w = walkOf(o0, floor()), s = SIDE[w.side], k = w.endDir[w.end], c = q => at(q, (s[0] + k[0]) * q.hw, (s[1] + k[1]) * q.hh), p = c(a), q = c(b);
            o.queue.forEach((z, i) => { z.x = o0.queue[i].x + q.x - p.x; z.y = o0.queue[i].y + q.y - p.y; }); return;
        }
        const e = (q) => at(q, s[0] * q.hw, s[1] * q.hh), p = e(a), q = e(b), n = { x: s[0] * a.ux - s[1] * a.uy, y: s[0] * a.uy + s[1] * a.ux };
        const d = (q.x - p.x) * n.x + (q.y - p.y) * n.y;
        o.queue.forEach((p, i) => { p.x = o0.queue[i].x + n.x * d; p.y = o0.queue[i].y + n.y * d; });
    }
    function resizeCentred(o, w, h) {
        const o0 = copy(o), cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        o.w = w; o.h = h; o.x = cx - w / 2; o.y = cy - h / 2;
        keepLine(o, o0);
    }

    // ---------- restrooms ----------
    const doorLen = o => o.side === 'n' || o.side === 's' ? o.w : o.h;
    const doorPoint = (o, out) => { const b = box(o), n = SIDE[o.side], t = (o.doorAt - 0.5) * doorLen(o); return n[0] ? at(b, n[0] * (b.hw + (out || 0)), t) : at(b, t, n[1] * (b.hh + (out || 0))); };
    function placeDoor(o, m, side, frac) { // the door never sticks out past a corner
        o.side = side; const half = Math.min(0.5, DOOR_M / 2 * m / doorLen(o)); o.doorAt = +clamp(frac, half, 1 - half).toFixed(4);
    }
    // What stands right outside the door, if anything.
    function doorBlock(o, f) {
        const m = f.pxPerMeter, p = doorPoint(o, 0.45 * m), r = 0.2 * m;
        if (p.x < r || p.y < r || p.x > f.width - r || p.y > f.height - r) return 'the edge of the plan';
        const k = blockAt(obstacles(f).filter(q => q.o !== o), p.x, p.y, r); return k ? k.what : '';
    }

    // ---------- putting things back ----------
    function snapshot(from) {
        const d = from || data();
        return { connectors: copy(d.connectors), floors: d.floors.map(f => { // pictures are shared, not copied
            const c = { ...f, image: { ...f.image } };
            for (const t in LISTS) c[LISTS[t]] = copy(f[LISTS[t]]);
            return c;
        }) };
    }
    function restore(s) { const c = snapshot(s); data().floors = c.floors; data().connectors = c.connectors; repaint(); }
    function before(snap, r) { // the item as it was in the snapshot
        const f = snap.floors[floorNo()];
        if (r.t === 'connector') return snap.connectors.find(c => c.id === r.id).ends.find(e => e.floor === f.id);
        return f[LISTS[r.t]].find(o => o.id === r.id);
    }

    function commit() {
        clearTimeout(nudgeTimer); pending = null; mine++;
        try { Layout.changed('layout'); } finally { mine--; }
        refresh();
    }
    function flush() { if (pending) commit(); }
    function blurPanel() { const a = document.activeElement; if (el && a && a !== el && el.contains(a) && a.blur) a.blur(); }

    // =====================================================================
    // The engine's view of the layout: real line shape, serving spots, problems
    // =====================================================================
    let world = null, worldKeys = {}, worldTimer = 0, ownIssues = [];
    const stationKeyOn = (s, f) => JSON.stringify([s.x, s.y, s.w, s.h, s.rot, s.servers, s.style, s.startEnd, s.queue, f.pxPerMeter]);
    const stationKey = s => stationKeyOn(s, floor());
    const connKey = c => JSON.stringify([c.ends, c.travelSec, c.kind]);
    function askWorld() {
        clearTimeout(worldTimer);
        if (!active) return;
        worldTimer = setTimeout(() => {
            if (drag || poly) return askWorld();
            const need = one('station') || one('connector') || !Array.isArray(app().issues);
            if (!need) return;
            try {
                world = new DiningEngine.World(data()); ownIssues = world.issues; worldKeys = {};
                data().floors.forEach(f => f.stations.forEach(s => { worldKeys[s.id] = stationKeyOn(s, f); }));
                data().connectors.forEach(c => { worldKeys[c.id] = connKey(c); });
            } catch (e) { world = null; ownIssues = []; }
            syncPanel(); renderProblems(); redraw();
        }, 220);
    }
    // What the engine made of this station, if that is still up to date.
    const engineStation = s => world && worldKeys[s.id] === stationKey(s) ? world.stations.find(x => x.id === s.id) || null : null;
    const engineConn = c => world && worldKeys[c.id] === connKey(c) ? world.connectors.find(x => x.id === c.id) || null : null;
    const issues = () => Array.isArray(app().issues) ? App.issues : ownIssues;
    const redraw = () => { Render.need = true; };
    const repaint = () => { if (Render.invalidate) Render.invalidate(); redraw(); };     // the layout itself changed on screen

    // Things a person cannot walk through, for quick checks while dragging.
    function obstacles(f, own) {
        const out = [];
        for (const { t, o } of items(f)) {
            if (t === 'entrance' || t === 'exit') continue;
            const b = bounds(o), c = conn2(t, o);
            out.push({ o, x: (b.l + b.r) / 2, y: (b.t + b.b) / 2, R: hyp(b.r - b.l, b.b - b.t) / 2,
                what: t === 'station' ? (own && o.id === own ? 'its own counter' : '“' + o.name + '”') : t === 'connector' ? (c || 'the stairs') : t === 'wall' ? (o.stairwell ? 'the stairs' : 'a wall') : t === 'restroom' ? '“' + o.name + '”' : 'a table' });
        }
        return out;
    }
    const conn2 = (t, o) => { if (t !== 'connector') return ''; const c = data().connectors.find(c => c.ends.includes(o)); return c ? '“' + c.name + '”' : ''; };
    function blockAt(obs, x, y, r) { for (const k of obs) if (hyp(x - k.x, y - k.y) < k.R + r && dist(k.o, x, y) < r) return k; return null; }
    // Walk along a line of points and report where it runs into something.
    function scan(pts, f, own) {
        const m = f.pxPerMeter, obs = obstacles(f, own), r = BODY_M * m, bad = [];
        let s = 0, hit = null, run = null;
        const step = 0.12 * m, look = (x, y, d) => {
            const k = blockAt(obs, x, y, r) || (x < r || y < r || x > f.width - r || y > f.height - r ? { what: 'the edge of the plan' } : null);
            if (k) { if (!hit) hit = { s: d / m, what: k.what }; if (!run) bad.push(run = []); run.push({ x, y }); } else run = null;
        };
        look(pts[0].x, pts[0].y, 0);
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i], L = hyp(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / step));
            for (let k = 1; k <= n; k++) look(a.x + (b.x - a.x) * k / n, a.y + (b.y - a.y) * k / n, s + L * k / n);
            s += L;
        }
        return { len: s / m, hit, bad };
    }
    function lineInfo(s, f) {
        const sc = scan(s.queue, f, s.id), used = sc.hit ? sc.hit.s : sc.len;
        const from = DiningEngine.sdBox(box(s), s.queue[0].x, s.queue[0].y) / f.pxPerMeter;
        return { ...sc, room: Math.floor(used / GAP_M + 1e-6) + 1, from };
    }
    function lineWarnings(s, f) {
        const i = lineInfo(s, f), out = [];
        if (i.hit && i.hit.s === 0) out.push('The front of the line is up against ' + i.hit.what + '. Drag FRONT onto open floor.');
        else if (i.hit) out.push('The line runs into ' + i.hit.what + ' after ' + plural(i.room, 'person', 'people') + '. Drag a corner to go around it.');
        if (isWalk(s)) { /* frontOffer() says so, with a button */ }
        else if (i.from > 2.5) out.push('The front of the line is ' + lenText(i.from) + ' away from the counter.');
        else if (i.from < 0.6 && !(i.hit && i.hit.s === 0)) out.push('The front of the line is very close to the counter. Leave about 3 feet (1 m) so people can step up.');
        for (const q of issues()) if (q.ref === s.id && q.code !== 'queue-blocked' && q.code !== 'walk-line-far' && engineStation(s)) out.push(q.msg);
        return out;
    }

    // =====================================================================
    // Snapping
    // =====================================================================
    const reach = () => (touch ? 9 : 6) / scale();
    function snapTargets(skip) {
        const X = [], Y = [], f = floor();
        for (const r of items(f)) {
            if (skip.some(s => same(s, r))) continue;
            const o = r.o;
            if (o.pts) { for (const p of o.pts) { X.push({ v: p.x, k: 'e', a: p.y, b: p.y }); Y.push({ v: p.y, k: 'e', a: p.x, b: p.x }); } continue; }
            const b = bounds(o), cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2;
            X.push({ v: cx, k: 'c', a: b.t, b: b.b }); Y.push({ v: cy, k: 'c', a: b.l, b: b.r });
            if (o.w != null && square(o)) {
                X.push({ v: b.l, k: 'e', a: b.t, b: b.b }, { v: b.r, k: 'e', a: b.t, b: b.b });
                Y.push({ v: b.t, k: 'e', a: b.l, b: b.r }, { v: b.b, k: 'e', a: b.l, b: b.r });
            }
        }
        return { X, Y };
    }
    // Best small correction so that one of `mine` ({v, k}) lands on a target near lo..hi.
    function nearest(T, mineV, lo, hi) {
        const lim = reach(), far = 8 * floor().pxPerMeter;
        let best = null;
        for (const t of T) {
            const gap = Math.max(0, t.a - hi, lo - t.b); if (gap > far) continue;
            for (const m of mineV) {
                if (m.k !== t.k && m.k !== '*') continue;
                const d = t.v - m.v, score = Math.abs(d) + gap / far * lim * 0.4;
                if (Math.abs(d) <= lim && (!best || score < best.score)) best = { d, score, t };
            }
        }
        return best;
    }
    const guideX = (t, lo, hi) => guides.push({ x1: t.v, x2: t.v, y1: Math.min(t.a, lo), y2: Math.max(t.b, hi) });
    const guideY = (t, lo, hi) => guides.push({ y1: t.v, y2: t.v, x1: Math.min(t.a, lo), x2: Math.max(t.b, hi) });
    function snapMove(T, b, edges) {
        const ex = edges ? [{ v: b.l, k: 'e' }, { v: b.r, k: 'e' }] : [], ey = edges ? [{ v: b.t, k: 'e' }, { v: b.b, k: 'e' }] : [];
        const x = nearest(T.X, [...ex, { v: (b.l + b.r) / 2, k: 'c' }], b.t, b.b), y = nearest(T.Y, [...ey, { v: (b.t + b.b) / 2, k: 'c' }], b.l, b.r);
        const dx = x ? x.d : 0, dy = y ? y.d : 0;
        if (x) guideX(x.t, b.t + dy, b.b + dy);
        if (y) guideY(y.t, b.l + dx, b.r + dx);
        return { dx, dy };
    }
    // Snap a single point: Shift = 45 degree steps from `from`; otherwise line up with refs and targets.
    function snapPoint(p, ev, refs, T, from) {
        guides = [];
        if (ev && ev.altKey) return inFloor(p);
        if (ev && ev.shiftKey && from) {
            const a = Math.round(Math.atan2(p.y - from.y, p.x - from.x) / (Math.PI / 4)) * Math.PI / 4, d = (p.x - from.x) * Math.cos(a) + (p.y - from.y) * Math.sin(a);
            return inFloor({ x: from.x + Math.cos(a) * d, y: from.y + Math.sin(a) * d });
        }
        const out = { ...p }, lim = reach();
        for (const r of refs || []) if (r && hyp(r.x - p.x, r.y - p.y) < lim * 1.4) return { x: r.x, y: r.y };
        let bx = null, by = null;
        for (const r of refs || []) {
            if (!r) continue;
            if (Math.abs(r.x - p.x) < lim && (!bx || Math.abs(r.x - p.x) < Math.abs(bx.x - p.x))) bx = r;
            if (Math.abs(r.y - p.y) < lim && (!by || Math.abs(r.y - p.y) < Math.abs(by.y - p.y))) by = r;
        }
        if (bx) out.x = bx.x; if (by) out.y = by.y;
        if (T) {
            const x = !bx && nearest(T.X, [{ v: p.x, k: '*' }], p.y, p.y), y = !by && nearest(T.Y, [{ v: p.y, k: '*' }], p.x, p.x);
            if (x) { out.x = x.t.v; guideX(x.t, out.y, out.y); }
            if (y) { out.y = y.t.v; guideY(y.t, out.x, out.x); }
        }
        if (bx) guides.push({ x1: bx.x, x2: bx.x, y1: Math.min(bx.y, out.y), y2: Math.max(bx.y, out.y) });
        if (by) guides.push({ y1: by.y, y2: by.y, x1: Math.min(by.x, out.x), x2: Math.max(by.x, out.x) });
        return inFloor(out);
    }

    // =====================================================================
    // What is under the pointer
    // =====================================================================
    function hit(p) {
        const tol = (touch ? 14 : 4) / scale();
        let best = null;
        for (const r of items(floor())) {
            const d = dist(r.o, p.x, p.y);
            if (d > tol) continue;
            // inside beats nearly inside; then small things win over big ones
            const rank = d <= 0 ? [0, area(r.o)] : [1, d];
            if (!best || rank[0] < best.rank[0] || (rank[0] === best.rank[0] && rank[1] <= best.rank[1])) best = { t: r.t, id: r.id, rank };
        }
        if (!best && sel.length === 1) { const o = get(sel[0]); if (o && o.w != null) { const q = frame(o), l = toLocal(q.b, p.x, p.y); if (Math.abs(l.x) <= q.hw && Math.abs(l.y) <= q.hh) best = sel[0]; } }
        if (!best) for (const s of floor().stations) if (pathDist(s.queue, p.x, p.y) < tol * 1.6) best = { t: 'station', id: s.id };
        return best ? { t: best.t, id: best.id } : null;
    }
    // The selection frame. Small things get a bigger one so that handles never cover them.
    function frame(o) {
        const k = 1 / scale(), b = box(o), min = (touch ? 20 : 12) * k, pad = 7 * k;
        return { b, hw: Math.max(b.hw, min) + pad, hh: Math.max(b.hh, min) + pad };
    }
    const ptsOf = (r, o) => r.t === 'station' ? o.queue : o.pts || null;
    const isLoop = p => p.length > 3 && hyp(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) < 0.5;
    function handles() {
        const out = [], r = sel[0], o = sel.length === 1 && tool === 'select' && !multi && !poly && !(drag && drag.k === 'marquee') ? get(r) : null;
        if (!o) return out;
        const k = 1 / scale(), pts = ptsOf(r, o);
        if (o.w != null) {
            const q = frame(o), T = (touch ? 40 : 18) * k, thinW = q.hw < T, thinH = q.hh < T;
            const add = (hx, hy) => out.push({ k: 'size', hx, hy, ...at(q.b, hx * q.hw, hy * q.hh) });
            const round = o.shape === 'round', bar = touch && thinW !== thinH && !round;
            if (!bar) for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) add(x, y);
            if (!round) {
                if (!thinW || bar) { add(0, -1); add(0, 1); }
                if (!thinH || bar) { add(-1, 0); add(1, 0); }
            }
            const d = (touch ? 38 : 27) * k, out1 = (n, more) => at(q.b, n[0] * (q.hw + d + (more || 0)), n[1] * (q.hh + d + (more || 0)));
            const turn = (n, more) => out.push({ k: 'turn', n, ...out1(n, more) });
            if (r.t === 'connector') { for (const s in SIDE) out.push({ k: 'side', side: s, ...out1(SIDE[s]) }); }
            else if (r.t === 'restroom') { // the button on the door's side slides along with the door
                for (const s in SIDE) if (s !== o.side) out.push({ k: 'side', side: s, ...out1(SIDE[s]) });
                out.push({ k: 'door', ...doorPoint(o, d + 7 * k) });
                const s = o.side === 'n' ? 's' : 'n'; turn(SIDE[s], (touch ? 46 : 27) * k);
            } else if (r.t === 'station' && isWalk(o)) {
                const w = walkOf(o, floor());
                for (const e of ['left', 'right']) out.push({ k: 'end', end: e, on: e === w.end, n: w.endDir[e], ...out1(w.endDir[e]) });
                turn(SIDE[OPP[w.side]]);
            } else turn(r.t === 'station' && frontSide(o) === 'n' ? SIDE.s : SIDE.n);
        }
        if (pts) {
            const loop = isLoop(pts), n = pts.length - (loop ? 1 : 0);
            for (let i = 0; i < n; i++) out.push({ k: 'pt', i, x: pts[i].x, y: pts[i].y });
            for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1], b = pts[i];
                if (hyp(a.x - b.x, a.y - b.y) / k > (touch ? 70 : 38)) out.push({ k: 'mid', i, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
            }
        }
        return out;
    }
    function hitHandle(p) {
        const k = scale(), R = touch ? 22 : 10, bias = { pt: 4, side: 2, door: 3, end: 2, mid: -1, size: 0, turn: 1 };
        let best = null, bs = Infinity;
        for (const h of handles()) {
            const d = hyp(h.x - p.x, h.y - p.y) * k, lim = ['side', 'door', 'end'].includes(h.k) ? R + 3 : R;
            if (d <= lim && d - bias[h.k] < bs) { bs = d - bias[h.k]; best = h; }
        }
        return best;
    }

    // =====================================================================
    // Selection and tools
    // =====================================================================
    function select(list, keepPt) {
        flush();
        if (list.length && !same(list[0], sel[0])) toTop();
        sel = list; if (!keepPt) selPt = -1; confirmDelete = false;
        renderMain(); askWorld(); redraw();
    }
    const toTop = () => { if (el) el.scrollTop = 0; };
    function setTool(t) {
        flush(); dropPoly(); drag = null; guides = [];
        tool = t; multi = false; selPt = -1;
        if (card && !['connect'].includes(card.k)) card = null;
        if (t === 'line') { const s = one('station'); if (s) startRedraw(s.id); }
        else if (t !== 'select') sel = [];
        toTop(); renderTools(); renderMain(); redraw();
        if (t !== 'select' && el && el.clientHeight < 90) toast(hintText());     // phone with the panel folded away
    }
    function dropPoly() { // abandon points that were being clicked
        if (!poly) return;
        if (poly.snap) restore(poly.snap);
        poly = null; guides = []; quietUntil = Date.now() + 450;
    }
    function startRedraw(id) {
        dropPoly(); tool = 'line'; multi = false; sel = [{ t: 'station', id }]; selPt = -1;
        poly = { k: 'line', id, pts: [], snap: null };
        toTop(); renderTools(); renderMain(); redraw();
    }
    function finishPoly() {
        if (!poly) return;
        const k = poly.k, pts = poly.pts;
        if (pts.length < 2) { toast(k === 'line' ? 'Click at least two points: the front of the line, then where it goes.' : 'Click at least two points to make a wall.'); return; }
        const f = floor(); quietUntil = Date.now() + 450;
        if (k === 'line') {
            const s = get({ t: 'station', id: poly.id }); if (s) s.queue = pts.map(p => ({ ...p }));
            poly = null; tool = 'select'; guides = []; commit(); renderAll();
        } else {
            const w = Layout.makeWallLine(pts.map(p => ({ ...p })), poly.thick); f.walls.push(w);
            poly = null; guides = []; sel = [{ t: 'wall', id: w.id }]; commit(); renderAll();
        }
    }
    function livePoly() { // show the line being redrawn as if it were real
        if (!poly || poly.k !== 'line' || !poly.pts.length) return;
        if (!poly.snap) poly.snap = snapshot();
        const s = get({ t: 'station', id: poly.id }); if (!s) { poly = null; return; }
        const p = poly.pts, tip = poly.tip && hyp(poly.tip.x - p[p.length - 1].x, poly.tip.y - p[p.length - 1].y) > 1 ? poly.tip : null;
        s.queue = [...p, tip || { x: p[p.length - 1].x + 1, y: p[p.length - 1].y }].map(q => ({ x: q.x, y: q.y }));
    }
    function polyPoint(p, ev) { // where the next point would go
        const pts = poly.pts, prev = pts[pts.length - 1];
        if (poly.k === 'line') {
            const q = snapPoint(p, ev, [prev], null, prev);
            if (!pts.length) { // the first person needs room to step up to the counter
                const s = get({ t: 'station', id: poly.id }), m = floor().pxPerMeter; if (!s) return q;
                const b = box(s), d = DiningEngine.sdBox(b, q.x, q.y) / m;
                if (d < 0.7) {
                    // on the counter itself: keep to the side the line is on now
                    const l = toLocal(b, q.x, q.y), n = SIDE[frontSide(d < 0 ? s : { ...s, queue: [q] })];
                    return inFloor(n[0] ? at(b, n[0] * (b.hw + 1.1 * m), clamp(l.y, -b.hh, b.hh)) : at(b, clamp(l.x, -b.hw, b.hw), n[1] * (b.hh + 1.1 * m)));
                }
            }
            return q;
        }
        const ends = []; for (const w of floor().walls) if (w.pts) ends.push(...w.pts);
        const close = ends.filter(e => hyp(e.x - p.x, e.y - p.y) < reach() * 1.4);
        return snapPoint(p, ev, [...pts.slice(0, 1), prev, ...close], poly.T, prev);
    }
    function addPolyPoint(p) {
        const pts = poly.pts, last = pts[pts.length - 1], near = (touch ? 16 : 6) / scale();
        if (last && hyp(last.x - p.x, last.y - p.y) < near) { if (pts.length > 1) finishPoly(); return; }
        if (poly.k === 'wall' && pts.length > 2 && hyp(pts[0].x - p.x, pts[0].y - p.y) < near * 1.6) { pts.push({ ...pts[0] }); finishPoly(); return; }
        pts.push({ x: p.x, y: p.y }); poly.tip = null; livePoly(); renderMain(); repaint();
    }
    function removePoint(r, i) {
        const o = get(r), pts = o && ptsOf(r, o); if (!pts || i < 0 || i >= pts.length) return;
        flush();
        const loop = isLoop(pts);
        if (pts.length - (loop ? 1 : 0) <= 2) { toast(r.t === 'station' ? 'A line needs at least two points.' : 'A wall needs at least two points.'); return; }
        pts.splice(i, 1); if (loop && i === 0) pts[pts.length - 1] = { ...pts[0] };
        selPt = -1; commit(); renderMain();
    }

    // ---------- making new things ----------
    const freeName = (list, base) => { const used = new Set(list.map(o => o.name)); if (!used.has(base)) return base; let n = 2; while (used.has(base + ' ' + n)) n++; return base + ' ' + n; };
    const metres = (w, h) => { const m = floor().pxPerMeter; return { w: w * m, h: h * m }; };
    function createBox(kind, r, clicked) {
        const f = floor(), m = f.pxPerMeter;
        if (kind === 'station') {
            const s = Layout.makeStation(f, r, { name: freeName(f.stations, 'New station') });
            const side = bestSide(f, s, s.id, 1.6); s.queue = lineShape(f, s, side, 0);
            f.stations.push(s); tool = 'select'; sel = [{ t: 'station', id: s.id }];
        } else if (kind === 'table' || kind === 'round') {
            const g = made[kind === 'round' ? 'round' : 'rect'];
            const t = Layout.makeTable(r, { shape: kind === 'round' ? 'round' : 'rect', seats: clicked ? g.seats : 0, rot: clicked ? g.rot : 0 });
            if (clicked && g.sides) t.sides = g.sides;
            f.tables.push(t); sel = [{ t: 'table', id: t.id }]; remember(t);
        } else if (kind === 'wall') {
            const w = Layout.makeWall(r); f.walls.push(w); sel = [{ t: 'wall', id: w.id }];
        } else if (kind === 'restroom') {
            const o = Layout.makeRestroom(r, 's'); placeDoor(o, m, bestSide(f, o, null, 1.2), 0.5);
            f.restrooms.push(o); tool = 'select'; sel = [{ t: 'restroom', id: o.id }];
        } else { startConnector(kind, r); return; }
        commit(); renderAll();
        if (kind === 'station' && scale() * m < 3) toast('Zoom in to see the line for this station.');
    }
    const remember = t => { const m = floor().pxPerMeter; made[t.shape] = { w: t.w / m, h: t.h / m, rot: t.rot || 0, seats: t.seats, sides: t.sides }; };
    function createDoor(kind, p) {
        const f = floor(), list = f[LISTS[kind]], o = { id: Layout.uid(kind === 'exit' ? 'out' : 'in'), name: freeName(list, KIND_NAME[kind]), x: p.x, y: p.y };
        if (kind === 'entrance') o.weight = 1;
        list.push(o); tool = 'select'; sel = [{ t: kind, id: o.id }]; commit(); renderAll();
    }
    // Ready-made line shapes. how: 0 straight out, 1 and -1 along the counter.
    function lineShape(f, s, side, how) {
        const m = f.pxPerMeter, b = box(s), n = SIDE[side], out = 1.1 * m, half = n[0] ? b.hh : b.hw, len = Math.max(6 * m, half * 2);
        const P = (along, away) => n[0] ? at(b, n[0] * (b.hw + away), along) : at(b, along, n[1] * (b.hh + away));
        if (!how) return [P(0, out), P(0, 6 * m)].map(p => clampPt(p, f));
        const start = -how * Math.max(0, half - 0.35 * m);
        return [P(start, out), P(start + how * len, out)].map(p => clampPt(p, f));
    }
    // The side of a box with the most open floor in front of it.
    function bestSide(f, o, skipId, depthM, short) {
        const m = f.pxPerMeter, b = box(o), obs = obstacles(f).filter(k => k.o !== o && k.o.id !== skipId);
        let best = 's', bs = -Infinity;
        for (const s of 'snew') {
            const n = SIDE[s], half = n[0] ? b.hh : b.hw; let sc = 0;
            for (let d = 0.5; d <= (depthM || 1.2); d += 0.5) for (const k of [-0.6, 0, 0.6]) {
                const p = n[0] ? at(b, n[0] * (b.hw + d * m), k * half) : at(b, k * half, n[1] * (b.hh + d * m));
                let c = Math.min(p.x, p.y, f.width - p.x, f.height - p.y);
                for (const q of obs) if (c > 0 && hyp(p.x - q.x, p.y - q.y) < q.R + m) c = Math.min(c, dist(q.o, p.x, p.y));
                sc += clamp(c / m, -0.2, 0.6);
            }
            if (short && (n[0] ? b.hh < b.hw : b.hw < b.hh)) sc += 1;   // stairs usually open on a short side
            if (sc > bs + 1e-6) { bs = sc; best = s; }
        }
        return best;
    }

    // ---------- stairs and elevators ----------
    function startConnector(kind, r) {
        const f = floor(), others = data().floors.filter(g => g.id !== f.id);
        if (others.length === 1) { placeConnector(kind, r, f.id, others[0].id); commit(); renderAll(); return; }
        tool = 'select'; sel = [];
        toTop(); card = others.length ? { k: 'pickFloor', kind, r, from: f.id } : { k: 'needFloor', kind, r, from: f.id };
        renderAll();
    }
    function placeConnector(kind, r, fromId, toId) {
        const a = Layout.floor(fromId), b = Layout.floor(toId), up = Layout.floorIndex(fromId) < Layout.floorIndex(toId);
        const k = (up ? 1 : a.pxPerMeter / b.pxPerMeter), lowR = up ? r : { x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k };
        const c = Layout.makeConnector(kind, up ? fromId : toId, up ? toId : fromId, lowR, 's');
        const from = c.ends.find(e => e.floor === fromId), to = c.ends.find(e => e.floor === toId);
        from.side = bestSide(a, from, null, 1.2, kind === 'stairs');
        const want = kind === 'stairs' ? OPP[from.side] : from.side;
        to.side = sideClear(b, to, want) ? want : bestSide(b, to, null, 1.2, kind === 'stairs');
        data().connectors.push(c); tool = 'select'; card = null; sel = [{ t: 'connector', id: c.id }];
        return c;
    }
    function sideClear(f, o, s) {
        const m = f.pxPerMeter, b = box(o), n = SIDE[s], obs = obstacles(f).filter(k => k.o !== o), p = at(b, n[0] * (b.hw + 0.5 * m), n[1] * (b.hh + 0.5 * m));
        return p.x > 0.3 * m && p.y > 0.3 * m && p.x < f.width - 0.3 * m && p.y < f.height - 0.3 * m && !blockAt(obs, p.x, p.y, 0.25 * m);
    }
    const touching = (a, b, pad) => { const p = bounds(a), q = bounds(b); return p.l < q.r + pad && p.r > q.l - pad && p.t < q.b + pad && p.b > q.t - pad; };
    // Stairs the plan shows on floor i that do not work as stairs yet.
    function drawnStairs(i) {
        const f = data().floors[i]; if (!f || !data().floors[i + 1]) return [];
        return f.walls.filter(w => w.stairwell && w.w != null && !data().connectors.some(c => c.ends.some(e => e.floor === f.id && touching(e, w, 0.3 * f.pxPerMeter))));
    }
    // How the two stairwells on the traced plan split into flights (px, from the stairwell's corner):
    // the lower flight goes down to the floor below, the upper one arrives on the floor above.
    const FLIGHTS = { left: { w: 131, h: 402, cut: 204 }, right: { w: 141, h: 413, cut: 202 } };
    function stairPattern(tag) {
        const q = FLIGHTS[tag]; if (!q) return null;
        const up = { x: 0, y: 0, w: q.w, h: q.cut }, low = { x: 0, y: q.cut, w: q.w, h: q.h - q.cut };
        return { full: { x: 0, y: 0, w: q.w, h: q.h }, rest: up, c: { ends: [{ ...low, side: 's' }, { ...up, side: 'n' }] }, around: [{ x: -10, y: 0, w: 10, h: q.h }, { x: q.w, y: 0, w: 10, h: q.h }, low] };
    }
    // Turn a stairwell wall on floor i into working stairs up to floor i + 1.
    function stairsFromWall(i, wallId) {
        const lo = data().floors[i], hi = data().floors[i + 1], w = lo.walls.find(x => x.id === wallId), k = hi.pxPerMeter / lo.pxPerMeter;
        const P = w.rot ? null : stairPattern(w.stairwell), twin = hi.walls.find(x => x.stairwell === w.stairwell && x.w != null);
        const up = r => ({ x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }), whole = { x: w.x, y: w.y, w: w.w, h: w.h };
        const name = freeName(data().connectors, { left: 'Left stairs', right: 'Right stairs', top: 'Top stairs' }[w.stairwell] || 'Stairs');
        const c = Layout.makeConnector('stairs', lo.id, hi.id, whole, 's'); c.name = name;
        if (P) {
            const map = r => ({ x: w.x + (r.x - P.full.x) * w.w / P.full.w, y: w.y + (r.y - P.full.y) * w.h / P.full.h, w: r.w * w.w / P.full.w, h: r.h * w.h / P.full.h });
            Object.assign(c.ends[0], map(P.c.ends[0]), { side: P.c.ends[0].side });
            Object.assign(w, map(P.rest));
            if (twin) { // the walls upstairs are a copy of these, so the same flight is open there too
                Object.assign(c.ends[1], up(map(P.c.ends[0])), { side: P.c.ends[0].side });
                Object.assign(twin, up(map(P.rest))); delete twin.stairwell;
            } else {
                Object.assign(c.ends[1], up(map(P.c.ends[1])), { side: P.c.ends[1].side });
                for (const a of P.around) hi.walls.push(Layout.makeWall(up(map(a))));
            }
            delete w.stairwell;
        } else {
            lo.walls = lo.walls.filter(x => x !== w); if (twin) hi.walls = hi.walls.filter(x => x !== twin);
            c.ends[0].side = bestSide(lo, c.ends[0], null, 1.2, true); c.ends[1].side = bestSide(hi, c.ends[1], null, 1.2, true);
        }
        data().connectors.push(c);
        return c;
    }
    function useDrawnStairs(i, only) {
        const list = drawnStairs(i).filter(w => only ? w.id === only : stairPattern(w.stairwell));
        if (!list.length) return;
        const cs = list.map(w => stairsFromWall(i, w.id));
        card = null; tool = 'select'; sel = [{ t: 'connector', id: cs[0].id }]; commit(); renderAll();
        toast(cs.map(c => c.name).join(' and ') + (cs.length > 1 ? ' now connect the two floors.' : ' now connects the two floors.'));
    }

    // ---------- floors ----------
    function goFloor(i) {
        if (app().setFloor) App.setFloor(i); else Render.floor = i;
    }
    function createFloor(opt) {
        const below = data().floors[data().floors.length - 1], f = Layout.addFloor(String(opt.name || '').trim() || undefined);
        if (opt.copy) f.walls = below.walls.map(w => { const c = copy(w); c.id = Layout.uid('wall'); return c; });
        if (opt.image) placeImage(f, opt.image, true);
        const link = opt.link && Layout.floor(opt.link.from) ? opt.link : null; let made = null;     // that floor may have gone since the question was asked
        if (link) made = placeConnector(link.kind, link.r, link.from, f.id);
        commit();
        goFloor(Layout.floorIndex(f.id));
        toTop(); card = link ? null : { k: 'connect', floor: f.id }; tool = 'select'; sel = made ? [{ t: 'connector', id: made.id }] : [];
        renderAll(); askWorld();
    }
    function moveFloor(by) {
        const F = data().floors, i = floorNo(), j = i + by; if (j < 0 || j >= F.length) return;
        const f = F[i]; F.splice(i, 1); F.splice(j, 0, f);
        // ends are stored [lower, upper]; keep the direction people really travel
        for (const c of data().connectors) if (Layout.floorIndex(c.ends[0].floor) > Layout.floorIndex(c.ends[1].floor)) { c.ends.reverse(); c.dir = { up: 'down', down: 'up' }[c.dir] || 'both'; }
        goFloor(j); commit(); renderAll();
    }
    function deleteFloor() {
        const f = floor(), i = floorNo(); if (data().floors.length < 2) return;
        Layout.removeFloor(f.id); sel = []; card = null; confirmDelete = false;
        goFloor(Math.min(Math.max(0, i - 1), data().floors.length - 1)); commit(); renderAll();
        toast('“' + f.name + '” deleted. Undo brings it back.');
    }

    // ---------- walk-along counters ----------
    function flipWalk(end) { const s = one('station'); if (!s) return; s.startEnd = end; commit(); renderMain(); }
    // The line stays as drawn when the style or the end changes. This offers to bring its front along.
    function frontOffer(s, f) {
        if (!isWalk(s) || frontGap(s, f) < 1.7) return '';
        return warn(['People start at the ' + walkOf(s, f).end + ' end, but the front of the line is ' + lenText(frontGap(s, f)) + ' away from there.']) + btn('tofront', 'Move the front of the line there');
    }

    // ---------- the picture behind a floor ----------
    function readImage(file) {
        return new Promise((ok, no) => {
            if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name || '')) return no(new Error('That is a PDF. Save the page as a picture (PNG or JPG) and add that instead.'));
            const url = URL.createObjectURL(file), im = new Image();
            im.onerror = () => { URL.revokeObjectURL(url); no(new Error('That file could not be opened as a picture. Use a PNG or JPG.')); };
            im.onload = () => {
                try {
                    const w0 = im.naturalWidth || 1600, h0 = im.naturalHeight || 1200;
                    let out = null;
                    for (const [side, q] of [[2400, 0.86], [2400, 0.7], [1800, 0.7], [1300, 0.65]]) {
                        const k = Math.min(1, side / Math.max(w0, h0)), c = document.createElement('canvas');
                        c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
                        const g = c.getContext('2d');
                        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
                        let src = c.toDataURL('image/webp', q); if (!/^data:image\/webp/.test(src)) src = c.toDataURL('image/jpeg', q);
                        out = { src, w: w0, h: h0 };
                        if (src.length < 1.5e6) break;     // the browser keeps about 5 MB in total
                    }
                    ok(out);
                } catch (e) { no(new Error('That picture could not be read.')); } finally { URL.revokeObjectURL(url); }
            };
            im.src = url;
        });
    }
    const autoWall = f => f.walls.length === 1 && f.walls[0].pts && isLoop(f.walls[0].pts);
    const hasWork = f => f.stations.length + f.tables.length + f.entrances.length + f.exits.length + f.restrooms.length > 0 || f.walls.length > 1 || (f.walls.length === 1 && !autoWall(f)) || data().connectors.some(c => c.ends.some(e => e.floor === f.id));
    function stretch(f, kx, ky) { // scale everything on a floor so that it still lies on a changed picture
        const P = p => { p.x *= kx; p.y *= ky; };
        const B = o => { const b = box(o), w = o.w * hyp(kx * b.ux, ky * b.uy), h = o.h * hyp(kx * b.uy, ky * b.ux); o.x = b.cx * kx - w / 2; o.y = b.cy * ky - h / 2; o.w = w; o.h = h; };
        for (const { o } of items(f)) { if (o.pts) o.pts.forEach(P); else if (o.w == null) P(o); else { B(o); if (o.queue) o.queue.forEach(P); } }
    }
    // Keeps the floor's width; the height follows the picture's shape.
    function placeImage(f, im, stretchItems) {
        const h = clamp(Math.round(f.width * im.h / im.w), 100, 20000), k = h / f.height;
        if (stretchItems && Math.abs(k - 1) > 1e-6) stretch(f, 1, k);
        f.height = h; f.pxPerMeter = Math.max(f.pxPerMeter, Layout.minScale(f.width, h)); f.image = { src: im.src, opacity: f.image.src ? f.image.opacity : 0.85, visible: true };
    }
    async function pickImage(file) {
        if (!file) return;
        const id = floor().id;
        let im; try { im = await readImage(file); } catch (e) { toast(e.message); return; }
        const f = Layout.floor(id); if (!f) return;
        flush();
        const fits = Math.abs(im.h / im.w / (f.height / f.width) - 1) < 0.015;
        if (fits || !hasWork(f)) finishImage(f, im, true); else { toTop(); card = { k: 'imageFit', im, floor: id }; tool = 'select'; sel = []; renderAll(); }
    }
    function finishImage(f, im, stretchItems) {
        placeImage(f, im, stretchItems); toTop(); card = { k: 'askScale' }; tool = 'select'; sel = [];
        commit(); renderAll(); if (Render.fit) Render.fit(); redraw();
    }

    // ---------- copy, paste, align ----------
    const bare = r => copy(get(r));
    function copySel(quiet) {
        const list = sel.filter(r => r.t !== 'connector');
        if (!list.length) { if (sel.length) toast('Stairs and elevators cannot be copied. Draw a new one instead.'); return false; }
        clip = { ppm: floor().pxPerMeter, floor: floor().id, items: list.map(r => ({ t: r.t, o: bare(r) })) }; pastes = 0;
        if (!quiet) { toast(plural(list.length, 'item') + ' copied. Paste works on other floors too.'); renderMain(); }
        return true;
    }
    function insert(list, k, dx, dy) { // list of {t, o}; returns the new selection
        const f = floor(), out = [];
        for (const { t, o } of list) {
            const n = copy(o); n.id = Layout.uid({ station: 'st', table: 'tb', wall: 'wall', entrance: 'in', exit: 'out', restroom: 'wc' }[t]);
            const P = p => { p.x = p.x * k + dx; p.y = p.y * k + dy; };
            if (n.pts) { n.pts.forEach(P); n.thick *= k; } else { P(n); if (n.w != null) { n.w *= k; n.h *= k; } if (n.queue) n.queue.forEach(P); }
            if (n.name != null) n.name = freeName(f[LISTS[t]], n.name.replace(/ \d+$/, '') || n.name);
            delete n.stairwell;
            f[LISTS[t]].push(n); out.push({ t, id: n.id });
        }
        return out;
    }
    function paste() {
        if (!clip) return;
        flush();
        const f = floor(), k = f.pxPerMeter / clip.ppm, step = (clip.floor === f.id ? ++pastes : pastes++) * 0.5 * f.pxPerMeter;
        const b = union(clip.items.map(i => bounds(i.o))), cx = (b.l + b.r) / 2 * k, cy = (b.t + b.b) / 2 * k;
        const to = clampPt({ x: cx + step, y: cy + step }, f);
        const s = insert(clip.items, k, to.x - cx, to.y - cy);
        tool = 'select'; sel = s; selPt = -1; commit(); renderAll();
    }
    function duplicate() {
        const m = floor().pxPerMeter, cs = sel.filter(r => r.t === 'connector'), rest = sel.filter(r => r.t !== 'connector').map(r => ({ t: r.t, o: bare(r) }));
        if (!sel.length) return;
        flush();
        // step sideways past the original, so that a copy of a table lands next to it
        const b = union(sel.map(r => bounds(get(r)))), w = b.r - b.l, h = b.b - b.t, gap = 0.5 * m;
        let dx = w + gap, dy = 0;
        if (b.r + dx > floor().width) { dx = -(w + gap); if (b.l + dx < 0) { dx = 0; dy = b.b + h + gap > floor().height ? -(h + gap) : h + gap; } }
        const out = insert(rest, 1, dx, dy);
        for (const r of cs) {
            const c = copy(conn(r.id)); c.id = Layout.uid('cn'); c.name = freeName(data().connectors, c.name.replace(/ \d+$/, '') || c.name);
            for (const e of c.ends) { const k = Layout.floor(e.floor).pxPerMeter / m; e.x += dx * k; e.y += dy * k; }
            data().connectors.push(c); out.push({ t: 'connector', id: c.id });
        }
        sel = out; selPt = -1; commit(); renderAll();
    }
    function removeSel() {
        if (!sel.length) return;
        flush();
        const f = floor(), n = sel.length;
        for (const r of sel) if (r.t === 'connector') data().connectors = data().connectors.filter(c => c.id !== r.id); else f[LISTS[r.t]] = f[LISTS[r.t]].filter(o => o.id !== r.id);
        const what = n > 1 ? plural(n, 'item') : 'Item';
        sel = []; selPt = -1; card = null; commit(); renderAll(); toast(what + ' deleted. Undo brings ' + (n > 1 ? 'them' : 'it') + ' back.');
    }
    function align(how) {
        const L = sel.map(r => ({ r, o: get(r) })).map(x => ({ ...x, b: bounds(x.o) })), u = union(L.map(x => x.b));
        if (how === 'dx' || how === 'dy') { // even gaps
            const a = how === 'dx' ? 'l' : 't', z = how === 'dx' ? 'r' : 'b'; L.sort((p, q) => p.b[a] + p.b[z] - q.b[a] - q.b[z]);
            const gap = (u[z] - u[a] - L.reduce((s, x) => s + x.b[z] - x.b[a], 0)) / Math.max(1, L.length - 1); let at0 = u[a];
            for (const x of L) { const d = at0 - x.b[a]; shift(x.o, copy(x.o), how === 'dx' ? d : 0, how === 'dy' ? d : 0); at0 += x.b[z] - x.b[a] + gap; }
        } else for (const x of L) {
            const b = x.b, d = { l: [u.l - b.l, 0], r: [u.r - b.r, 0], t: [0, u.t - b.t], b: [0, u.b - b.b], cx: [(u.l + u.r - b.l - b.r) / 2, 0], cy: [0, (u.t + u.b - b.t - b.b) / 2] }[how];
            shift(x.o, copy(x.o), d[0], d[1]);
        }
        commit();
    }
    function nudge(dx, dy, big) {
        if (!pending) pending = snapshot();
        const m = floor().pxPerMeter, d = (big ? 0.5 : 0.05) * m, o = one(), pts = selPt >= 0 && o && ptsOf(sel[0], o);
        if (pts && pts[selPt]) { const loop = isLoop(pts); Object.assign(pts[selPt], inFloor({ x: pts[selPt].x + dx * d, y: pts[selPt].y + dy * d })); if (loop && selPt === 0) Object.assign(pts[pts.length - 1], pts[0]); }
        else for (const r of sel) { const q = get(r); shift(q, copy(q), dx * d, dy * d); }
        clearTimeout(nudgeTimer); nudgeTimer = setTimeout(flush, 600); syncPanel(); repaint();
    }
    // Show an item or a spot in the middle of the view.
    function centreOn(x, y) {
        Render.centerOn(x, y, Math.max(scale(), 22 / floor().pxPerMeter));
        ping = { x, y, t: performance.now() }; redraw();
    }
    function jump(q) {
        if (q.floor != null && q.floor !== floorNo() && data().floors[q.floor]) goFloor(q.floor);
        const r = q.ref && items(floor()).find(i => i.id === q.ref);
        tool = 'select'; card = null; sel = r ? [{ t: r.t, id: r.id }] : []; selPt = -1; renderAll(); askWorld();
        if (q.x != null) centreOn(q.x, q.y); else if (r) { const c = centre(r.o); centreOn(c.x, c.y); }
    }

    // =====================================================================
    // Pointer
    // =====================================================================
    const movedPx = p => hyp(p.x - drag.p0.x, p.y - drag.p0.y) * scale();
    const begin = (k, p, more) => { drag = { k, p0: { ...p }, p: { ...p }, moved: false, snap: null, T: null, ...more }; return true; };
    // A press the editor gives to App for panning still counts as a tap if it does not travel.
    function watchTap(ev, fn) {
        endTapWatch();
        const x = ev.clientX, y = ev.clientY, id = ev.pointerId;
        const done = e => { if (e.pointerId !== id) return; const ok = tapWatch && e.type === 'pointerup' && hyp(e.clientX - x, e.clientY - y) < 8; endTapWatch(); if (ok && active) fn(); };
        tapWatch = done; window.addEventListener('pointerup', done, true); window.addEventListener('pointercancel', done, true);
    }
    function endTapWatch() { if (!tapWatch) return; window.removeEventListener('pointerup', tapWatch, true); window.removeEventListener('pointercancel', tapWatch, true); tapWatch = null; }

    function pointerDown(p, ev) {
        touch = ev.pointerType === 'touch'; here = p;
        if (drag) cancel();
        blurPanel(); flush();
        if (ev.button) return false;
        const f = floor();
        if (poly) return begin('poly', p, { T: null });
        switch (tool) {
            case 'station': case 'table': case 'round': case 'wall': case 'stairs': case 'elevator': case 'restroom': {
                const T = snapTargets([]), a = ev.altKey ? inFloor(p) : snapPoint(p, { }, null, T);
                return begin('box', p, { a, b: a, T });
            }
            case 'entrance': case 'exit': return begin('door', p);
            case 'measure': card = null; return begin('measure', p, { a: inFloor(p), b: inFloor(p) });
            case 'wallline': poly = { k: 'wall', pts: [], thick: Math.max(3, Math.round(0.2 * f.pxPerMeter)), T: snapTargets([]) }; return begin('poly', p);
            case 'line': {
                const r = hit(p);
                if (r && r.t === 'station') { watchTap(ev, () => startRedraw(r.id)); return false; }
                watchTap(ev, () => toast('Click a station first. Then draw its line.')); return false;
            }
        }
        const h = hitHandle(p);
        if (h) {
            if (h.k === 'pt') {
                selPt = h.i; const o = one(), q = ptsOf(sel[0], o)[h.i]; begin('pt', p, { i: h.i, off: { x: q.x - p.x, y: q.y - p.y } });
                if (touch) { const d = drag; d.hold = setTimeout(() => { if (drag === d && !d.moved) { drag = null; quietUntil = Date.now() + 900; removePoint(sel[0], h.i); } }, 600); }
                return true;
            }
            if (h.k === 'mid') { // insert a corner here and carry on dragging it
                const snap = snapshot(), o = one(), pts = ptsOf(sel[0], o); pts.splice(h.i, 0, { x: h.x, y: h.y }); selPt = h.i;
                begin('pt', p, { i: h.i, off: { x: h.x - p.x, y: h.y - p.y }, snap, dirty: true }); return true;
            }
            if (h.k === 'side') return begin('side', p, { side: h.side });
            if (h.k === 'end') return begin('end', p, { on: h.on, end: h.end });
            if (h.k === 'door') return begin('door2', p, { off: { x: h.x - p.x, y: h.y - p.y } });
            return begin(h.k, p, { h, o0: copy(one()) });
        }
        const st = !multi && !ev.shiftKey && !touch && one('station');
        if (st && pathDist(st.queue, p.x, p.y) < 7 / scale() && dist(st, p.x, p.y) > 0) { selPt = -1; return begin('wholeLine', p); }
        const r = hit(p), many = multi || ev.shiftKey;
        if (many) {
            if (r && isSel(r)) return begin('move', p, { click: () => { sel = sel.filter(s => !same(s, r)); } });
            return begin('marquee', p, { b: p, add: sel.slice(), click: r ? () => { sel = [...sel, r]; } : null });
        }
        if (!r) { watchTap(ev, () => { if (sel.length || selPt >= 0) select([]); }); return false; }
        if (touch && !isSel(r)) { watchTap(ev, () => select([r])); return false; } // a finger pans until the item is selected
        if (!isSel(r)) select([r]);
        return begin('move', p, { click: () => { if (sel.length > 1) sel = [r]; selPt = -1; } });
    }

    function pointerMove(p, ev) {
        here = p;
        if (!drag) {
            touch = ev && ev.pointerType === 'touch';
            if (poly) { poly.tip = polyPoint(p, ev); livePoly(); syncPanel(); if (poly && poly.snap) repaint(); else redraw(); return; }
            hover = tool === 'select' || tool === 'line' ? hit(p) : null; redraw(); return;
        }
        if (ev && ev.pointerType === 'mouse' && ev.buttons === 0) return pointerUp(p, ev);   // released where we could not see it
        const d = drag; d.p = p;
        if (!d.moved) {
            if (movedPx(p) < (touch ? 8 : 4)) return;
            d.moved = true; clearTimeout(d.hold);
            if (!d.snap && ['move', 'size', 'turn', 'pt', 'wholeLine', 'door2'].includes(d.k)) d.snap = snapshot();
        }
        guides = [];
        const f = floor(), m = f.pxPerMeter, free = ev && ev.altKey, dx = p.x - d.p0.x, dy = p.y - d.p0.y;
        switch (d.k) {
            case 'move': {
                if (!d.T) d.T = snapTargets(sel);
                let x = dx, y = dy; if (ev && ev.shiftKey && !multi) { if (Math.abs(x) > Math.abs(y)) y = 0; else x = 0; }
                const orig = sel.map(r => before(d.snap, r)), u = union(orig.map(bounds)), cx = (u.l + u.r) / 2, cy = (u.t + u.b) / 2;
                x = clamp(cx + x, 0, f.width) - cx; y = clamp(cy + y, 0, f.height) - cy;
                if (!free) { const edges = orig.every(o => o.pts || o.w == null || square(o)) || orig.length > 1, s = snapMove(d.T, { l: u.l + x, r: u.r + x, t: u.t + y, b: u.b + y }, edges); x += s.dx; y += s.dy; }
                sel.forEach((r, i) => shift(get(r), orig[i], x, y)); d.dirty = true; break;
            }
            case 'wholeLine': { const s = one('station'), s0 = before(d.snap, sel[0]); s.queue.forEach((q, i) => { q.x = s0.queue[i].x + dx; q.y = s0.queue[i].y + dy; }); d.dirty = true; break; }
            case 'pt': {
                const o = one(), pts = ptsOf(sel[0], o), loop = isLoop(pts), n = pts.length, i = d.i;
                const prev = pts[i - 1] || (loop ? pts[n - 2] : null), next = pts[i + 1] || null;
                const q = snapPoint({ x: p.x + d.off.x, y: p.y + d.off.y }, ev, [prev, next].filter(z => z && hyp(z.x - p.x, z.y - p.y) > reach() * 2), null, prev || next);
                pts[i].x = q.x; pts[i].y = q.y; if (loop && i === 0) Object.assign(pts[n - 1], pts[0]);
                d.dirty = true; break;
            }
            case 'size': resizeBy(d, dx, dy, free); d.dirty = true; break;
            case 'turn': {
                const o = one(), b = box(d.o0); let a = (Math.atan2(p.y - b.cy, p.x - b.cx) - Math.atan2(d.h.n[1], d.h.n[0])) * 180 / Math.PI;
                a = ev && (ev.shiftKey || ev.altKey) ? Math.round(a) : Math.round(a / 15) * 15; turnTo(o, d.o0, a); d.dirty = true; break;
            }
            case 'door2': { // along the wall, and around a corner onto the next one
                const o = one(), b = box(o), l = toLocal(b, p.x + d.off.x, p.y + d.off.y), k = 30 / scale();
                const outX = Math.abs(l.x) - b.hw, outY = Math.abs(l.y) - b.hh, now = SIDE[o.side], along = now[0] ? outY : outX;
                let side = o.side; if (along > 0 && along > (now[0] ? outX : outY) - k * 0.5) side = now[0] ? (l.y < 0 ? 'n' : 's') : (l.x < 0 ? 'w' : 'e');
                const n = SIDE[side], len = n[0] ? o.h : o.w; let t = (n[0] ? l.y : l.x) / len + 0.5;
                if (!free && Math.abs(t - 0.5) * len < reach()) t = 0.5;
                placeDoor(o, m, side, t); d.dirty = true; break;
            }
            case 'box': d.b = free ? inFloor(p) : snapPoint(p, {}, null, d.T); break;
            case 'measure': d.b = snapPoint(p, { shiftKey: ev && ev.shiftKey, altKey: true && !(ev && ev.shiftKey) }, null, null, d.a); break;
            case 'poly': poly.tip = polyPoint(p, ev); livePoly(); break;
            case 'marquee': {
                d.b = p; const l = Math.min(p.x, d.p0.x), r = Math.max(p.x, d.p0.x), t = Math.min(p.y, d.p0.y), b = Math.max(p.y, d.p0.y);
                const inside = items(f).filter(({ o }) => { const q = bounds(o); return o.pts ? q.l >= l && q.r <= r && q.t >= t && q.b <= b : (q.l + q.r) / 2 >= l && (q.l + q.r) / 2 <= r && (q.t + q.b) / 2 >= t && (q.t + q.b) / 2 <= b; });
                sel = [...d.add, ...inside.filter(i => !d.add.some(a => same(a, i))).map(i => ({ t: i.t, id: i.id }))]; break;
            }
        }
        syncPanel(); if (d.dirty || (d.k === 'poly' && poly.k === 'line')) repaint(); else redraw();
    }
    function resizeBy(d, dx, dy, free) {
        const o = one(), o0 = d.o0, h = d.h, b = box(o0), m = floor().pxPerMeter, min = (sel[0].t === 'wall' ? 0.05 : 0.25) * m;
        const lx = dx * b.ux + dy * b.uy, ly = -dx * b.uy + dy * b.ux;
        let w = Math.max(min, o0.w + h.hx * lx), t = Math.max(min, o0.h + h.hy * ly);
        if (o0.shape === 'round') { w = t = Math.max(min, Math.abs(h.hx * lx) > Math.abs(h.hy * ly) ? o0.w + h.hx * lx : o0.h + h.hy * ly); }
        const A = at(b, -h.hx * b.hw, -h.hy * b.hh);                       // the opposite edge stays put
        if (!free && square(o0) && o0.shape !== 'round') {
            if (!d.T) d.T = snapTargets(sel);
            const q = bounds(o0);
            for (const [hh, ux, uy, len, set] of [[h.hx, b.ux, b.uy, w, v => { w = Math.max(min, v); }], [h.hy, -b.uy, b.ux, t, v => { t = Math.max(min, v); }]]) {
                if (!hh) continue;
                const flat = Math.abs(ux) > 0.5, dir = hh * (flat ? Math.sign(ux) : Math.sign(uy)), v = (flat ? A.x : A.y) + dir * len;
                const s = nearest(flat ? d.T.X : d.T.Y, [{ v, k: 'e' }], flat ? q.t : q.l, flat ? q.b : q.r);
                if (s) { set(len + dir * s.d); flat ? guideX(s.t, q.t, q.b) : guideY(s.t, q.l, q.r); }
            }
        }
        const cx = A.x + h.hx * w / 2 * b.ux - h.hy * t / 2 * b.uy, cy = A.y + h.hx * w / 2 * b.uy + h.hy * t / 2 * b.ux;
        o.w = w; o.h = t; o.x = cx - w / 2; o.y = cy - t / 2; keepLine(o, o0);
    }
    const boxFrom = d => ({ x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), w: Math.abs(d.a.x - d.b.x), h: Math.abs(d.a.y - d.b.y) });
    function clickBox(kind, p) { // the size a plain click makes
        const g = kind === 'table' ? made.rect : kind === 'round' ? made.round : { station: { w: 3, h: 0.9 }, stairs: { w: 2, h: 3.5 }, elevator: { w: 1.6, h: 1.6 }, restroom: { w: 4, h: 3 } }[kind];
        if (!g) return null;
        const s = metres(g.w, g.h), q = inFloor(p); return { x: q.x - s.w / 2, y: q.y - s.h / 2, w: s.w, h: s.h };
    }
    function pointerUp(p, ev) {
        const d = drag; if (!d) return;
        if (ev && ev.type === 'pointercancel') { cancel(); return; }
        drag = null; guides = []; clearTimeout(d.hold); here = p;
        const m = floor().pxPerMeter;
        switch (d.k) {
            case 'box': {
                if (!d.moved) { const r = clickBox(tool, d.p0); if (r) createBox(tool, r, true); else toast('Press and drag to draw the wall.'); break; }
                const r = boxFrom(d), min = (tool === 'wall' ? 0.1 : tool === 'station' || tool === 'table' || tool === 'round' ? 0.4 : tool === 'restroom' ? 1.5 : 0.9) * m;
                if (tool === 'round') { const s = Math.max(r.w, r.h, min); r.x = d.b.x < d.a.x ? d.a.x - s : d.a.x; r.y = d.b.y < d.a.y ? d.a.y - s : d.a.y; r.w = r.h = s; }
                r.w = Math.max(r.w, min); r.h = Math.max(r.h, min); createBox(tool, r, false); break;
            }
            case 'door': createDoor(tool, inFloor(p)); break;
            case 'poly': addPolyPoint(d.moved && poly.tip ? poly.tip : polyPoint(p, ev)); break;
            case 'measure': if (d.moved && hyp(d.b.x - d.a.x, d.b.y - d.a.y) > 2) { toTop(); card = { k: 'scale', a: d.a, b: d.b, floor: floor().id }; renderMain(); focusField('scale.len'); } else toast('Press at one end, drag to the other end, then let go.'); break;
            case 'side': if (!d.moved) { const e = one(); if (e.side !== d.side) { if (sel[0].t === 'restroom') placeDoor(e, m, d.side, 0.5); else e.side = d.side; commit(); renderMain(); } } break;
            case 'end': if (!d.moved) flipWalk(d.on ? { left: 'right', right: 'left' }[d.end] : d.end); break;
            case 'marquee': if (!d.moved && d.click) d.click(); selPt = -1; renderMain(); askWorld(); break;
            default:
                if (d.dirty) { const t = one('table'); if (t) remember(t); commit(); if (d.k === 'pt' || sel.length === 1 && sel[0].t === 'restroom') renderMain(); }
                else if (d.click) { d.click(); renderMain(); askWorld(); } else renderMain();
        }
        redraw();
    }
    function cancel() { // abandon a drag and put things back
        endTapWatch();
        const d = drag; if (!d) return false;
        drag = null; guides = []; clearTimeout(d.hold);
        if (d.snap) restore(d.snap);
        if (d.k === 'marquee') sel = d.add;
        if (d.k === 'poly' && poly) { poly.tip = null; if (poly.snap) { if (poly.pts.length) livePoly(); } if (!poly.pts.length && poly.k === 'wall') poly = null; }
        if (d.k === 'pt') selPt = -1;
        syncPanel(); redraw(); return true;
    }
    function doubleClick(p) {
        if (Date.now() < quietUntil || drag) return;
        if (poly) { finishPoly(); return; }
    }
    function onContext(ev) { // right-click removes a point
        if (!active) return;
        ev.preventDefault();
        if (Date.now() < quietUntil || tool !== 'select') { if (poly && poly.pts.length && Date.now() >= quietUntil) backPoint(); return; }
        const c = canvas().getBoundingClientRect(), p = Render.toWorld(ev.clientX - c.left, ev.clientY - c.top);
        const h = hitHandle(p); if (h && h.k === 'pt' && !(drag && drag.moved)) { if (drag) { clearTimeout(drag.hold); drag = null; } quietUntil = Date.now() + 300; removePoint(sel[0], h.i); }
    }
    function backPoint() {
        if (!poly) return;
        poly.pts.pop(); poly.tip = null;
        if (!poly.pts.length) { if (poly.snap) restore(poly.snap); poly.snap = null; if (poly.k === 'wall') poly = null; } else livePoly();
        renderMain(); repaint();
    }

    function cursor(p) {
        const RS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
        if (drag) return drag.k === 'move' || drag.k === 'wholeLine' ? 'move' : drag.k === 'turn' || drag.k === 'door2' ? 'grabbing' : drag.h ? RS[octant(drag.h)] : 'crosshair';
        if (poly || !['select', 'line'].includes(tool)) return 'crosshair';
        if (tool === 'line') { const r = hit(p); return r && r.t === 'station' ? 'pointer' : 'not-allowed'; }
        const h = hitHandle(p);
        if (h) return h.k === 'size' ? RS[octant(h)] : h.k === 'turn' || h.k === 'door' ? 'grab' : h.k === 'side' || h.k === 'end' ? 'pointer' : h.k === 'mid' ? 'copy' : 'move';
        if (multi) return 'crosshair';
        return hit(p) ? 'move' : 'default';
    }
    function octant(h) { const o = one(), a = Math.atan2(h.hy, h.hx) * 180 / Math.PI + (o && o.rot || 0); return ((Math.round(a / 45) % 4) + 4) % 4; }

    function key(ev) {
        const t = ev.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable);
        if (typing || !active) return false;
        const k = ev.key, low = String(k).toLowerCase(), cmd = ev.ctrlKey || ev.metaKey, eat = () => { ev.preventDefault(); return true; };
        if (cmd && (low === 'z' || low === 'y')) {
            if (drag) { cancel(); return eat(); }
            if (poly && poly.pts.length) { backPoint(); return eat(); }
            flush(); return false;
        }
        if (k === 'Escape') {
            if (cancel()) return eat();
            if (poly) { const line = poly.k === 'line', had = poly.pts.length; dropPoly(); if (line || !had) tool = 'select'; renderAll(); return eat(); }
            if (tool !== 'select') { setTool('select'); return eat(); }
            if (multi) { multi = false; renderMain(); return eat(); }
            if (card) { card = null; renderMain(); return eat(); }
            if (selPt >= 0) { selPt = -1; renderMain(); redraw(); return eat(); }
            if (sel.length) { select([]); return eat(); }
            return false;
        }
        if (drag) return false;
        if (poly) {
            if (k === 'Enter') { finishPoly(); return eat(); }
            if (k === 'Backspace' || k === 'Delete') { backPoint(); return eat(); }
            return false;
        }
        if (cmd) {
            if (low === 'c' && sel.length) { copySel(); return eat(); }
            if (low === 'x' && sel.length) { if (copySel(true)) removeSel(); return eat(); }
            if (low === 'v' && clip) { paste(); return eat(); }
            if (low === 'd') { duplicate(); return eat(); }
            if (low === 'a') { tool = 'select'; sel = items(floor()).map(r => ({ t: r.t, id: r.id })); selPt = -1; renderAll(); return eat(); }
            return false;
        }
        if ((k === 'Delete' || k === 'Backspace') && sel.length) { if (selPt >= 0) removePoint(sel[0], selPt); else removeSel(); return eat(); }
        const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
        if (arrow && sel.length) { nudge(arrow[0], arrow[1], ev.shiftKey); return eat(); }
        return false;
    }
    // =====================================================================
    // Drawing on the plan (the context is already in this floor's pixels)
    // =====================================================================
    let g = null, u = 1;      // context, and the size of one screen pixel in layout pixels
    const TAU = Math.PI * 2;
    function outline(o, color, width, dash, grow) {
        const pad = (grow || 0) * u;
        g.beginPath();
        if (o.pts) { g.lineJoin = g.lineCap = 'round'; o.pts.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); }
        else if (o.w == null) g.arc(o.x, o.y, Math.max(0.45 * floor().pxPerMeter, 11 * u) + pad, 0, TAU);
        else {
            const b = box(o);
            if (o.shape === 'round') g.arc(b.cx, b.cy, (b.hw + b.hh) / 2 + pad, 0, TAU);
            else { [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], i) => { const p = at(b, x * (b.hw + pad), y * (b.hh + pad)); i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); }); g.closePath(); }
        }
        g.setLineDash((dash || []).map(d => d * u));
        g.strokeStyle = 'rgba(255,253,246,0.9)'; g.lineWidth = (width + 2.5) * u; g.stroke();
        g.strokeStyle = color; g.lineWidth = width * u; g.stroke(); g.setLineDash([]);
    }
    const dot = (x, y, r, fill, stroke, w) => { g.beginPath(); g.arc(x, y, r, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = (w || 1.5) * u; g.stroke(); } };
    // A label at a fixed screen size. ax/ay: which point of the label sits at x,y (0 to 1).
    function pill(text, x, y, o) {
        o = o || {};
        g.save(); g.translate(x, y); g.scale(u, u); g.translate(o.dx || 0, o.dy || 0);
        g.font = (o.bold ? '700 ' : '600 ') + (o.size || 12) + 'px system-ui, -apple-system, "Segoe UI", sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
        const w = g.measureText(text).width + 14, h = (o.size || 12) + 10, X = -w * (o.ax == null ? 0.5 : o.ax), Y = -h * (o.ay == null ? 0.5 : o.ay);
        g.beginPath(); if (g.roundRect) g.roundRect(X, Y, w, h, 6); else g.rect(X, Y, w, h);
        g.fillStyle = o.bg || PINE; g.fill(); g.strokeStyle = 'rgba(255,253,246,0.9)'; g.lineWidth = 1.5; g.stroke();
        g.fillStyle = o.fg || PAPER; g.fillText(text, X + 7, Y + h / 2 + 0.5); g.restore();
    }
    const pathAt = (pts, d) => { for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], L = hyp(b.x - a.x, b.y - a.y); if (d <= L || i === pts.length - 1) { const t = L ? Math.min(1, d / L) : 0; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: L ? (b.x - a.x) / L : 0, dy: L ? (b.y - a.y) / L : 1 }; } d -= L; } };

    function drawLine(s, f) {
        const m = f.pxPerMeter, pts = s.queue, info = lineInfo(s, f), W = engineStation(s), R = Math.max(0.21 * m, 2.6 * u);
        const L = lineLen(pts), step = GAP_M * m;
        // how it would keep growing
        if (W && W.reachable && !(drag && drag.dirty)) {
            const X = W.line.xs, Y = W.line.ys, start = Math.ceil(W.line.drawn / GAP_M) * GAP_M;
            g.strokeStyle = PINE; g.lineWidth = 1.5 * u; g.setLineDash([3 * u, 5 * u]); g.globalAlpha = 0.45; g.beginPath();
            for (let i = Math.max(0, Math.round(W.line.drawn / 0.1) - 1); i < X.length; i += 2) g.lineTo(X[i] * m, Y[i] * m);
            g.stroke(); g.setLineDash([]);
            for (let d = start, n = 0; d <= W.line.maxS; d += GAP_M, n++) { const p = W.line.at(d); g.globalAlpha = Math.max(0.16, 0.5 - n * 0.012); dot(p.x * m, p.y * m, R * 0.9, PAPER, PINE, 1.3); }
            g.globalAlpha = 1;
        }
        if (isWalk(s)) drawWalk(s, f);
        // where people are served
        else if (W) for (const p of W.spots) { dot(p.x * m, p.y * m, R + 1.5 * u, 'rgba(255,253,246,0.85)', PINE, 2); dot(p.x * m, p.y * m, R * 0.4, PINE); }
        // the drawn path
        const path = () => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); };
        g.lineJoin = g.lineCap = 'round';
        path(); g.strokeStyle = 'rgba(255,253,246,0.92)'; g.lineWidth = Math.max(0.5 * m, 9 * u); g.stroke();
        path(); g.strokeStyle = PINE; g.lineWidth = 2 * u; g.stroke();
        for (const run of info.bad) { g.beginPath(); run.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); if (run.length === 1) g.lineTo(run[0].x + 0.1, run[0].y); g.strokeStyle = 'rgba(198,47,29,0.75)'; g.lineWidth = Math.max(0.5 * m, 9 * u); g.stroke(); }
        // people, and arrows pointing the way they move
        const every = Math.max(1, Math.ceil(7 * u / step));
        for (let i = 0; i * step <= L + 0.01; i += every) { const p = pathAt(pts, i * step); dot(p.x, p.y, R, s.color, INK, 1.2); }
        const arrows = Math.max(1, Math.floor(L / Math.max(60 * u, 1.9 * m)));
        for (let i = 0; i < arrows; i++) {
            const k = (Math.floor((i + 0.5) / arrows * L / step) + 0.5) * step, p = pathAt(pts, Math.min(k, L)); if (!p) continue;
            const a = Math.max(7.5 * u, 0.2 * m); g.save(); g.translate(p.x, p.y); g.rotate(Math.atan2(-p.dy, -p.dx));
            g.beginPath(); g.moveTo(a, 0); g.lineTo(-a * 0.7, -a * 0.85); g.lineTo(-a * 0.7, a * 0.85); g.closePath(); g.fillStyle = PINE; g.fill(); g.strokeStyle = PAPER; g.lineWidth = 1.5 * u; g.stroke(); g.restore();
        }
        // labels, on the side away from the counter
        const b = box(s), d0 = pathAt(pts, 0) || { dx: 0, dy: 1 }, p0 = pts[0], pn = pts[pts.length - 1];
        let nx = -d0.dy, ny = d0.dx; if ((p0.x - b.cx) * nx + (p0.y - b.cy) * ny < 0) { nx = -nx; ny = -ny; }
        const off = Math.max(R / u, 6) + 12;
        pill('FRONT', p0.x, p0.y, { bold: 1, size: 11, dx: nx * (off + Math.abs(nx) * 20), dy: ny * off });
        const e = pts[pts.length - 2] || p0, l = hyp(pn.x - e.x, pn.y - e.y) || 1, ex = (pn.x - e.x) / l, ey = (pn.y - e.y) / l;
        pill('Room for ' + info.room, pn.x, pn.y, { bg: PAPER, fg: PINE, dx: ex * (off + Math.abs(ex) * 40), dy: ey * (off + 2) });
    }

    // Chevrons along a walk-along counter, in the direction people walk.
    function drawWalk(s, f) {
        const m = f.pxPerMeter, w = walkOf(s, f), W = engineStation(s), t = W && !(drag && drag.dirty) && W.track;
        const a = t ? { x: t.x * m, y: t.y * m } : w.start, b = t ? { x: (t.x + t.tx * t.L) * m, y: (t.y + t.ty * t.L) * m } : w.stop, L = hyp(b.x - a.x, b.y - a.y); if (L < 1) return;
        const dx = (b.x - a.x) / L, dy = (b.y - a.y) / L, size = clamp(0.2 * m, 4.5 * u, 9 * u), n = Math.max(1, Math.floor(L / Math.max(3.6 * size, 0.62 * m)));
        g.lineCap = g.lineJoin = 'round';
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.strokeStyle = 'rgba(255,253,246,0.9)'; g.lineWidth = Math.max(0.5 * m, 3.2 * size); g.stroke();
        g.beginPath();
        for (let i = 0; i <= n; i++) {
            const x = a.x + dx * L * i / n, y = a.y + dy * L * i / n;
            g.moveTo(x - dx * size * 0.5 - dy * size, y - dy * size * 0.5 + dx * size); g.lineTo(x + dx * size * 0.5, y + dy * size * 0.5); g.lineTo(x - dx * size * 0.5 + dy * size, y - dy * size * 0.5 - dx * size);
        }
        g.strokeStyle = PINE; g.lineWidth = 2.4 * u; g.stroke();
    }

    function drawHandles() {
        const big = touch ? 1.35 : 1;
        for (const h of handles()) {
            if (h.k === 'size') {
                const o = one(), r = (o.rot || 0) * Math.PI / 180, s = 5 * big * u;
                g.save(); g.translate(h.x, h.y); g.rotate(r); g.fillStyle = PAPER; g.strokeStyle = PINE; g.lineWidth = 2 * u;
                g.beginPath(); g.rect(-s, -s, 2 * s, 2 * s); g.fill(); g.stroke(); g.restore();
            } else if (h.k === 'turn') {
                const q = frame(one()), a = at(q.b, h.n[0] * q.hw, h.n[1] * q.hh), R = 9 * big * u;
                g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(h.x, h.y); g.strokeStyle = PINE; g.lineWidth = 2 * u; g.stroke();
                dot(h.x, h.y, R, PAPER, PINE, 2);
                g.beginPath(); g.arc(h.x, h.y, R * 0.48, -0.4, 4.2); g.lineWidth = 1.8 * u; g.stroke();
                const t = 4.2, x = h.x + Math.cos(t) * R * 0.48, y = h.y + Math.sin(t) * R * 0.48; g.beginPath(); g.arc(x, y, 1.9 * u, 0, TAU); g.fillStyle = PINE; g.fill();
            } else if (h.k === 'side' || h.k === 'door' || h.k === 'end') {
                const o = one(), door = h.k === 'door', end = h.k === 'end', on = door || (end ? h.on : o.side === h.side), l = end ? h.n : SIDE[door ? o.side : h.side], R = (on ? 13 : 10) * big * u;
                const q = box(o), n = [l[0] * q.ux - l[1] * q.uy, l[0] * q.uy + l[1] * q.ux];     // as it looks on the plan
                if (door) { const p = doorPoint(o, 0), t = [-n[1], n[0]], w = Math.min(DOOR_M * floor().pxPerMeter, doorLen(o)) / 2; g.lineCap = 'butt'; for (const [c, z] of [[PAPER, 9], [PINE, 5]]) { g.beginPath(); g.moveTo(p.x - t[0] * w, p.y - t[1] * w); g.lineTo(p.x + t[0] * w, p.y + t[1] * w); g.strokeStyle = c; g.lineWidth = z * u; g.stroke(); } }
                dot(h.x, h.y, R, on ? PINE : PAPER, on ? PAPER : PINE, 2);
                g.save(); g.translate(h.x, h.y); g.rotate(Math.atan2(n[1], n[0]) + Math.PI); const a = R * 0.5; // points at the opening
                g.beginPath(); g.moveTo(-a, 0); g.lineTo(a, 0); g.moveTo(a * 0.1, -a * 0.8); g.lineTo(a, 0); g.lineTo(a * 0.1, a * 0.8);
                g.lineCap = g.lineJoin = 'round'; g.strokeStyle = on ? PAPER : PINE; g.lineWidth = 2 * u; g.stroke(); g.restore();
                if (on) pill(door ? 'Door' : end ? 'Start' : 'Walk on here', h.x, h.y, { dx: n[0] * (R / u + 6), dy: n[1] * (R / u + 16), ax: n[0] > 0 ? 0 : n[0] < 0 ? 1 : 0.5 });
            } else if (h.k === 'mid') {
                const r = 6.5 * big * u; dot(h.x, h.y, r, PAPER, PINE, 1.5);
                g.beginPath(); g.moveTo(h.x - r * 0.5, h.y); g.lineTo(h.x + r * 0.5, h.y); g.moveTo(h.x, h.y - r * 0.5); g.lineTo(h.x, h.y + r * 0.5); g.strokeStyle = PINE; g.lineWidth = 1.6 * u; g.stroke();
            } else {
                const on = h.i === selPt; dot(h.x, h.y, (on ? 8.5 : 7) * big * u, on ? GUIDE : PINE, PAPER, 2.5);
            }
        }
    }

    function drawBelow(i) {
        const f = floor(), b = data().floors[i - 1], k = f.pxPerMeter / b.pxPerMeter;
        g.save(); g.scale(k, k); g.globalAlpha = 0.2; g.fillStyle = g.strokeStyle = '#24517a'; g.lineCap = g.lineJoin = 'round';
        for (const w of [...b.walls, ...b.restrooms]) {
            g.beginPath();
            if (w.pts) { g.lineWidth = w.thick; w.pts.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); g.stroke(); }
            else { const q = box(w); [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y]) => { const p = at(q, x * q.hw, y * q.hh); g.lineTo(p.x, p.y); });
                if (Math.min(w.w, w.h) < 1.2 * b.pxPerMeter) g.fill(); else { g.closePath(); g.globalAlpha = 0.07; g.fill(); g.globalAlpha = 0.35; g.lineWidth = 1.5 * u / k; g.stroke(); g.globalAlpha = 0.2; } }     // whole rooms only as an outline, or they would tint this floor
        }
        g.globalAlpha = 0.75; g.lineWidth = 2 * u / k; g.setLineDash([6 * u / k, 4 * u / k]);
        for (const c of data().connectors) for (const e of c.ends) if (e.floor === b.id) g.strokeRect(e.x, e.y, e.w, e.h);
        g.setLineDash([]); g.restore();
    }

    function drawDraft(f) {
        const m = f.pxPerMeter, d = drag;
        const shape = (r, kind, rot) => {
            const o = { x: r.x, y: r.y, w: r.w, h: r.h, rot: rot || 0, shape: kind === 'round' ? 'round' : 'rect' };
            g.globalAlpha = 0.3; g.fillStyle = PINE; const b = box(o); g.beginPath();
            if (kind === 'round') g.arc(b.cx, b.cy, b.hw, 0, TAU); else [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y]) => { const p = at(b, x * b.hw, y * b.hh); g.lineTo(p.x, p.y); });
            g.fill(); g.globalAlpha = 1; outline(o, PINE, 2);
            if (kind === 'table' || kind === 'round') for (const c of DiningEngine.chairSpots({ ...o, seats: rot == null ? 0 : made[kind === 'round' ? 'round' : 'rect'].seats, sides: rot == null ? undefined : made[kind === 'round' ? 'round' : 'rect'].sides }, m)) dot(c.x * m, c.y * m, 0.2 * m, 'rgba(255,253,246,0.8)', PINE, 1.2);
        };
        if (d && d.k === 'box' && d.moved) {
            let r = boxFrom(d); if (tool === 'round') { const s = Math.max(r.w, r.h); r = { x: d.b.x < d.a.x ? d.a.x - s : d.a.x, y: d.b.y < d.a.y ? d.a.y - s : d.a.y, w: s, h: s }; }
            shape(r, tool, null); pill(sizeText(r.w / m, r.h / m), r.x + r.w / 2, r.y + r.h, { dy: 18 });
        } else if (!d && !touch && !poly && tool !== 'select') {
            const r = clickBox(tool, here);
            if (r) { g.globalAlpha = 0.7; shape(r, tool, tool === 'table' ? made.rect.rot : 0); }
            else if (tool === 'entrance' || tool === 'exit') outline({ x: here.x, y: here.y }, PINE, 2, [4, 4]);
        }
        if (card && card.r && card.from === f.id) { const o = { ...card.r, rot: 0 }; g.globalAlpha = 0.25; g.fillStyle = PINE; g.fillRect(o.x, o.y, o.w, o.h); g.globalAlpha = 1; outline(o, PINE, 2, [6, 4]); }
        const ms = d && d.k === 'measure' ? d : card && card.k === 'scale' && card.floor === f.id ? card : null;
        if (ms) {
            const l = hyp(ms.b.x - ms.a.x, ms.b.y - ms.a.y) || 1, nx = -(ms.b.y - ms.a.y) / l * 7 * u, ny = (ms.b.x - ms.a.x) / l * 7 * u;
            for (const [c, w] of [[PAPER, 5], [GUIDE, 2.5]]) { g.strokeStyle = c; g.lineWidth = w * u; g.lineCap = 'round'; g.beginPath(); g.moveTo(ms.a.x, ms.a.y); g.lineTo(ms.b.x, ms.b.y); for (const p of [ms.a, ms.b]) { g.moveTo(p.x - nx, p.y - ny); g.lineTo(p.x + nx, p.y + ny); } g.stroke(); }
            pill(lenText(l / m), (ms.a.x + ms.b.x) / 2, (ms.a.y + ms.b.y) / 2, { bg: GUIDE, dy: -20 });
        }
        if (poly) {
            const pts = poly.pts, tip = poly.tip, last = pts[pts.length - 1];
            if (poly.k === 'wall') {
                const all = tip ? [...pts, tip] : pts;
                if (all.length > 1) { g.beginPath(); all.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = PINE; g.globalAlpha = 0.6; g.lineWidth = poly.thick; g.stroke(); g.globalAlpha = 1; }
            } else if (tip && !pts.length) { dot(tip.x, tip.y, Math.max(0.21 * m, 5 * u), PINE, PAPER, 2); pill('Front of the line', tip.x, tip.y, { dy: -22 }); }
            for (const p of pts) dot(p.x, p.y, 6 * u, PINE, PAPER, 2);
            if (tip && last && poly.k === 'wall') pill(lenText(hyp(tip.x - last.x, tip.y - last.y) / m), tip.x, tip.y, { dx: 14, ax: 0, dy: 20 });
        }
        if (d && d.k === 'marquee' && d.moved) {
            g.fillStyle = 'rgba(23,73,59,0.12)'; g.strokeStyle = PINE; g.lineWidth = 1.5 * u; g.setLineDash([5 * u, 4 * u]);
            const x = Math.min(d.p0.x, d.b.x), y = Math.min(d.p0.y, d.b.y), w = Math.abs(d.p0.x - d.b.x), h = Math.abs(d.p0.y - d.b.y); g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h); g.setLineDash([]);
        }
        if (d && d.moved && sel.length === 1) {
            const o = one(); if (!o) return;
            const b = bounds(o);
            if (d.k === 'size') pill(o.shape === 'round' ? lenText(o.w / m) + ' across' : sizeText(o.w / m, o.h / m), (b.l + b.r) / 2, b.b, { dy: 24 });
            if (d.k === 'door2') { const p = doorPoint(o, 30 * u), t = o.doorAt * doorLen(o) / m; pill(lenText(Math.min(t, doorLen(o) / m - t)) + ' from the corner', p.x, p.y); }
            if (d.k === 'turn') pill(trim(o.rot || 0, 1) + '°', d.p.x, d.p.y, { dx: 18, ax: 0 });
        }
    }
    // ---------- names on the plan ----------
    const LABEL = 11, short = n => n.length > 26 ? n.slice(0, 25).trim() + '…' : n;
    const textWide = (t, size) => { g.save(); g.font = '600 ' + size + 'px system-ui, -apple-system, "Segoe UI", sans-serif'; const w = g.measureText(t).width; g.restore(); return w; };
    // Which counters, restrooms and stairs have room for their name next to them, and where.
    // The others show it when the pointer is over them. All in floor pixels.
    function namePlaces(f) {
        const gap = 3 * u, h = (LABEL + 6) * u, list = items(f), out = new Map(), taken = [];
        const c = canvas(), I = Render.insets || { l: 0, r: 0 }, L = Render.toWorld(I.l || 0, 0).x, R = Render.toWorld((c.clientWidth || 1e5) - (I.r || 0), 0).x;     // a name is never cut off by the edge of the screen
        for (const { t, o } of list) {
            if (t === 'wall') continue;     // a name may lie on a wall or a kitchen block
            const b = bounds(o), pad = t === 'table' ? 0.45 * f.pxPerMeter : 0;
            taken.push(o.w == null ? { l: b.l - 12 * u, r: b.r + 40 * u, t: b.t - 12 * u, b: b.b + 12 * u } : { l: b.l - pad, r: b.r + pad, t: b.t - pad, b: b.b + pad });
        }
        for (const { t, id, o } of list) if (t === 'connector') { // its letter sits at the closed side
            const N = SIDE[o.side], x = o.x + o.w / 2 - N[0] * o.w / 2, y = o.y + o.h / 2 - N[1] * o.h / 2, block = (x, y, k) => taken.push({ l: x - k, r: x + k, t: y - k, b: y + k });
            if (conn(id).kind !== 'elevator') { block(x, y, 11 * u); continue; }
            const H = clamp(f.pxPerMeter / u, 15, 28) * u, X = x - N[0] * (H / 2 + 3 * u), Y = y - N[1] * (H / 2 + 3 * u), d = H / 2 + 9.5 * u; block(X, Y, H / 2 + u); block(X + (N[0] ? 0 : d), Y - (N[0] ? d : 0), 11 * u);     // its sign, with the letter beside it
        }
        for (const { t, id, o } of list) {
            const r = { t, id }; if (!['station', 'restroom', 'connector'].includes(t) || isSel(r)) continue;
            const b = bounds(o), text = short(nameOf(r)), w = textWide(text, LABEL) + 10, W = w * u, cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2;
            const at = { n: [cx - W / 2, b.t - gap - h], s: [cx - W / 2, b.b + gap], w: [b.l - gap - W, cy - h / 2], e: [b.r + gap, cy - h / 2] };
            // away from where people stand first: behind a counter, at the closed side of a room or a staircase
            let front = 's'; if (t === 'station') { const q = o.queue[0], x = (q.x - cx) / (b.r - b.l), y = (q.y - cy) / (b.b - b.t); front = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'e' : 'w') : y > 0 ? 's' : 'n'; }
            else if (o.side && !(o.rot % 360)) front = o.side;
            for (const k of [OPP[front], ...'snew'.split('').filter(k => k !== front && k !== OPP[front]), front]) {
                const [x, y] = at[k], q = { l: x, t: y, r: x + W, b: y + h };
                if (q.l < Math.max(0, L) || q.t < 0 || q.r > Math.min(f.width, R) || q.b > f.height || taken.some(a => hits(a, q))) continue;
                taken.push(q); out.set(t + id, { ...q, text, x: x + W / 2, y: y + h / 2 }); break;
            }
        }
        return out;
    }
    const hits = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
    // A name that something drawn on top would half cover is left out.
    function clearNames(places, under) {
        const q = sel.length ? one() : null, over = under ? [under] : [], add = (x, y, w, h) => over.push({ l: x - w * u, r: x + w * u, t: y - h * u, b: y + h * u });
        if (q) { for (const h of handles()) add(h.x, h.y, 11, 11); if (q.queue) for (const p of [q.queue[0], q.queue[q.queue.length - 1]]) add(p.x, p.y, 60, 30); }
        for (const [k, p] of places) if (over.some(o => hits(o, p))) places.delete(k);
    }
    function drawNames(places) {
        for (const p of places.values()) {
            g.save(); g.translate(p.x, p.y); g.scale(u, u); g.font = '600 ' + LABEL + 'px system-ui, -apple-system, "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
            const w = g.measureText(p.text).width + 10, h = LABEL + 6; g.fillStyle = 'rgba(255,253,246,0.92)'; g.beginPath(); if (g.roundRect) g.roundRect(-w / 2, -h / 2, w, h, 4); else g.rect(-w / 2, -h / 2, w, h); g.fill();
            g.fillStyle = INK; g.fillText(p.text, 0, 0.5); g.restore();
        }
    }
    // What the thing under the pointer is called.
    function hoverText(r) {
        const o = get(r); if (!o || r.t === 'wall') return '';
        if (r.t === 'table') return 'Table, ' + plural(DiningEngine.chairSpots({ ...o }, floor().pxPerMeter).length, 'chair');
        if (r.t === 'connector') { const e = conn(r.id).ends.find(e => e.floor !== floor().id), to = e && Layout.floor(e.floor); return nameOf(r) + (to ? ', to ' + to.name : ''); }
        return nameOf(r) + (o.closed ? ' (closed)' : '');
    }
    function hoverPlace() {
        const o = get(hover), t = o && hoverText(hover); if (!t) return null;
        const b = bounds(o), c = canvas(), q = Render.insets || { l: 0, r: 0, t: 0 }, top = Render.toScreen((b.l + b.r) / 2, b.t), half = (textWide(t, 12) + 14) / 2 + 4;
        const below = top.y - 34 < (q.t || 0), x = clamp(top.x, (q.l || 0) + half, Math.max((q.l || 0) + half, c.clientWidth - (q.r || 0) - half));     // keep it on the screen
        const X = (b.l + b.r) / 2 + (x - top.x) * u, Y = below ? b.b + 20 * u : b.t - 20 * u;
        return { text: t, x: X, y: Y, l: X - half * u, r: X + half * u, t: Y - 13 * u, b: Y + 13 * u };
    }
    function coversSomething(f, x, y, w, h) { // a rectangle on the screen
        const p = Render.toWorld(x, y), q = Render.toWorld(x + w, y + h), cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2, hw = (q.x - p.x) / 2, hh = (q.y - p.y) / 2;
        const meets = (a, b) => { // does the segment pass through it?
            let t0 = 0, t1 = 1; const d = [b.x - a.x, b.y - a.y];
            for (const [s, v, lo, hi] of [[a.x, d[0], p.x, q.x], [a.y, d[1], p.y, q.y]]) { if (Math.abs(v) < 1e-9) { if (s < lo || s > hi) return false; continue; } const u0 = (lo - s) / v, u1 = (hi - s) / v; t0 = Math.max(t0, Math.min(u0, u1)); t1 = Math.min(t1, Math.max(u0, u1)); }
            return t0 <= t1;
        };
        return items(f).some(({ o }) => {
            if (o.pts) return o.pts.some((b, i) => i && meets(o.pts[i - 1], b));
            const b = bounds(o), pad = o.w == null ? 0.5 * f.pxPerMeter : 0; return b.l - pad < cx + hw && b.r + pad > cx - hw && b.t - pad < cy + hh && b.b + pad > cy - hh;
        });
    }
    function drawScaleBar(f) {
        const c = canvas(); if (!c || !c.clientHeight) return;
        const per = f.pxPerMeter * scale(), ft = [1, 2, 5, 10, 20, 50, 100, 200].find(v => v / Layout.FT * per >= 60) || 500, m = ft / Layout.FT, t = ft + ' ft (' + trim(m, 1) + ' m)', q = Render.insets || { l: 12, r: 12, b: 12 };
        g.save(); g.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif'; const wide = Math.max(m * per, g.measureText(t).width), y = c.clientHeight - q.b - 14;
        // on a phone there is little room: go to the other corner, or away, rather than cover something
        const spots = c.clientWidth > 820 || tool === 'measure' ? [q.l + 8] : [q.l + 8, c.clientWidth - q.r - 52 - wide].filter((x, i) => x > 0 && !coversSomething(f, x - 7, y - 21, wide + 14, 32));
        if (!spots.length) { g.restore(); return; }
        const a = Render.toWorld(spots[0], y);
        g.translate(a.x, a.y); g.scale(u, u);
        g.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif'; const w = Math.max(m * per, g.measureText(t).width);
        g.fillStyle = 'rgba(255,253,246,0.88)'; g.beginPath(); if (g.roundRect) g.roundRect(-7, -21, w + 14, 32, 6); else g.rect(-7, -21, w + 14, 32); g.fill();
        g.strokeStyle = g.fillStyle = INK; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 5); g.lineTo(m * per, 5); g.lineTo(m * per, 0); g.stroke();
        g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(t, 0, -6); g.restore();
    }

    function draw(ctx, sc, i) {
        g = ctx; u = 1 / (sc || scale()); g.save();
        if (i == null) i = floorNo();
        const f = data().floors[i]; if (!f) { g.restore(); return; }
        if (showBelow && i > 0) drawBelow(i);
        sel = sel.filter(r => get(r));
        let over = null; if (hover && !drag && !touch && !isSel(hover) && (tool === 'select' || (tool === 'line' && hover.t === 'station' && !poly))) { over = get(hover); if (over) outline(over, PINE, 1.5, [5, 4], 2); }
        const places = poly || (drag && drag.moved) ? new Map() : namePlaces(f), tip = over && !places.has(hover.t + hover.id) ? hoverPlace() : null;
        clearNames(places, tip); drawNames(places);
        const s = one('station');
        for (const r of sel) if (!(poly && poly.k === 'line')) outline(get(r), PINE, 2, null, 2);
        const o = one();
        if (o && o.w != null && tool === 'select' && !multi) { const q = frame(o); if (q.hw > q.b.hw + 9 * u || q.hh > q.b.hh + 9 * u) { g.globalAlpha = 0.6; outline({ x: q.b.cx - q.hw, y: q.b.cy - q.hh, w: 2 * q.hw, h: 2 * q.hh, rot: o.rot }, PINE, 1, [3, 3]); g.globalAlpha = 1; } }
        if (s && (tool === 'select' || tool === 'line')) drawLine(s, f);
        g.strokeStyle = GUIDE; g.lineWidth = 1.3 * u; g.beginPath(); for (const q of guides) { g.moveTo(q.x1, q.y1); g.lineTo(q.x2, q.y2); } g.stroke();
        drawScaleBar(f);
        if (!(drag && drag.moved)) drawHandles(); else if (drag.k === 'pt' && o) for (const p of ptsOf(sel[0], o) || []) dot(p.x, p.y, 6 * u, PINE, PAPER, 2);
        drawDraft(f);
        if (tip) pill(tip.text, tip.x, tip.y);
        if (ping) { const t = (performance.now() - ping.t) / 1600; if (t >= 1) ping = null; else { g.globalAlpha = 1 - t; dot(ping.x, ping.y, (12 + 40 * ((t * 2) % 1)) * u, null, GUIDE, 3); g.globalAlpha = 1; redraw(); } }
        g.restore();
    }
    // =====================================================================
    // The panel
    // =====================================================================
    // Fields register get/set functions by name, so typing only touches the layout and
    // the small texts marked data-d. The panel is rebuilt only when its shape changes.
    let fields = {}, texts = {}, box0 = {};      // box0: the panel's sections
    const icon = (d, fill) => '<svg viewBox="0 0 20 20" aria-hidden="true"' + (fill ? ' class="ed-solid"' : '') + '>' + d + '</svg>';
    const ICON = {
        select: icon('<path d="M5 3l10 7-4.4 1 2.6 4.6-1.9 1-2.5-4.6L5 15z"/>'),
        station: icon('<rect x="2.5" y="4" width="15" height="6" rx="1"/><circle cx="6" cy="14.5" r="1.5"/><circle cx="10" cy="14.5" r="1.5"/><circle cx="14" cy="14.5" r="1.5"/>'),
        table: icon('<rect x="4" y="6.5" width="12" height="7" rx="1"/><path d="M6 3.8h2.5M11.5 3.8H14M6 16.2h2.5M11.5 16.2H14"/>'),
        round: icon('<circle cx="10" cy="10" r="4.6"/><path d="M9 2.8h2M9 17.2h2M2.8 9v2M17.2 9v2"/>'),
        wall: icon('<rect x="2.5" y="7" width="15" height="6"/><path d="M7.5 7v6M12.5 7v6"/>'),
        wallline: icon('<path d="M3 16V6h8l6-3"/><circle cx="3" cy="16" r="1.4"/><circle cx="3" cy="6" r="1.4"/><circle cx="11" cy="6" r="1.4"/><circle cx="17" cy="3" r="1.4"/>'),
        line: icon('<path d="M4 4v7a3 3 0 003 3h5"/><path d="M1.8 6.2L4 3.6l2.2 2.6"/><circle cx="14" cy="14" r="1.2"/><circle cx="17.6" cy="14" r="1.2"/>'),
        entrance: icon('<path d="M11 3h6v14h-6"/><path d="M2.5 10h9M8.5 6.8l3.2 3.2-3.2 3.2"/>'),
        exit: icon('<path d="M9 3H3v14h6"/><path d="M8 10h9M14 6.8l3.2 3.2-3.2 3.2"/>'),
        stairs: icon('<path d="M2.5 16.5h3.8v-3.4h3.8V9.7h3.8V6.3h3.6"/>'),
        elevator: icon('<rect x="3.5" y="2.5" width="13" height="15" rx="1"/><path d="M7 8.5L10 5l3 3.5M7 11.5l3 3.5 3-3.5"/>'),
        measure: icon('<path d="M2.5 13.5l11-11 4 4-11 11z"/><path d="M5.5 10.5l1.6 1.6M8 8l2.2 2.2M10.5 5.5l1.6 1.6"/>'),
        restroom: icon('<circle cx="5.8" cy="4" r="1.7"/><path d="M3.6 8h4.4v4.6H7V17H4.6v-4.4h-1z"/><circle cx="14.2" cy="4" r="1.7"/><path d="M13 8h2.4l1.8 5.4H15.4V17H13v-3.6h-1.8z"/>'),
        copy: icon('<rect x="6.5" y="6.5" width="10" height="10" rx="1"/><path d="M13.5 3.5h-10v10"/>'),
        trash: icon('<path d="M3.5 5.5h13M8 5.5v-2h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5M11.5 8.5v5"/>'),
        x: icon('<path d="M5 5l10 10M15 5L5 15"/>'), plus: icon('<path d="M10 4v12M4 10h12"/>')
    };
    const TOOLS = [
        ['select', 'Select', 'Click something to change it. Drag it to move it. Drag empty floor to look around.', 'Tap something to select it, then drag it to move it. Drag anywhere else to look around.'],
        ['station', 'Station', 'Drag a rectangle where the counter is, or click to add a standard one.'],
        ['line', 'Line path', 'Click the station whose line you want to draw.'],
        ['table', 'Table', 'Click to add a table like the last one, or drag to draw a new size.'],
        ['round', 'Round table', 'Click to add a round table like the last one, or drag to draw a new size.'],
        ['wall', 'Wall', 'Drag a rectangle to block it off: a wall, a counter back or a whole kitchen.'],
        ['wallline', 'Wall line', 'Click each corner of the wall. Double-click or press Enter to finish.'],
        ['entrance', 'Entrance', 'Click just inside the door where students arrive.'],
        ['exit', 'Exit', 'Click just inside the door where students leave.'],
        ['stairs', 'Stairs', 'Drag a rectangle over the stairs on this floor.'],
        ['elevator', 'Elevator', 'Drag a rectangle where the elevator is on this floor.'],
        ['restroom', 'Restroom', 'Drag a rectangle over the restroom, or click to add a standard one.'],
        ['measure', 'Measure', 'Drag a line along something. Type its real length to set the scale.']
    ];
    const btn = (a, label, o) => { o = o || {}; return `<button type="button" class="ed-btn ${o.cls || ''}" data-a="${a}"${o.v != null ? ` data-v="${esc(o.v)}"` : ''}${o.title ? ` title="${esc(o.title)}" aria-label="${esc(o.title)}"` : ''}${o.off ? ' disabled' : ''}>${o.icon ? ICON[o.icon] : ''}${label ? `<span>${esc(label)}</span>` : ''}</button>`; };
    const reg = (id, o) => { fields[id] = o; return id; };
    const live = (id, fn, cls) => { texts[id] = fn; return `<div class="${cls || 'ed-note'}" data-d="${id}">${fn()}</div>`; }; // fn returns safe HTML
    const wrap = (label, inner, cls) => `<label class="ed-f ${cls || ''}"><span>${esc(label)}</span>${inner}</label>`;
    function textF(id, label, o) { reg(id, { parse: s => s, fmt: v => v, ...o }); return wrap(label, `<input type="text" data-f="${id}" value="${esc(o.get())}" maxlength="80" autocomplete="off" spellcheck="false">`, o.cls); }
    function numF(id, label, o) {
        const f = { step: 1, dec: 2, min: -Infinity, max: Infinity, fmt: v => v == null ? '' : o.len ? (o.len === 'in' ? trim(v / 0.0254, 1) + '″' : feet(v)) : trim(v, f.dec), parse: s => {
            if (o.empty !== undefined && !String(s).trim()) return o.empty;
            const n = o.len ? parseLen(s, o.len) : /^-?\d*[.,]?\d+\.?$/.test(String(s).trim()) ? +String(s).trim().replace(',', '.') : undefined;     // lengths are in metres here, and shown in feet or inches (len: 'ft' or 'in')
            return n === undefined || !isFinite(n) || n < f.min || n > f.max ? undefined : o.whole ? Math.round(n) : n;
        }, ...o };
        reg(id, f);
        return wrap(label, `<span class="ed-in"><input type="text" inputmode="${f.min < 0 || o.len ? 'text' : 'decimal'}" data-f="${id}" value="${esc(f.fmt(o.get()))}" placeholder="${esc(o.ph || '')}" autocomplete="off">${o.unit ? `<i>${esc(o.unit)}</i>` : ''}</span>`, o.cls);
    }
    function pickF(id, label, options, o) { reg(id, { parse: s => s, fmt: v => v, ...o }); return wrap(label, `<select data-f="${id}">${options.map(([v, t]) => `<option value="${esc(v)}"${String(o.get()) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`, o.cls); }
    function tickF(id, label, o) { reg(id, { tick: true, ...o }); return `<label class="ed-tick ${o.cls || ''}"><input type="checkbox" data-f="${id}"${o.get() ? ' checked' : ''}><span>${esc(label)}</span></label>`; }
    const colorF = (id, label, o) => { reg(id, { parse: s => s, fmt: v => v, ...o }); return wrap(label, `<input type="color" data-f="${id}" value="${esc(o.get())}">`, o.cls); };
    const slideF = (id, label, o) => { reg(id, { parse: s => +s, fmt: v => v, ...o }); return wrap(label, `<input type="range" min="0" max="1" step="0.05" data-f="${id}" value="${o.get()}">`, o.cls); };
    const seg = (a, options, cur) => `<div class="ed-seg" role="group">${options.map(([v, t]) => `<button type="button" data-a="${a}" data-v="${v}" aria-pressed="${v === cur}">${esc(t)}</button>`).join('')}</div>`;
    const head = (title, sub) => `<div class="ed-head"><h3>${esc(title)}</h3>${sub === false ? '' : btn('dup', '', { icon: 'copy', title: 'Duplicate (Ctrl+D)', cls: 'ed-ico' }) + btn('del', '', { icon: 'trash', title: 'Delete', cls: 'ed-ico' })}</div>`;
    const warn = list => list.map(t => `<p class="ed-warn">${esc(t)}</p>`).join('');

    function sizeFields(o, r, cap) { // get() again on every use: undo replaces objects
        const m = () => floor().pxPerMeter, it = () => get(r), lim = { min: 0.05, max: 200.1, len: 'ft', step: 3 };
        const set = (w, h) => resizeCentred(it(), w, h);
        let h = '<div class="ed-3">';
        if (o.shape === 'round') h += numF('w', 'Across', { ...lim, min: 0.29, get: () => it().w / m(), set: v => set(v * m(), v * m()) });
        else h += numF('w', (cap || ['Width'])[0], { ...lim, get: () => it().w / m(), set: v => set(v * m(), it().h) }) + numF('h', (cap || [0, 'Depth'])[1], { ...lim, get: () => it().h / m(), set: v => set(it().w, v * m()) });
        if (r.t !== 'connector') h += angleField(r);
        return h + '</div>' + live('ft', () => (it().shape === 'round' ? trim(it().w / m(), 2) + ' m across. ' : trim(it().w / m(), 2) + ' × ' + trim(it().h / m(), 2) + ' m. ') + EITHER);
    }
    const angleField = r => numF('rot', 'Angle', { unit: '°', step: 15, dec: 1, min: -720, max: 720, get: () => get(r).rot || 0, set: v => turnTo(get(r), copy(get(r)), v) });

    function stationPanel(s, r) {
        const it = () => get(r);
        const redrawing = poly && poly.k === 'line';
        let h = head('Station') + textF('name', 'Name', { get: () => it().name, set: v => { it().name = v || 'Station'; } });
        h += '<div class="ed-2">' + pickF('kind', 'Serves', [['food', 'Food'], ['drinks', 'Drinks'], ['dessert', 'Dessert'], ['dish', 'Dish return']], { get: () => it().kind, set: v => { it().kind = v; if (v === 'dish') switchStyle(it(), 'counter'); }, again: true })
            + colorF('color', 'Color', { get: () => it().color, set: v => { it().color = v; } }) + '</div>';
        h += tickF('open', 'Open', { get: () => !it().closed, set: v => { it().closed = !v; } });
        const walk = isWalk(s);
        if (s.kind !== 'dish') h += '<h4>How people are served</h4>' + seg('style', [['counter', 'At the counter'], ['walkalong', 'They walk along it']], s.style)
            + (walk ? '<p class="ed-note">Like a salad bar: people start at one end, serve themselves along the counter and leave at the other end.</p>'
                + '<div class="ed-f"><span>They start at</span>' + seg('startend', [['auto', 'Nearest the line'], ['left', 'Left end'], ['right', 'Right end']], s.startEnd) + '</div>'
                + '<p class="ed-note">Left and right as you see them when you face the counter. ' + (touch ? 'Tap' : 'Click') + ' an arrow on the plan to swap.</p>' : '')
            + live('swap', () => swap && swap.id === r.id && swap.key === serving(it()) ? '<p class="ed-said" role="status">' + swap.text + '</p>' : '', 'ed-warns');
        h += '<h4>Line</h4>' + live('room', () => { const i = lineInfo(it(), floor()), W = engineStation(it()), more = W && W.reachable ? Math.floor(W.line.maxS / GAP_M) + 1 - i.room : 0;
            return 'Room for <b>' + plural(i.room, 'person', 'people') + '</b> along the line you drew.' + (more > 0 ? ' If it gets longer it follows the pale dots.' : ''); }, 'ed-text')
            + live('lwarn', () => warn(lineWarnings(it(), floor())), 'ed-warns') + (walk ? live('lfront', () => frontOffer(it(), floor()), 'ed-warns') : '');
        h += btn('redraw', 'Redraw line', { icon: 'line', cls: 'ed-main' });
        h += '<div class="ed-row">' + (walk ? btn('wshape', 'Straight out', { v: 0, title: 'Straight out from the start end' }) + btn('wshape', 'Straight on', { v: 1, title: 'Straight on past the start end' }) + btn('wshape', 'Other side', { v: 'side', title: 'Move the line to the other side of the counter' })
            : btn('shape', 'Straight out', { v: 0 }) + btn('shape', 'Along counter', { v: 1 }) + btn('shape', 'Other way', { v: -1, title: 'Along the counter, the other way' }) + btn('shape', 'Other side', { v: 'side', title: 'Move the line to the next side of the counter' })) + '</div>';
        h += '<p class="ed-note">Drag a point to move it. ' + (touch ? 'Tap' : 'Click') + ' + to add a corner. ' + (touch ? 'Hold' : 'Right-click') + ' a point to remove it.</p>';
        const mean = (label) => numF('mean', label, { unit: 'sec', min: 1, max: 3600, step: 5, dec: 1, get: () => it().serviceMean, set: v => { it().serviceMean = v; } })
            + numF('sd', 'Give or take', { unit: 'sec', min: 0, max: 3600, dec: 1, get: () => it().serviceSd, set: v => { it().serviceSd = v; } });
        h += '<h4>Service</h4>' + (walk ? '<div class="ed-2">' + mean('Time from end to end') + '</div>'
            + live('rate', () => { const q = walkFlow(it(), floor()); return 'Room for about <b>' + plural(q.room, 'person', 'people') + '</b> along the counter at once. About <b>' + q.hour + ' people per hour</b> when busy.'; }, 'ed-text')
            + '<p class="ed-note">The time is for one person with nobody in the way. People do not overtake, so one slow person holds up everyone behind.</p>'
            : '<div class="ed-3">' + numF('servers', 'Servers', { whole: true, min: 1, max: 20, get: () => it().servers, set: v => { it().servers = v; } }) + mean('Per person') + '</div>'
            + live('rate', () => 'About <b>' + Math.round(it().servers * 3600 / Math.max(1, it().serviceMean)) + ' people per hour</b> when busy.', 'ed-text'));
        h += '<h4>Size and position</h4>' + sizeFields(s, r);
        if (s.kind !== 'dish') {
            h += '<h4>Menu</h4><div class="ed-menu">' + s.menu.map((m, i) => {
                const M = () => it().menu[i] || {};
                return '<div class="ed-dish">' + textF('m' + i + 'n', 'Item', { get: () => M().name || '', set: v => { M().name = v || 'Item'; }, cls: 'ed-bare ed-grow' }) + btn('dishdel', '', { icon: 'x', v: i, title: 'Remove ' + m.name, cls: 'ed-ico' })
                    + pickF('m' + i + 'v', 'Diet', [['vegan', 'Vegan'], ['vegetarian', 'Vegetarian'], ['meat', 'Meat']], { get: () => M().veg, set: v => { M().veg = v; }, cls: 'ed-bare' })
                    + tickF('m' + i + 'g', 'GF', { get: () => M().gf, set: v => { M().gf = v; } }) + tickF('m' + i + 'h', 'Halal', { get: () => M().halal, set: v => { M().halal = v; } })
                    + numF('m' + i + 'p', 'Popularity', { min: 0.1, max: 10, step: 0.5, dec: 1, get: () => M().pop, set: v => { M().pop = v; }, cls: 'ed-inline' }) + '</div>';
            }).join('') + '</div>' + btn('dishadd', 'Add an item', { icon: 'plus' })
                + (s.menu.length ? '<p class="ed-note">Popularity: an item marked 2 is picked twice as often as an item marked 1.</p>' : '<p class="ed-warn">The menu is empty, so nobody will come here.</p>');
        }
        return redrawing ? '' : h;
    }
    const autoName = n => /^((Men|Women)['’]s restroom|Restroom)( \d+)?$/.test(n);
    let swap = null;      // what the last change of style did to the numbers: {id, key, text}
    const serving = s => [s.style, s.servers, s.serviceMean, s.serviceSd].join();
    const round10 = n => n < 60 ? Math.round(n) : Math.round(n / 10) * 10;
    function switchStyle(s, style) {
        if (s.style === style) return;
        const f = floor(), q = Layout.setStyle(f, s, style, isWalk(s) ? walkFlow(s, f).hour : 0), a = round10(q.before), b = round10(q.after);
        const now = style === 'walkalong' ? s.serviceMean + ' seconds from end to end' : plural(s.servers, 'server') + ', ' + s.serviceMean + ' seconds per person';
        swap = { id: s.id, key: serving(s), text: (q.back ? 'Your earlier numbers are back: ' : 'Service is now ') + now + '. That is about <b>' + b + ' people per hour</b>' + (Math.abs(a - b) <= Math.max(5, a * 0.1) ? ', about the same as before.' : ' instead of ' + a + '.') + (q.back ? '' : ' Switch back to get the old numbers again.') };
    }
    // How many people fit along the counter, and how many get through in an hour (the engine's own estimate).
    function walkFlow(s, f) {
        const W = engineStation(s), L = W && W.track ? W.track.L : Math.max(0, walkOf(s, f).len - 0.5), room = W && W.track ? W.spots.length : Math.floor(L / 0.6 + 1e-6) + 1;
        return { room, hour: round10(Layout.perHour(f, s, L)) };
    }
    function restroomPanel(o, r) {
        const it = () => get(r), turned = Math.round((o.rot || 0) / 90), as = (v, k) => 'nesw'['nesw'.indexOf(v) + (k & 3) & 3];     // sides are named as they look on the plan
        return head('Restroom') + textF('name', 'Name', { get: () => it().name, set: v => { it().name = v || 'Restroom'; } })
            + '<div class="ed-f"><span>Who can use it</span>' + seg('wckind', [['men', 'Men'], ['women', 'Women'], ['all', 'Anyone']], o.kind) + '</div>'
            + live('wcwarn', () => { const L = issues().filter(q => q.ref === r.id).map(q => q.msg), b = L.length ? '' : doorBlock(it(), floor()); return warn(b ? [...L, 'The door opens onto ' + b + '. Drag it to a spot with open floor in front.'] : L); }, 'ed-warns')
            + '<h4>Door</h4>' + seg('wcside', [...'nesw'].map(s => [as(s, -turned), SIDE_NAME[s]]), o.side)
            + slideF('doorat', 'Position along the wall', { get: () => it().doorAt, set: v => placeDoor(it(), floor().pxPerMeter, it().side, v) })
            + '<p class="ed-note">Or drag the door along the wall on the plan.</p>'
            + '<h4>Use</h4><div class="ed-2">' + numF('stalls', 'Stalls', { whole: true, min: 1, max: 100, get: () => it().stalls, set: v => { it().stalls = v; } })
            + numF('mean', 'Average time', { unit: 'sec', min: 5, max: 3600, step: 10, dec: 0, get: () => it().meanSec, set: v => { it().meanSec = v; } }) + '</div>'
            + live('wcrate', () => 'Up to <b>' + Math.round(it().stalls * 3600 / it().meanSec) + ' people per hour</b>. The others line up outside the door.', 'ed-text')
            + (Layout.settings.pRestroom != null ? live('wcshare', () => Layout.settings.pRestroom > 0 ? Math.round(Layout.settings.pRestroom * 100) + '% of students go once during a visit. You can change that in Setup.' : 'Setup says that no student goes to the restroom.') : '')
            + '<h4>Size and position</h4>' + sizeFields(o, r);
    }
    function tablePanel(t, r) {
        const it = () => get(r), chairs = () => DiningEngine.chairSpots({ ...it() }, floor().pxPerMeter).length, fit = () => DiningEngine.chairSpots({ ...it(), seats: 0 }, floor().pxPerMeter).length;
        const on = t.sides || 'nesw';
        return head('Table') + seg('shape2', [['rect', 'Rectangle'], ['round', 'Round']], t.shape)
            + '<div class="ed-2">' + numF('seats', 'Chairs', { whole: true, min: 0, max: 200, empty: 0, ph: 'Auto', fmt: v => v ? String(v) : '', get: () => it().seats, set: v => { it().seats = v; } })
            + live('chairs', () => { const c = chairs(), f = fit(); return it().seats > f ? `<span class="ed-red">Only ${f} fit.</span>` : it().seats ? `Room for up to ${f}.` : `As many as fit: <b>${c}</b>.`; }, 'ed-text ed-low') + '</div>'
            + `<div class="ed-f"><span>Sides with chairs</span><div class="ed-sides"><i></i>${[...'nesw'].map(s => `<button type="button" data-a="tside" data-v="${s}" class="ed-s-${s}" aria-pressed="${on.includes(s)}">${SIDE_NAME[s]}</button>`).join('')}</div></div>`
            + '<h4>Size and position</h4>' + sizeFields(t, r);
    }
    function wallPanel(w, r) {
        const it = () => get(r), m = () => floor().pxPerMeter;
        let h = head('Wall');
        if (w.stairwell && data().connectors.some(c => c.kind === 'stairs' && c.ends.some(e => e.floor === floor().id && touching(e, w, 0.3 * m())))) h += '<p class="ed-note">This is the part of the staircase that nobody walks on here.</p>';
        else if (w.stairwell) {
            const up = data().floors[floorNo() + 1];
            h += `<div class="ed-card"><p>The plan shows a staircase here. It is blocked off for now.</p>${up ? btn('stairwall', 'Make it working stairs', { icon: 'stairs', cls: 'ed-main' }) : btn('addfloor', 'Add a floor above', { icon: 'plus', cls: 'ed-main' })}</div>`;
        }
        if (w.pts) return h + '<div class="ed-2">' + numF('thick', 'Thickness', { len: 'in', min: 0.02, max: 5, step: 1, get: () => it().thick / m(), set: v => { it().thick = v * m(); } })
            + live('wlen', () => 'Total length<br><b>' + lenText(lineLen(it().pts) / m()) + '</b>', 'ed-text ed-low') + '</div><p class="ed-note">Drag a corner to move it. ' + (touch ? 'Tap' : 'Click') + ' + to add one. ' + (touch ? 'Hold' : 'Right-click') + ' a corner to remove it.</p>';
        const thin = w.w < w.h ? 'w' : 'h', long = thin === 'w' ? 'h' : 'w';     // fixed now, so typing cannot swap them
        const set = (k, v) => { const o = it(), n = { w: o.w, h: o.h, [k]: v }; resizeCentred(o, n.w, n.h); };
        return h + '<div class="ed-3">' + numF('long', 'Length', { len: 'ft', min: 0.05, max: 300.1, step: 3, get: () => it()[long] / m(), set: v => set(long, v * m()) })
            + numF('thin', 'Thickness', { len: w[thin] / m() < 0.6 ? 'in' : 'ft', min: 0.02, max: 300.1, step: w[thin] / m() < 0.6 ? 1 : 3, get: () => it()[thin] / m(), set: v => set(thin, v * m()) }) + angleField(r) + '</div>'
            + live('ft', () => trim(it()[long] / m(), 2) + ' × ' + trim(it()[thin] / m(), 2) + ' m. ' + EITHER);
    }
    function doorPanel(e, r) {
        const it = () => get(r), all = () => data().floors.flatMap(f => f.entrances);
        let h = head(KIND_NAME[r.t]) + textF('name', 'Name', { get: () => it().name, set: v => { it().name = v || KIND_NAME[r.t]; } });
        if (r.t === 'entrance') h += '<div class="ed-2">' + numF('weight', 'Share of arrivals', { min: 0, max: 1000, step: 1, get: () => it().weight, set: v => { it().weight = v; } })
            + live('share', () => { const L = all(), sum = L.reduce((a, x) => a + x.weight, 0); return L.length < 2 ? 'The only entrance, so everyone comes in here.' : !sum ? 'Nobody comes in: every share is 0.' : '<b>' + Math.round(it().weight / sum * 100) + '%</b> of students come in here.'; }, 'ed-text ed-low') + '</div>';
        return h + '<p class="ed-note">Drag it to move it. Keep it on open floor, just inside the door.</p>';
    }
    function connPanel(e, r) {
        const c = conn(r.id), it = () => conn(r.id), other = c.ends.find(x => x !== e), o = Layout.floor(other.floor), lift = c.kind === 'elevator', here0 = floor();
        const auto = () => { const C = engineConn(it()); if (C && !it().travelSec) return C.travel; const run = Math.max(2, ...it().ends.map(x => (SIDE[x.side][0] ? x.w : x.h) / Layout.floor(x.floor).pxPerMeter)); return lift ? 10 : Math.max(5, run / 0.55); };
        return head(lift ? 'Elevator' : 'Stairs') + textF('name', 'Name', { get: () => it().name, set: v => { it().name = v || (lift ? 'Elevator' : 'Stairs'); } })
            + `<div class="ed-card"><p>Connects <b>${esc(here0.name)}</b> with <b>${esc(o.name)}</b>.</p>${btn('otherend', 'Go to the other end', { cls: 'ed-main' })}</div>`
            + live('cwarn', () => warn(issues().filter(q => q.ref === r.id).map(q => q.msg + (q.floor != null && q.floor !== floorNo() && data().floors[q.floor] ? ' (on ' + data().floors[q.floor].name + ')' : ''))), 'ed-warns')
            + '<h4>Open side on this floor</h4><p class="ed-note">Where people step on and off. Leave about 3 feet (1 m) of clear floor in front.</p>' + seg('cside', [...'nesw'].map(s => [s, SIDE_NAME[s]]), e.side)
            + '<h4>How it runs</h4><div class="ed-2">' + pickF('dir', 'Direction', [['both', 'Both ways'], ['up', 'Up only'], ['down', 'Down only']], { get: () => it().dir, set: v => { it().dir = v; } })
            + numF('travel', 'Travel time', { unit: 'sec', min: 0, max: 600, empty: 0, ph: 'Auto', dec: 0, fmt: v => v ? trim(v, 0) : '', get: () => it().travelSec, set: v => { it().travelSec = v; } })
            + (lift ? numF('cap', 'People per trip', { whole: true, min: 1, max: 40, get: () => it().capacity, set: v => { it().capacity = v; } }) : '') + '</div>'
            + live('auto', () => it().travelSec ? 'Clear the box to work it out from the size.' : 'Automatic: about ' + Math.round(auto()) + ' seconds each way.')
            + '<h4>Size on this floor</h4>' + sizeFields(e, r) + btn('matchend', 'Match the position on ' + o.name);
    }
    function groupPanel() {
        const n = {}; for (const r of sel) n[r.t] = (n[r.t] || 0) + 1;
        const names = { station: 'station', table: 'table', wall: 'wall', entrance: 'entrance', exit: 'exit', restroom: 'restroom', connector: 'stairs or elevator' };
        return head(plural(sel.length, 'item') + ' selected') + `<p class="ed-text">${esc(Object.keys(n).map(t => t === 'connector' ? n[t] + ' stairs or elevators' : plural(n[t], names[t])).join(', '))}</p>`
            + '<h4>Line up</h4><div class="ed-grid3">' + [['l', 'Left'], ['cx', 'Center'], ['r', 'Right'], ['t', 'Top'], ['cy', 'Middle'], ['b', 'Bottom']].map(([v, t]) => btn('align', t, { v })).join('') + '</div>'
            + (sel.length > 2 ? '<div class="ed-row">' + btn('align', 'Even gaps across', { v: 'dx' }) + btn('align', 'Even gaps down', { v: 'dy' }) + '</div>' : '');
    }
    function cardPanel() {
        const c = card, f = floor(), close = btn('close', 'Cancel');
        if (c.k === 'addFloor') {
            const top = data().floors[data().floors.length - 1];
            return `<div class="ed-card"><h3>Add a floor</h3>` + textF('af.name', 'Name', { quiet: true, get: () => c.name, set: v => { c.name = v; } })
                + `<label class="ed-tick"><input type="radio" name="ed-af" data-f="${reg('af.blank', { tick: true, quiet: true, get: () => !c.copy, set: () => { c.copy = false; } })}"${c.copy ? '' : ' checked'}><span>Empty room, same size as ${esc(top.name)}</span></label>`
                + `<label class="ed-tick"><input type="radio" name="ed-af" data-f="${reg('af.copy', { tick: true, quiet: true, get: () => c.copy, set: () => { c.copy = true; } })}"${c.copy ? ' checked' : ''}><span>Copy the walls of ${esc(top.name)}</span></label>`
                + `<label class="ed-btn ed-file"><span>${c.image ? 'Picture added. Choose another' : 'Add a plan picture (optional)'}</span><input type="file" accept="image/*" data-file="new"></label>`
                + `<div class="ed-row">${btn('makefloor', 'Add floor', { cls: 'ed-main' })}${close}</div></div>`;
        }
        if (c.k === 'needFloor') return `<div class="ed-card"><h3>Where do they go?</h3><p>There is only one floor so far. Add another one and the ${c.kind === 'elevator' ? 'elevator' : 'stairs'} will join them.</p><div class="ed-row">${btn('addfloorfor', 'Add a floor above', { icon: 'plus', cls: 'ed-main' })}${close}</div></div>`;
        if (c.k === 'pickFloor') return `<div class="ed-card"><h3>Which floor ${c.kind === 'elevator' ? 'does it' : 'do they'} go to?</h3><div class="ed-col">${data().floors.filter(x => x.id !== c.from).map(x => btn('pickfloor', x.name, { v: x.id })).join('')}</div>${close}</div>`;
        if (c.k === 'connect') {
            const i = floorNo(), drawn = i > 0 ? drawnStairs(i - 1).filter(w => stairPattern(w.stairwell)).length : 0;
            return `<div class="ed-card"><h3>How do students get here?</h3><p>${esc(f.name)} needs stairs or an elevator from ${esc(data().floors[Math.max(0, i - 1)].name)}. The faint shapes show the floor below.</p><div class="ed-col">`
                + (drawn ? btn('planstairs', 'Use the stairs drawn on the plan', { icon: 'stairs', cls: 'ed-main', v: i - 1 }) : '') + btn('tool', 'Draw stairs', { icon: 'stairs', v: 'stairs' }) + btn('tool', 'Draw an elevator', { icon: 'elevator', v: 'elevator' }) + btn('close', 'Later') + '</div></div>';
        }
        if (c.k === 'scale') {
            const px = hyp(c.b.x - c.a.x, c.b.y - c.a.y);
            return `<div class="ed-card"><h3>How long is that really?</h3><p>With the scale as it is now, it is ${esc(lenText(px / f.pxPerMeter))}.</p><div class="ed-2">`
                + textF('scale.len', 'Real length', { quiet: true, get: () => c.len || '', set: v => { c.len = v; } }) + pickF('scale.unit', 'Unit', [['ft', 'Feet'], ['m', 'Meters']], { quiet: true, get: () => c.unit || (c.unit = 'ft'), set: v => { c.unit = v; } })
                + `</div><div class="ed-row">${btn('setscale', 'Set the scale', { cls: 'ed-main' })}${btn('close', 'Leave it')}</div></div>`;
        }
        if (c.k === 'askScale') return `<div class="ed-card"><h3>Check the scale</h3><p>Measure something you know, such as a door or a long table, so that walking times come out right.</p><div class="ed-row">${btn('tool', 'Measure now', { v: 'measure', icon: 'measure', cls: 'ed-main' })}${btn('close', 'Later')}</div></div>`;
        if (c.k === 'imageFit') return `<div class="ed-card"><h3>This picture has a different shape</h3><p>What should happen to the things already on ${esc(f.name)}?</p><div class="ed-col">${btn('fit', 'Leave them where they are', { v: 'keep', cls: 'ed-main' })}${btn('fit', 'Stretch them to fit the new picture', { v: 'stretch' })}${btn('close', 'Keep the old picture')}</div></div>`;
        return '';
    }
    function polyPanel() {
        if (poly.k === 'line') { const s = get({ t: 'station', id: poly.id }), n = poly.pts.length; return `<div class="ed-card"><h3>Line for ${esc(s ? s.name : '')}</h3><p>${say(n ? 'Now click each corner, working back from the front. Double-click or press Enter to finish.' : s && isWalk(s) ? 'Click where the first person stands, about 3 feet (1 m) from ' + (s.startEnd === 'auto' ? 'the end of the counter' : 'the ' + s.startEnd + ' end of the counter,') + ' where people should start.' : 'Click where the first person stands, about 3 feet (1 m) in front of the counter.')}</p>`
            + (n > 0 ? live('proom', () => { const q = get({ t: 'station', id: poly && poly.id }); if (!q) return ''; const i = lineInfo(q, floor()); return 'Room for <b>' + plural(i.room, 'person', 'people') + '</b> so far.' + (i.hit ? ` <span class="ed-red">It runs into ${esc(i.hit.what)}.</span>` : ''); }, 'ed-text') : '')
            + `<div class="ed-row">${btn('finish', 'Finish', { cls: 'ed-main', off: n < 2 })}${btn('back', 'Undo last point', { off: !n })}${btn('close', 'Cancel')}</div></div>`; }
        return `<div class="ed-card"><h3>Drawing a wall</h3><p>${say('Click each corner. Click the first point again to close the shape. Hold Shift for straight and diagonal lines.')}</p><div class="ed-row">${btn('finish', 'Finish', { cls: 'ed-main', off: poly.pts.length < 2 })}${btn('back', 'Undo last point')}${btn('close', 'Cancel')}</div></div>`;
    }

    // ---------- sections ----------
    function put(name, html, build) { // replace a section, keeping the cursor where it was
        const n = box0[name]; if (!n) return;
        const a = document.activeElement, id = a && n.contains(a) && a.dataset ? a.dataset.f : null; let c = null;
        if (id) try { c = [a.selectionStart, a.selectionEnd]; } catch (e) { /* not a text field */ }
        n.innerHTML = html;
        if (id) { const b = n.querySelector(`[data-f="${id}"]`); if (b) { b.focus(); try { if (c && c[0] != null) b.setSelectionRange(c[0], c[1]); } catch (e) { /* not a text field */ } } }
    }
    const drop = (own) => { for (const k in fields) if (fields[k].own === own) delete fields[k]; for (const k in texts) if (k.startsWith('f.') === (own === 'floor')) delete texts[k]; };
    const claim = (own, fn) => { drop(own); const was = new Set(Object.keys(fields)), html = fn(); for (const k in fields) if (!was.has(k)) fields[k].own = own; return html; };

    function renderTools() {
        if (!el) return;
        box0.tools.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === tool)));
    }
    const say = t => !touch ? t : t.replace('Double-click or press Enter to finish.', 'Tap the last point again to finish.').replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap').replace(' Hold Shift for straight and diagonal lines.', '');
    function hintText() { const t = TOOLS.find(x => x[0] === tool); return say(multi ? 'Drag a box around things, or click them one by one.' : tool === 'select' && touch ? t[3] : t[2]); }
    function renderMain() {
        if (!el) return;
        sel = sel.filter(r => get(r));
        const html = claim('main', () => {
            let h = poly || (card && tool === 'select') ? '' : `<p class="ed-hint">${esc(hintText())}</p>`;
            if (Layout.saveError) h += `<p class="ed-warn">${esc(Layout.saveError)}</p>`;
            if (tool === 'select' && !poly && !card) h += '<div class="ed-row ed-quick">' + `<button type="button" class="ed-btn" data-a="multi" aria-pressed="${multi}"><span>Select several</span></button>` + (clip ? btn('paste', 'Paste ' + plural(clip.items.length, 'item')) : '') + (sel.length ? btn('copy', 'Copy') + btn('none', 'Deselect') : '') + '</div>';
            // on phones, raise a folded panel so the question or Finish button can be seen
            const asking = card || poly;
            if (asking && asking !== lastAsk && typeof App !== 'undefined' && App.openPanel) App.openPanel();
            lastAsk = asking;
            if (card) h += cardPanel();
            if (poly) return h + polyPanel();
            if (sel.length > 1) h += groupPanel();
            else if (sel.length === 1) { const r = sel[0], o = get(r); h += { station: stationPanel, restroom: restroomPanel, table: tablePanel, wall: wallPanel, entrance: doorPanel, exit: doorPanel, connector: connPanel }[r.t](o, r); }
            return h;
        });
        put('main', html);
    }
    function renderFloor() {
        if (!el) return;
        const id = floor().id, f = () => Layout.floor(id) || floor(), n = data().floors.length, i = floorNo(), F = f();
        const html = claim('floor', () => {
            let h = textF('fl.name', 'Floor name', { get: () => f().name, set: v => { f().name = v || 'Floor'; } });
            if (i > 0) h += tickF('fl.below', 'Show the floor below', { quiet: true, get: () => showBelow, set: v => { showBelow = v; redraw(); } });
            const drawn = drawnStairs(i).filter(w => stairPattern(w.stairwell)).length;
            if (drawn) h += btn('planstairs', 'Use the stairs drawn on the plan', { icon: 'stairs', v: i });
            h += '<h4>Plan picture</h4><div class="ed-row">' + `<label class="ed-btn ed-file"><span>${F.image.src ? 'Replace picture' : 'Add a picture'}</span><input type="file" accept="image/*" data-file="floor"></label>` + (F.image.src ? btn('noimage', 'Remove') : '') + '</div>';
            if (F.image.src) h += '<div class="ed-2">' + tickF('fl.vis', 'Show it', { get: () => f().image.visible, set: v => { f().image.visible = v; } }) + slideF('fl.op', 'Strength', { get: () => f().image.opacity, set: v => { f().image.opacity = v; } }) + '</div>';
            h += '<h4>Scale and size</h4>' + live('f.size', () => 'This floor is <b>' + esc(sizeText(f().width / f().pxPerMeter, f().height / f().pxPerMeter)) + '</b>.', 'ed-text');
            h += '<div class="ed-row">' + btn('tool', 'Measure to set the scale', { v: 'measure', icon: 'measure' }) + '</div>';
            if (!F.image.src) h += '<div class="ed-2">' + numF('fl.w', 'Width', { len: 'ft', min: 2.99, max: 400.1, step: 12, get: () => f().width / f().pxPerMeter, set: v => growRoom(f(), v * f().pxPerMeter, f().height) }) + numF('fl.h', 'Depth', { len: 'ft', min: 2.99, max: 400.1, step: 12, get: () => f().height / f().pxPerMeter, set: v => growRoom(f(), f().width, v * f().pxPerMeter) }) + '</div>';
            if (F.image.src) h += numF('fl.real', 'Real width of the whole picture', { len: 'ft', min: F.width / 500, max: F.width / Layout.minScale(F.width, F.height) * 1.0001, step: 12, why: () => 'Type a width from ' + feet(f().width / 500) + ' to ' + lenText(f().width / Layout.minScale(f().width, f().height)) + '.', get: () => f().width / f().pxPerMeter, set: v => { f().pxPerMeter = Math.max(Layout.minScale(f().width, f().height), f().width / v); } });
            h += '<p class="ed-note">' + EITHER + '</p>';
            h += '<h4>Floors</h4>' + btn('addfloor', 'Add a floor', { icon: 'plus' });
            if (n > 1) h += '<div class="ed-row">' + btn('floormove', 'Move up', { v: 1, off: i === n - 1 }) + btn('floormove', 'Move down', { v: -1, off: i === 0 }) + '</div>'
                + (confirmDelete ? `<div class="ed-card ed-danger"><p>Delete ${esc(F.name)} and everything on it, including its stairs?</p><div class="ed-row">${btn('floordelyes', 'Delete floor', { cls: 'ed-red-btn' })}${btn('floordelno', 'Keep it')}</div></div>` : btn('floordel', 'Delete this floor', { icon: 'trash' }));
            return h;
        });
        put('floor', html); box0.floorName.textContent = F.name;
    }
    // Change the size of a room that has no picture. Walls along the right and bottom edges move with it.
    function growRoom(f, w, h) {
        const most = Layout.MAX_M2 * (f.pxPerMeter - 0.01) ** 2;     // px the simulator can still handle
        w = Math.round(clamp(w, 100, Math.min(20000, w === f.width ? w : most / h))); h = Math.round(clamp(h, 100, Math.min(20000, h === f.height ? h : most / w)));
        const dx = w - f.width, dy = h - f.height, near = f.pxPerMeter;
        for (const q of f.walls) if (q.pts) for (const p of q.pts) { if (p.x > f.width - near) p.x += dx; if (p.y > f.height - near) p.y += dy; }
        f.width = w; f.height = h;
    }
    function renderProblems() {
        if (!el) return;
        const all = issues(), i = floorNo(), mineI = all.filter(q => q.floor === i || q.floor == null), rest = all.filter(q => q.floor != null && q.floor !== i && data().floors[q.floor]);
        const rank = { error: 0, warn: 1, info: 2 }, row = q => `<button type="button" class="ed-issue ed-${esc(q.level)}" data-a="jump" data-v="${all.indexOf(q)}"><b>${{ error: 'Fix', warn: 'Check', info: 'Note' }[q.level] || 'Note'}</b><span>${esc(q.msg)}</span></button>`;
        let h = mineI.slice().sort((a, b) => rank[a.level] - rank[b.level]).map(row).join('') || '<p class="ed-text">No problems on this floor.</p>';
        const by = {}; for (const q of rest) (by[q.floor] = by[q.floor] || []).push(q);
        for (const k in by) h += `<button type="button" class="ed-link" data-a="floorgo" data-v="${k}">${plural(by[k].length, 'more')} on ${esc(data().floors[k].name)}</button>`.replace('mores', 'more');
        put('problems', h);
        const n = mineI.filter(q => q.level !== 'info').length; box0.count.textContent = n || ''; box0.count.hidden = !n;
    }
    function renderAll() { renderTools(); renderMain(); renderFloor(); renderProblems(); redraw(); }
    // Bring the numbers in the panel up to date without touching the field being typed in.
    function syncPanel() {
        if (!el) return;
        el.querySelectorAll('[data-f]').forEach(n => {
            const f = fields[n.dataset.f]; if (!f || n === document.activeElement) return;
            try { if (f.tick) n.checked = !!f.get(); else { const v = String(f.fmt(f.get())); if (n.value !== v) n.value = v; n.classList.remove('ed-bad'); } } catch (e) { /* the item has just gone */ }
        });
        el.querySelectorAll('[data-d]').forEach(n => { const fn = texts[n.dataset.d]; if (fn) try { const h = fn(); if (n.ed !== h) n.innerHTML = n.ed = h; } catch (e) { /* the item has just gone */ } });
    }
    function refresh() { syncPanel(); askWorld(); redraw(); }
    function focusField(id) { if (touch) return; const n = el && el.querySelector(`[data-f="${id}"]`); if (n) { n.focus(); if (n.select) n.select(); } }

    // ---------- typing ----------
    function onInput(ev) {
        const n = ev.target, f = fields[n.dataset && n.dataset.f]; if (!f) return;
        const v = f.tick ? n.checked : f.parse(n.value);
        n.classList.toggle('ed-bad', v === undefined);
        if (v === undefined) return;
        // "40" is typed as 4, then 40: start from the original every time, so the 4 leaves no trace
        if (!f.quiet) { if (pending) restore(pending); else pending = snapshot(); }
        f.set(v); syncPanel(); if (!f.quiet) repaint();
    }
    function onChange(ev) {
        const n = ev.target;
        if (n.dataset && n.dataset.file) { const file = n.files && n.files[0]; n.value = ''; if (n.dataset.file === 'new') { if (file) readImage(file).then(im => { if (card && card.k === 'addFloor') { card.image = im; renderMain(); } }, e => toast(e.message)); } else pickImage(file); return; }
        const f = fields[n.dataset && n.dataset.f]; if (!f) return;
        if (!f.tick) { if (f.why && f.parse(n.value) === undefined) toast(f.why()); n.classList.remove('ed-bad'); n.value = f.fmt(f.get()); }
        if (f.quiet) return;
        const t = one('table'); if (t) remember(t);
        flush(); if (f.again) renderMain();
        if (f.own === 'floor') renderFloor(); else if (el.querySelector('[data-f="fl.name"]')) box0.floorName.textContent = floor().name;
        renderProblems();
    }
    function onFieldKey(ev) {
        const n = ev.target, f = fields[n.dataset && n.dataset.f]; if (!f) return;
        if (ev.key === 'Escape') { if (pending) { restore(pending); pending = null; clearTimeout(nudgeTimer); } if (!f.tick) n.value = f.fmt(f.get()); n.blur(); syncPanel(); redraw(); ev.preventDefault(); ev.stopPropagation(); }
        else if (ev.key === 'Enter') { if (n.dataset.f === 'scale.len') act('setscale'); else if (n.dataset.f === 'af.name') { act('makefloor'); } else n.blur(); ev.preventDefault(); }
        else if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && f.step && !f.tick && n.type === 'text') {
            const c = f.parse(n.value), by = (ev.key === 'ArrowUp' ? 1 : -1) * f.step * (ev.shiftKey ? 10 : 1); if (c === undefined) return;
            if (f.len) n.value = f.fmt(clamp(Math.round(c / 0.0254 + by) * 0.0254, Math.max(0.0254, f.min), f.max));     // steps of whole inches
            else n.value = trim(clamp(+((c || 0) + by).toFixed(4), f.min, f.max), f.dec); n.dispatchEvent(new Event('input', { bubbles: true })); ev.preventDefault();
        }
    }

    // ---------- buttons ----------
    function act(a, v) {
        if (drag) cancel();     // a second finger on the panel while an item is being dragged
        if (a !== 'setscale' && a !== 'makefloor') blurPanel();
        flush();
        const f = floor(), r = sel[0], o = one();
        switch (a) {
            case 'tool': setTool(v); break;
            case 'multi': multi = !multi; selPt = -1; renderMain(); redraw(); break;
            case 'none': select([]); break;
            case 'copy': copySel(); break;
            case 'paste': paste(); break;
            case 'dup': duplicate(); break;
            case 'del': removeSel(); break;
            case 'align': align(v); break;
            case 'redraw': startRedraw(r.id); break;
            case 'finish': finishPoly(); break;
            case 'back': backPoint(); break;
            case 'close': if (poly) { dropPoly(); if (tool === 'line') tool = 'select'; } card = null; renderAll(); break;
            case 'shape': {
                const side = frontSide(o), next = v === 'side' ? 'nesw'['nesw'.indexOf(side) + 1 & 3] : side;
                o.queue = lineShape(f, o, next, v === 'side' ? 0 : +v); selPt = -1; commit(); renderMain(); break;
            }
            case 'wshape': {
                const w = walkOf(o, f), side = v === 'side' ? OPP[w.side] : w.side;
                o.queue = Layout.walkLine(f, o, side, v === 'side' && o.startEnd === 'auto' ? { left: 'right', right: 'left' }[w.end] : w.end, v === 'side' ? 0 : +v); selPt = -1; commit(); renderMain(); break;
            }
            case 'style': if (o.style !== v) { switchStyle(o, v); selPt = -1; commit(); renderMain(); } break;
            case 'startend': if (v === 'auto') { o.startEnd = 'auto'; commit(); renderMain(); } else flipWalk(v); break;
            case 'tofront': o.queue[0] = clampPt(walkOf(o, f).front, f); selPt = -1; commit(); renderMain(); break;
            case 'wckind': if (o.kind !== v) { if (autoName(o.name)) { o.name = ''; o.name = Layout.restroomName(v); } o.kind = v; commit(); renderMain(); } break;
            case 'wcside': if (o.side !== v) { placeDoor(o, f.pxPerMeter, v, 0.5); commit(); renderMain(); } break;
            case 'dishadd': o.menu.push({ name: 'New item', veg: 'meat', gf: false, halal: false, pop: 1 }); commit(); renderMain(); focusField('m' + (o.menu.length - 1) + 'n'); break;
            case 'dishdel': o.menu.splice(+v, 1); commit(); renderMain(); break;
            case 'shape2': { if (o.shape === v) break; if (v === 'round') { const s = Math.max(o.w, o.h) > 2 * Math.min(o.w, o.h) ? 1.2 * f.pxPerMeter : Math.max(o.w, o.h); resizeCentred(o, s, s); } o.shape = v; remember(o); commit(); renderMain(); break; }
            case 'tside': { let s = o.sides || 'nesw'; s = s.includes(v) ? s.replace(v, '') : s + v; if (!s) { toast('A table needs chairs on at least one side.'); break; } s = [...'nesw'].filter(c => s.includes(c)).join(''); if (s === 'nesw') delete o.sides; else o.sides = s; remember(o); commit(); renderMain(); break; }
            case 'cside': o.side = v; commit(); renderMain(); break;
            case 'otherend': { const e = conn(r.id).ends.find(x => x.floor !== f.id); goFloor(Layout.floorIndex(e.floor)); tool = 'select'; sel = [r]; renderAll(); askWorld(); const e2 = get(r); if (e2) centreOn(e2.x + e2.w / 2, e2.y + e2.h / 2); break; }
            case 'matchend': { const e = conn(r.id).ends.find(x => x.floor !== f.id), k = f.pxPerMeter / Layout.floor(e.floor).pxPerMeter; Object.assign(o, { x: e.x * k, y: e.y * k, w: e.w * k, h: e.h * k }); commit(); renderMain(); break; }
            case 'stairwall': useDrawnStairs(floorNo(), r.id); break;
            case 'planstairs': useDrawnStairs(+v); break;
            case 'addfloor': addFloor(); break;
            case 'addfloorfor': addFloor({ kind: card.kind, r: card.r, from: card.from }); break;
            case 'makefloor': if (card && card.k === 'addFloor') createFloor(card); break;
            case 'pickfloor': placeConnector(card.kind, card.r, card.from, v); commit(); renderAll(); break;
            case 'floormove': moveFloor(+v); break;
            case 'floordel': confirmDelete = true; renderFloor(); { const b = el.querySelector('[data-a="floordelno"]'); if (b) { b.focus(); b.scrollIntoView({ block: 'nearest' }); } } break;
            case 'floordelno': confirmDelete = false; renderFloor(); break;
            case 'floordelyes': deleteFloor(); break;
            case 'noimage': f.image.src = ''; commit(); renderFloor(); break;
            case 'fit': { const g0 = Layout.floor(card.floor); finishImage(g0, card.im, v === 'stretch'); break; }
            case 'setscale': {
                const m = parseLen(card.len || '', card.unit), px = hyp(card.b.x - card.a.x, card.b.y - card.a.y);
                if (!m || m < 0.05) { toast('Type the real length first, for example 12 or 12\' 6".'); focusField('scale.len'); break; }
                const ppm = px / m; if (ppm < Layout.minScale(f.width, f.height) || ppm > 500) { toast('That would make this floor ' + lenText(f.width / ppm) + ' wide. Check the length and the unit.'); break; }
                f.pxPerMeter = +ppm.toFixed(3); card = null; tool = 'select'; commit(); renderAll(); toast('Scale set. This floor is now ' + lenText(f.width / f.pxPerMeter) + ' wide.'); break;
            }
            case 'jump': { const q = issues()[+v]; if (q) jump(q); break; }
            case 'floorgo': goFloor(+v); renderAll(); break;
        }
    }

    // These run before App sees the event. Undo must not land on top of a half-finished edit.
    function early(ev) {
        const t = ev.target, inPanel = el && el.contains(t);
        if (ev.type === 'pointerdown') { if (!inPanel) flush(); return; }
        if (inPanel && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
        const low = String(ev.key).toLowerCase(), undo = (ev.ctrlKey || ev.metaKey) && (low === 'z' || low === 'y');
        if (undo && (drag || (poly && poly.pts.length))) { key(ev); ev.stopImmediatePropagation(); }
        else if (pending && !/^(Arrow|Shift)/.test(ev.key)) flush();
    }

    // =====================================================================
    // What App calls
    // =====================================================================
    function addFloor(link) {
        if (app().mode && App.mode !== 'edit' && App.setMode) App.setMode('edit');
        cancel(); dropPoly(); flush(); tool = 'select'; sel = [];
        const names = new Set(data().floors.map(f => f.name)); let n = data().floors.length, name = n === 1 ? 'Second floor' : n === 2 ? 'Third floor' : 'Floor ' + (n + 1);
        while (names.has(name)) name = 'Floor ' + ++n;
        card = { k: 'addFloor', name, copy: false, image: null, link: link && link.kind ? link : null };
        renderAll(); toTop(); focusField('af.name');
    }
    function mount(node) {
        el = node; el.classList.add('ed');
        el.innerHTML = `<div class="ed-tools" role="toolbar" aria-label="Tools">${TOOLS.map(([v, t]) => `<button type="button" data-a="tool" data-v="${v}" aria-pressed="${v === tool}">${ICON[v]}<span>${t}</span></button>`).join('')}</div>
            <section class="ed-sec" data-s="main"></section>
            <details class="ed-sec" open><summary>Problems on this floor <em data-s="count" hidden></em></summary><div data-s="problems"></div></details>
            <details class="ed-sec" open><summary>Floor: <span data-s="floorName"></span></summary><div data-s="floor"></div></details>`;
        box0 = { tools: el.querySelector('.ed-tools') }; el.querySelectorAll('[data-s]').forEach(n => { box0[n.dataset.s] = n; });
        el.addEventListener('click', ev => { const b = ev.target.closest('[data-a]'); if (b && el.contains(b) && !b.disabled) act(b.dataset.a, b.dataset.v); });
        el.addEventListener('input', onInput); el.addEventListener('change', onChange); el.addEventListener('keydown', onFieldKey);
        el.addEventListener('focusout', ev => { if (pending && ev.target.dataset && ev.target.dataset.f) setTimeout(flush); }); // stepping with the arrow keys fires no change event
        Layout.on(what => {
            if (mine) return;
            if (what === 'settings') return;
            // undo, redo, a loaded file: every object is new
            drag = null; poly = null; pending = null; guides = []; clearTimeout(nudgeTimer); endTapWatch(); hover = null; selPt = -1;
            if (card && card.k !== 'addFloor') card = null; if (tool === 'line') tool = 'select';
            world = null; sel = sel.filter(r => get(r)); renderAll(); askWorld();
        });
        if (app().onIssues) App.onIssues(() => { if (active) { renderProblems(); syncPanel(); } });
        renderAll();
    }
    return {
        mount, addFloor, draw, cursor, key, cancel, pointerDown, pointerMove, pointerUp, doubleClick,
        enter() {
            active = true; const c = canvas(); if (c) c.addEventListener('contextmenu', onContext);     // adding the same listener twice does nothing
            for (const t of ['keydown', 'pointerdown']) window.addEventListener(t, early, true);
            renderAll(); askWorld();
        },
        exit() {
            for (const t of ['keydown', 'pointerdown']) window.removeEventListener(t, early, true);
             cancel(); dropPoly(); blurPanel(); flush(); endTapWatch(); clearTimeout(worldTimer);
            active = false; tool = 'select'; multi = false; sel = []; selPt = -1; card = null; hover = null; renderAll(); },
        floorChanged() { cancel(); dropPoly(); flush(); hover = null; guides = []; selPt = -1; confirmDelete = false; if (tool === 'line') tool = 'select'; if (card && card.k !== 'connect') card = null; sel = sel.filter(r => r.t === 'connector' && get(r)); renderAll(); askWorld(); },
        get tool() { return tool; }, get selection() { return sel.slice(); }, get handles() { return handles(); }   // for tests and debugging
    };
})();
