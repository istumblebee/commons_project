// nav.js - navigation grid + A* pathfinding with string-pulling smoothing.
// The grid is rasterized from walls, station counters, and tables, then
// inflated by one cell so agent centers keep clear of obstacles.
'use strict';

const Nav = {
    cell: 20,           // px per cell (recomputed from pxPerMeter on build)
    cols: 0, rows: 0,
    blocked: null,      // Uint8Array, 1 = impassable
    ready: false,

    build() {
        const d = Layout.data;
        this.cell = Math.max(10, Math.round(d.world.pxPerMeter * 0.4)); // ~0.4 m cells
        this.cols = Math.ceil(d.world.width / this.cell);
        this.rows = Math.ceil(d.world.height / this.cell);
        const n = this.cols * this.rows;
        const raw = new Uint8Array(n);

        const blockRect = (x, y, w, h) => {
            const c0 = U.clamp(Math.floor(x / this.cell), 0, this.cols - 1);
            const c1 = U.clamp(Math.floor((x + w) / this.cell), 0, this.cols - 1);
            const r0 = U.clamp(Math.floor(y / this.cell), 0, this.rows - 1);
            const r1 = U.clamp(Math.floor((y + h) / this.cell), 0, this.rows - 1);
            for (let r = r0; r <= r1; r++)
                for (let c = c0; c <= c1; c++) raw[r * this.cols + c] = 1;
        };
        const blockLine = (pts, thick) => {
            const t = thick / 2;
            for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1], b = pts[i];
                const len = U.dist(a.x, a.y, b.x, b.y);
                const steps = Math.max(1, Math.ceil(len / (this.cell / 2)));
                for (let s = 0; s <= steps; s++) {
                    const x = U.lerp(a.x, b.x, s / steps), y = U.lerp(a.y, b.y, s / steps);
                    blockRect(x - t, y - t, thick, thick);
                }
            }
        };

        for (const w of d.walls) {
            if (w.kind === 'line') blockLine(w.pts, w.thick || 30);
            else blockRect(w.x, w.y, w.w, w.h);
        }
        for (const s of d.stations) blockRect(s.x, s.y, s.w, s.h);
        for (const t of d.tables) blockRect(t.x, t.y, t.w, t.h);

        // Inflate obstacles by 1 cell so agents don't hug walls with their bodies.
        const blocked = new Uint8Array(n);
        for (let r = 0; r < this.rows; r++) {
            for (let c = 0; c < this.cols; c++) {
                if (!raw[r * this.cols + c]) continue;
                for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
                    const rr = r + dr, cc = c + dc;
                    if (rr >= 0 && rr < this.rows && cc >= 0 && cc < this.cols)
                        blocked[rr * this.cols + cc] = 1;
                }
            }
        }
        this.rawBlocked = raw;
        this.blocked = blocked;
        this.ready = true;
    },

    cellAt(x, y) {
        return {
            c: U.clamp(Math.floor(x / this.cell), 0, this.cols - 1),
            r: U.clamp(Math.floor(y / this.cell), 0, this.rows - 1)
        };
    },
    isBlockedCell(c, r) {
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return true;
        return !!this.blocked[r * this.cols + c];
    },
    isBlockedXY(x, y) { const p = this.cellAt(x, y); return this.isBlockedCell(p.c, p.r); },
    // "Hard" blocked = actual obstacle (not just inflation margin)
    isHardBlockedXY(x, y) {
        const p = this.cellAt(x, y);
        return !!this.rawBlocked[p.r * this.cols + p.c];
    },

    // Nearest free cell to a point (spiral search) - lets targets sit right
    // next to counters/tables (seats, serve points) while paths stay legal.
    nearestFree(x, y, maxRing) {
        const p = this.cellAt(x, y);
        if (!this.isBlockedCell(p.c, p.r)) return p;
        const max = maxRing || 12;
        for (let ring = 1; ring <= max; ring++) {
            for (let dr = -ring; dr <= ring; dr++) {
                for (let dc = -ring; dc <= ring; dc++) {
                    if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
                    if (!this.isBlockedCell(p.c + dc, p.r + dr)) return { c: p.c + dc, r: p.r + dr };
                }
            }
        }
        return null;
    },

    center(c, r) { return { x: (c + 0.5) * this.cell, y: (r + 0.5) * this.cell }; },

    // Grid line-of-sight (for path smoothing and steering checks).
    lineOfSight(x0, y0, x1, y1) {
        const len = U.dist(x0, y0, x1, y1);
        const steps = Math.max(1, Math.ceil(len / (this.cell * 0.5)));
        for (let i = 0; i <= steps; i++) {
            if (this.isBlockedXY(U.lerp(x0, x1, i / steps), U.lerp(y0, y1, i / steps))) return false;
        }
        return true;
    },

    // A* from (x0,y0) to (x1,y1). Returns array of world waypoints (excluding
    // start, including exact goal), or null if unreachable.
    findPath(x0, y0, x1, y1) {
        if (!this.ready) return [{ x: x1, y: y1 }];
        const start = this.nearestFree(x0, y0);
        const goal = this.nearestFree(x1, y1);
        if (!start || !goal) return null;
        if (this.lineOfSight(x0, y0, x1, y1)) return [{ x: x1, y: y1 }];

        const cols = this.cols, rows = this.rows;
        const sIdx = start.r * cols + start.c, gIdx = goal.r * cols + goal.c;
        const gScore = new Float32Array(cols * rows).fill(Infinity);
        const came = new Int32Array(cols * rows).fill(-1);
        const closed = new Uint8Array(cols * rows);
        gScore[sIdx] = 0;

        // binary heap keyed by f
        const heap = [], hPush = (f, idx) => {
            heap.push({ f, idx });
            let i = heap.length - 1;
            while (i > 0) {
                const p = (i - 1) >> 1;
                if (heap[p].f <= heap[i].f) break;
                [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
            }
        };
        const hPop = () => {
            const top = heap[0], last = heap.pop();
            if (heap.length) {
                heap[0] = last;
                let i = 0;
                for (;;) {
                    let m = i; const l = 2 * i + 1, r = l + 1;
                    if (l < heap.length && heap[l].f < heap[m].f) m = l;
                    if (r < heap.length && heap[r].f < heap[m].f) m = r;
                    if (m === i) break;
                    [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
                }
            }
            return top;
        };
        const h = (c, r) => {
            const dc = Math.abs(c - goal.c), dr = Math.abs(r - goal.r);
            return (Math.max(dc, dr) + 0.41 * Math.min(dc, dr));
        };
        hPush(h(start.c, start.r), sIdx);

        const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
                      [1, 1, 1.41], [1, -1, 1.41], [-1, 1, 1.41], [-1, -1, 1.41]];
        let found = false, expanded = 0;
        while (heap.length && expanded < 60000) {
            const { idx } = hPop();
            if (closed[idx]) continue;
            closed[idx] = 1; expanded++;
            if (idx === gIdx) { found = true; break; }
            const c = idx % cols, r = (idx / cols) | 0;
            for (const [dc, dr, cost] of DIRS) {
                const nc = c + dc, nr = r + dr;
                if (this.isBlockedCell(nc, nr)) continue;
                // no cutting corners diagonally
                if (dc && dr && (this.isBlockedCell(c + dc, r) || this.isBlockedCell(c, r + dr))) continue;
                const nIdx = nr * cols + nc;
                if (closed[nIdx]) continue;
                const ng = gScore[idx] + cost;
                if (ng < gScore[nIdx]) {
                    gScore[nIdx] = ng;
                    came[nIdx] = idx;
                    hPush(ng + h(nc, nr), nIdx);
                }
            }
        }
        if (!found) return null;

        // reconstruct
        const cells = [];
        for (let i = gIdx; i !== -1; i = came[i]) cells.push(i);
        cells.reverse();

        // string pulling: drop waypoints with clear line of sight
        const pts = cells.map(i => this.center(i % cols, (i / cols) | 0));
        pts[pts.length - 1] = { x: x1, y: y1 }; // exact goal
        const out = [];
        let anchor = { x: x0, y: y0 };
        let i = 0;
        while (i < pts.length - 1) {
            // furthest visible point from anchor
            let j = pts.length - 1;
            for (; j > i; j--) {
                if (this.lineOfSight(anchor.x, anchor.y, pts[j].x, pts[j].y)) break;
            }
            if (j === i) j = i + 1; // no progress possible; take next cell anyway
            out.push(pts[j]);
            anchor = pts[j];
            i = j;
        }
        if (!out.length) out.push({ x: x1, y: y1 });
        return out;
    }
};
