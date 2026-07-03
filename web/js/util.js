// util.js - math, geometry, random helpers
'use strict';

const U = {
    clamp(v, a, b) { return v < a ? a : (v > b ? b : v); },
    lerp(a, b, t) { return a + (b - a) * t; },
    dist(ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; return Math.sqrt(dx * dx + dy * dy); },
    dist2(ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; return dx * dx + dy * dy; },

    rand(a, b) { return a + Math.random() * (b - a); },
    randInt(a, b) { return Math.floor(U.rand(a, b + 1)); },
    gauss(mean, sd) {
        // Box-Muller
        let u = 0, v = 0;
        while (u === 0) u = Math.random();
        while (v === 0) v = Math.random();
        return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    gaussClamped(mean, sd, lo, hi) { return U.clamp(U.gauss(mean, sd), lo, hi); },
    choice(arr) { return arr[Math.floor(Math.random() * arr.length)]; },
    weightedChoice(items, weightFn) {
        let total = 0;
        for (const it of items) total += weightFn(it);
        if (total <= 0) return items.length ? U.choice(items) : null;
        let r = Math.random() * total;
        for (const it of items) { r -= weightFn(it); if (r <= 0) return it; }
        return items[items.length - 1];
    },

    pointInRect(px, py, r) { return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h; },
    rectsOverlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; },

    // Polyline helpers. pts = [{x,y}, ...]
    polyLength(pts) {
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += U.dist(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
        return len;
    },
    // Point at distance d along polyline; extends past the last point in the
    // final segment's direction so queues can overflow their drawn path.
    pointAlong(pts, d) {
        if (pts.length === 1) return { x: pts[0].x, y: pts[0].y };
        let remaining = d;
        for (let i = 1; i < pts.length; i++) {
            const seg = U.dist(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
            if (remaining <= seg || i === pts.length - 1) {
                const t = seg > 0 ? remaining / seg : 0;
                return {
                    x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
                    y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t
                };
            }
            remaining -= seg;
        }
        return { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y };
    },

    fmtClock(minutesFromMidnight) {
        const m = Math.floor(minutesFromMidnight) % 1440;
        const h = Math.floor(m / 60), mm = m % 60;
        const h12 = ((h + 11) % 12) + 1;
        return `${h12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
    },
    fmtDur(seconds) {
        if (seconds < 90) return Math.round(seconds) + 's';
        return (seconds / 60).toFixed(1) + 'm';
    },
    parseClock(str) { // "11:00" -> minutes from midnight
        const m = /^(\d{1,2}):(\d{2})$/.exec((str || '').trim());
        if (!m) return null;
        return U.clamp(+m[1], 0, 23) * 60 + U.clamp(+m[2], 0, 59);
    },

    downloadText(filename, text) {
        const blob = new Blob([text], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },

    uid() { return 'id' + (U._uid = (U._uid || 0) + 1) + '_' + Date.now().toString(36); },

    escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
};
