// app.js - the page: main loop, map input, windows and the side panel.
// Sections: Csv (pure parsing) / helpers / App core / map input / windows /
// panel: now, findings, setup, menus / start.
'use strict';

// =====================================================================
// Csv: reading door counts and menus. No DOM, so it can be tested in Node.
// =====================================================================
const Csv = {
    // text -> rows of trimmed cells. Copes with quotes and , ; tab | separators.
    rows(text) {
        text = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const head = text.split('\n').filter(l => l.trim()).slice(0, 12);
        const outside = l => l.replace(/"[^"]*"/g, '');
        let sep = ',', best = 0;
        for (const s of ['\t', ';', ',', '|']) { const n = head.filter(l => outside(l).includes(s)).length; if (n > best) { best = n; sep = s; } }
        const out = []; let row = [], cell = '', q = false, line = 1;
        const endCell = () => { row.push(cell.trim()); cell = ''; }, endRow = () => { endCell(); if (row.some(c => c !== '')) { row.line = line; out.push(row); } row = []; line++; }; // blank lines are dropped, so rows keep the number a spreadsheet shows
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
            else if (c === '"' && !cell.trim()) { q = true; cell = ''; }
            else if (c === sep) endCell(); else if (c === '\n') endRow(); else cell += c;
        }
        endRow();
        return out;
    },
    // '11:15', '11:15 PM', '2025-03-04T11:15:00', '3/4/2025 11:15' -> {min, ampm, date}
    time(s) {
        s = String(s || '').trim();
        let m = /(?:^|[^\d:])(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m\b\.?)?/i.exec(s), h, mi = 0, sec = 0, ap;
        if (m) { h = +m[1]; mi = +m[2]; sec = +(m[3] || 0); ap = m[4]; }
        else if ((m = /^(\d{1,2})\s*([ap])\.?\s?m\.?$/i.exec(s))) { h = +m[1]; ap = m[2]; } else return null;
        if (mi > 59 || sec > 59 || h > 24 || (ap && (h < 1 || h > 12))) return null;
        if (ap) h = h % 12 + (/p/i.test(ap) ? 12 : 0);
        const d = /(\d{4}-\d{1,2}-\d{1,2})|(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})|(\d{1,2}[ -][A-Za-z]{3,9}[ -]\d{2,4})|([A-Za-z]{3,9} \d{1,2},? \d{4})/.exec(s);
        return { min: (h % 24) * 60 + mi + sec / 60, ampm: !!ap, date: d ? d[0] : null };
    },
    number(s) { const t = String(s == null ? '' : s).trim().replace(/^[^\d.-]+(?=\d)/, ''); if (!/^-?[\d, ]*\.?\d+$/.test(t)) return null; const v = +t.replace(/[, ]/g, ''); return isFinite(v) ? v : null; },

    // Work out what a table of door counts means. pick: {time, count, day} overrides.
    // count = column number, or -1 for "each row is one student".
    counts(rows, pick) {
        pick = pick || {};
        const fail = error => ({ error, rows: rows.length });
        if (!rows.length) return fail('The file is empty.');
        const W = rows.reduce((m, r) => Math.max(m, r.length), 0), cols = Array.from({ length: W }, (_, i) => i), filled = r => r.filter(c => c).length;
        // exports often start with a report title or a print date: skip lines with one cell on top of a wider table
        let top = 0; if (rows.filter(r => filled(r) > 1).length > rows.length / 2) while (top < rows.length - 1 && filled(rows[top]) < 2) top++;
        const first1 = rows.findIndex((r, i) => i >= top && r.some(c => this.time(c))), wordy = r => r.some(c => c && this.number(c) === null) && !r.some(c => this.time(c));
        const words = r => r.filter(c => c && this.number(c) === null).length; let hi = -1; // the header is the wordiest line above the first time
        for (let i = top; i < first1; i++) if (wordy(rows[i]) && (hi < 0 || words(rows[i]) >= words(rows[hi]))) hi = i;
        const head = hi >= 0 ? rows[hi] : null, body = rows.slice(hi >= 0 ? hi + 1 : top);
        const name = i => head && head[i] ? head[i] : 'Column ' + (i + 1);
        const share = (i, f) => body.reduce((n, r) => n + (f(r[i]) != null ? 1 : 0), 0) / Math.max(1, body.length);
        const times = cols.filter(i => share(i, c => this.time(c)) >= 0.5);
        if (!times.length) return fail('No column with times was found. Times should look like 11:15, 11:15 AM or 2025-03-04 11:15.');
        const tc = pick.time != null && times.includes(pick.time) ? pick.time : times[0];
        // money is never a head count: a swipe export with $0.00 on every row still means one student per row
        const money = i => share(i, c => /^[-(]?\s*(?:[$\u20ac\u00a3]|USD)/i.test(c || '') || null) >= 0.5 || (head && /amount|price|cost|balance|tender|revenue|tax\b|fee\b|dollar/i.test(name(i)));
        const nums = cols.filter(i => !times.includes(i) && !money(i) && share(i, c => this.number(c)) >= 0.5);
        const COUNT = /count|swipe|entr|student|total|visit|transaction|guest|cover|quantity|qty|people|patron|meals/i;
        const looksId = i => {
            if (head && /\b(id|card|number|no|zip|year|day|month|week|terminal|register|reader|lane|receipt|check)\b/i.test(name(i)) && !/count|total|swipes|students/i.test(name(i))) return true;
            const v = body.map(r => this.number(r[i])).filter(x => x != null); return (!v.some(x => x > 0) && !COUNT.test(name(i))) || (v.length > 3 && v.reduce((a, b) => a + b, 0) / v.length > 5000);
        };
        const good = nums.filter(i => !looksId(i)), named = good.filter(i => head && COUNT.test(name(i)));
        // counts come at a steady beat (11:00, 11:15, 11:30); card swipes come at any second
        const beat = body.map(r => this.time(r[tc])).filter(Boolean).map(t => t.min), gaps = new Map(); beat.forEach((m, i) => { if (i) { const g = Math.round(Math.abs(m - beat[i - 1]) * 60); gaps.set(g, (gaps.get(g) || 0) + 1); } });
        const odd = beat.length > 2 && (Math.max(...gaps.values()) < (beat.length - 1) * 0.5 || beat.filter(m => m % 1).length > beat.length / 2);
        let cc = pick.count != null ? pick.count : named.length ? named[0] : good.length && !odd ? good[0] : -1;
        if (cc >= 0 && !nums.includes(cc)) cc = -1;

        const recs = []; let bad = 0, sample = '', totals = 0;
        body.forEach((r, i) => { const t = this.time(r[tc]), n = cc < 0 ? 1 : this.number(r[cc]); if (!t || n == null || n < 0) { if (r.some(c => /^(grand |sub)?-?\s*totals?\b/i.test(c))) totals++; else if (r.some(c => c)) { bad++; if (!sample) sample = `row ${r.line || i + 1}: ${r.filter(c => c).join(', ').slice(0, 60)}`; } return; } recs.push({ min: t.min, ampm: t.ampm, n, date: t.date }); });
        if (!recs.length) return fail('No rows with both a time and a number were found.');
        // dates may sit in their own column
        if (!recs.some(r => r.date)) { const dc = cols.find(i => i !== tc && i !== cc && share(i, c => /^\d{4}-\d{1,2}-\d{1,2}$|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(c || '') ? 1 : null) > 0.5); if (dc != null) { let k = 0; for (const r of body) { const t = this.time(r[tc]), n = cc < 0 ? 1 : this.number(r[cc]); if (!t || n == null || n < 0) continue; recs[k++].date = r[dc]; } } }
        // 11:15, 12:00, 1:15 with no AM/PM: once the clock runs backwards it is afternoon
        let guessed = false;
        if (!recs.some(r => r.ampm) && recs.every(r => r.min < 13 * 60)) {
            let add = 0, last = -1, day = recs[0].date;
            for (const r of recs) { if (r.date !== day) { add = 0; last = -1; day = r.date; } if (r.min + add < last - 60 && last >= 10 * 60 && last < 13 * 60) { add = 720; guessed = true; } r.min += add; last = r.min; }
        }
        const days = [...new Set(recs.map(r => r.date).filter(Boolean))], day = days.length > 1 ? (days.includes(pick.day) ? pick.day : 'average') : null;
        const use = day && day !== 'average' ? recs.filter(r => r.date === day) : recs, div = day === 'average' ? days.length : 1;
        // spacing between rows
        const u = [...new Set(use.map(r => r.min))].sort((a, b) => a - b); let step = 0;
        if (cc >= 0 && u.length > 1) { const d = new Map(); for (let i = 1; i < u.length; i++) { const g = Math.round((u[i] - u[i - 1]) * 100) / 100; d.set(g, (d.get(g) || 0) + 1); } step = [...d].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]; if (step < 1) step = 0; if (step > 120) step = 60; }
        const recs2 = use.map(r => ({ from: r.min, to: r.min + (step || 0), n: r.n / div }));
        const total = recs2.reduce((a, r) => a + r.n, 0), first = u[0], last = u[u.length - 1] + step;
        return { recs: recs2, total, first, last, step, perRow: cc < 0, rows: recs.length, bad, sample, totals, guessed, days, day, timeCol: tc, countCol: cc, times: times.map(i => ({ i, name: name(i) })), nums: nums.map(i => ({ i, name: name(i) })), ambiguous: (named.length !== 1 && good.length > 1) || times.length > 1 || (good.length > 0 && cc < 0) };
    },
    // Spread records over bins. Totals are preserved; anything outside is reported.
    bin(recs, start, minutes, size) {
        const n = Math.max(1, Math.ceil(minutes / size)), bins = new Array(n).fill(0), end = start + minutes; let outside = 0;
        for (const r of recs) {
            let from = r.from; if (from < start && from + 1440 < end) from += 1440; // after midnight
            const len = r.to - r.from;
            if (len <= 0) { if (from >= start && from < end) bins[Math.min(n - 1, Math.floor((from - start) / size))] += r.n; else outside += r.n; continue; }
            const a = Math.max(from, start), b = Math.min(from + len, end); if (b <= a) { outside += r.n; continue; }
            outside += r.n * (1 - (b - a) / len);
            for (let i = Math.floor((a - start) / size); i < n && start + i * size < b - 1e-9; i++) bins[i] += r.n * Math.max(0, Math.min(b, start + (i + 1) * size) - Math.max(a, start + i * size)) / len;
        }
        return { bins, outside };
    },
    // Change the width of existing bins without changing the total.
    rebin(rates, oldSize, newSize, minutes) {
        const recs = []; for (let i = 0; i < Math.ceil(minutes / oldSize); i++) { const from = i * oldSize, to = Math.min(minutes, from + oldSize); recs.push({ from, to, n: (rates[i] || 0) * (to - from) }); }
        return this.bin(recs, 0, minutes, newSize).bins.map((n, i) => n / (Math.min(minutes, (i + 1) * newSize) - i * newSize));
    },

    // ---------- menus ----------
    menu(rows) {
        if (!rows.length) return { error: 'The file is empty.' };
        const low = rows[0].map(c => c.toLowerCase()), find = re => low.findIndex(c => re.test(c));
        const isHead = low.some(c => /^(station|counter|item|dish|name|food|menu item|location)$/.test(c)) || (find(/station|counter/) >= 0 && find(/item|dish/) >= 0);
        const at = isHead ? { st: find(/station|counter|location|concept/), it: find(/item|dish|food|^name$/), tags: find(/tag|diet|label|allerg/), pop: find(/pop|weight|share|demand/), vegan: find(/^vegan/), vege: find(/^vegetarian|^veg$|^veggie/), gf: find(/gluten|^gf/), halal: find(/halal/), type: find(/^type|category/), day: find(/^(day|date|weekday)/), meal: find(/^meal( period)?$|^(daypart|period|service)$/) } : { st: 0, it: 1, tags: 2, pop: 3, vegan: -1, vege: -1, gf: -1, halal: -1, type: -1, day: -1, meal: -1 };
        if (at.st < 0 || at.it < 0) return { error: 'The file needs a column for the station and a column for the item.' };
        const yes = v => /^(y|yes|true|1|x|✓)$/i.test(String(v || '').trim()), out = []; let bad = 0;
        for (const r of isHead ? rows.slice(1) : rows) {
            const station = r[at.st] || '', item = r[at.it] || ''; if (!station || !item) { bad++; continue; }
            const tags = ((at.tags >= 0 ? r[at.tags] || '' : '') + ' ' + (at.type >= 0 ? r[at.type] || '' : '')).toLowerCase();
            const vegan = /\bvegan\b|\bvg\b/.test(tags) || (at.vegan >= 0 && yes(r[at.vegan])), vege = /vegetarian|\bveggie\b|\bveg\b|\bv\b/.test(tags) || (at.vege >= 0 && yes(r[at.vege]));
            const p = at.pop >= 0 ? this.number(r[at.pop]) : null;
            out.push({ station, day: at.day >= 0 ? r[at.day] || '' : '', meal: at.meal >= 0 ? r[at.meal] || '' : '', item: { name: item, veg: vegan ? 'vegan' : vege ? 'vegetarian' : 'meat', gf: /gluten.?free|\bgf\b/.test(tags) || (at.gf >= 0 && yes(r[at.gf])), halal: /halal/.test(tags) || (at.halal >= 0 && yes(r[at.halal])), pop: p == null ? 1 : Math.min(10, Math.max(0.1, p)) } });
        }
        return out.length ? { items: out, bad } : { error: 'No rows with both a station and an item were found.' };
    },
    // best station for a name in the file, or null
    match(name, stations) {
        const n = s => s.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim(), a = n(name); if (!a) return null;
        const exact = stations.filter(s => n(s.name) === a || s.name.toLowerCase().trim() === name.toLowerCase().trim()); if (exact.length) return exact[0];
        const part = stations.filter(s => { const b = n(s.name); return b && ((' ' + b + ' ').includes(' ' + a + ' ') || (' ' + a + ' ').includes(' ' + b + ' ')); }); if (part.length === 1) return part[0];
        const flat = s => n(s).replace(/ /g, '').replace(/s$/, ''), near = stations.filter(s => flat(s.name) === flat(name)); if (near.length === 1) return near[0];
        const dist = (p, q) => { let d = Array.from({ length: q.length + 1 }, (_, i) => i); for (let i = 1; i <= p.length; i++) { const e = [i]; for (let j = 1; j <= q.length; j++) e[j] = Math.min(d[j] + 1, e[j - 1] + 1, d[j - 1] + (p[i - 1] === q[j - 1] ? 0 : 1)); d = e; } return d[q.length]; };
        const close = stations.map(s => ({ s, d: dist(flat(name), flat(s.name)) })).filter(e => e.d <= Math.max(1, Math.floor(flat(name).length / 5))).sort((x, y) => x.d - y.d);
        return close.length === 1 || (close[1] && close[0].d < close[1].d) ? close[0].s : null;
    }
};

// =====================================================================
// Small helpers. h() builds elements and only ever inserts text as text.
// =====================================================================
const $ = id => document.getElementById(id);
function h(tag, attrs, ...kids) {
    const [t, ...cls] = tag.split('.'), e = document.createElement(t || 'div'); if (cls.length) e.className = cls.join(' ');
    for (const k in attrs || {}) {
        const v = attrs[k]; if (v == null || v === false) continue;
        if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') e.style.cssText = v; else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'open' || k === 'selected') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(3)) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
}
function s(tag, attrs, ...kids) { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]); for (const c of kids) e.append(c); return e; }
const ICON = {
    play: 'M8 5l11 7-11 7z', pause: 'M7 5h3v14H7zM14 5h3v14h-3z', menu: 'M4 7h16M4 12h16M4 17h16', undo: 'M8 5L4 9l4 4M4 9h9a6 6 0 010 12h-2', redo: 'M16 5l4 4-4 4M20 9h-9a6 6 0 000 12h2',
    restart: 'M5 5v5h5M5.5 10a7.5 7.5 0 11-1 5', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', x: 'M6 6l12 12M18 6L6 18', fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z',
    warn: 'M12 4L2.8 20h18.4zM12 10v4.5M12 17.4v.1', bad: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7.5v5.5M12 16.4v.1', good: 'M12 3a9 9 0 100 18 9 9 0 000-18zM8 12.3l2.8 2.7L16 9.6', info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v5M12 7.6v.1',
    save: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14', open: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14', hall: 'M4 20V9l8-5 8 5v11zM9 20v-6h6v6', up: 'M6 15l6-6 6 6'
};
const icon = n => s('svg', { class: 'i', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: ICON[n] }));
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
const fmtMin = sec => sec / 60 < 9.95 ? (sec / 60).toFixed(1) : String(Math.round(sec / 60));
const fmtDur = sec => sec < 60 ? `${Math.round(sec)} sec` : `${Math.floor(sec / 60)} min ${String(Math.floor(sec % 60)).padStart(2, '0')} sec`;
const timeText = min => { const t = ((Math.round(min) % 1440) + 1440) % 1440; return `${(Math.floor(t / 60) + 11) % 12 + 1}:${String(t % 60).padStart(2, '0')} ${t < 720 ? 'AM' : 'PM'}`; };
const setText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const openMin = S => { const [a, b] = (S || Layout.settings).openTime.split(':').map(Number); return a * 60 + b; };
const stationsOf = data => (data || Layout.data).floors.flatMap(f => f.stations);
const DIETS = () => DiningEngine.DIETS;

// A small time chart in SVG with a hover read-out.
class Chart {
    constructor(o) { // {height, series:[{key,label,color}], stacked, label}
        this.o = o; this.pts = []; this.svg = s('svg', { role: 'img', 'aria-label': o.label, height: o.height }); this.el = h('div.chart', {}, this.svg);
        this.g = s('g'); this.areas = o.series.map(q => s('path', o.stacked ? { fill: q.color, stroke: '#fffdf6', 'stroke-width': 1.5 } : { fill: 'none', stroke: q.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
        this.wash = o.stacked ? null : s('path', { fill: o.series[0].color, 'fill-opacity': .12 });
        this.cross = s('line', { stroke: '#16241e', 'stroke-width': 1, visibility: 'hidden' }); this.svg.append(this.g, ...(this.wash ? [this.wash] : []), ...this.areas, this.cross);
        this.svg.addEventListener('pointermove', e => this.hover(e)); this.svg.addEventListener('pointerleave', () => this.leave());
    }
    update(pts, tEnd) {
        const n = pts.length, every = Math.max(1, Math.floor(n / 150)); this.pts = every > 1 ? pts.filter((_, i) => i % every === 0 || i === n - 1) : pts; this.tEnd = Math.max(tEnd, 60); this.draw();
    }
    draw() {
        const W = this.el.clientWidth || this.w || 320, H = this.o.height, L = 28, B = 18, T = 8, O = this.o, P = this.pts; this.w = W;
        const sum = p => O.stacked ? O.series.reduce((a, q) => a + p[q.key], 0) : Math.max(...O.series.map(q => p[q.key]));
        const peak = Math.max(O.min || 4, ...P.map(sum)), stepY = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(v => peak / v <= 4) || 2000, max = Math.ceil(peak / stepY) * stepY;
        const X = this.X = t => L + t / this.tEnd * (W - L - 6), Y = v => T + (1 - v / max) * (H - T - B); this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        const g = []; for (let v = 0; v <= max; v += stepY) g.push(s('line', { x1: L, x2: W, y1: Y(v), y2: Y(v), stroke: v ? '#e6e2d3' : '#a9b3a6', 'stroke-width': 1 }), s('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, String(v)));
        const o0 = openMin(), hrs = this.tEnd / 3600, gap = hrs > 9 ? 180 : hrs > 5 ? 120 : hrs > 2.4 ? 60 : hrs > 1 ? 30 : 15;
        for (let m = Math.ceil(o0 / gap) * gap; (m - o0) * 60 <= this.tEnd; m += gap) { const x = X((m - o0) * 60); if (x < L + 8 || x > W - 14) continue; g.push(s('text', { x, y: H - 3, 'text-anchor': 'middle' }, timeText(m).replace(/ [AP]M/, ''))); }
        this.g.replaceChildren(...g);
        const base = P.map(() => 0), line = f => P.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(f(p, i)).toFixed(1)}`).join('');
        O.series.forEach((q, k) => {
            if (P.length < 2) { this.areas[k].setAttribute('d', ''); return; }
            if (O.stacked) { const up = line((p, i) => base[i] + p[q.key]), back = P.map((p, i) => `L${X(p.t).toFixed(1)} ${Y(base[i]).toFixed(1)}`).reverse().join(''); this.areas[k].setAttribute('d', up + back + 'Z'); P.forEach((p, i) => { base[i] += p[q.key]; }); }
            else { const d = line(p => p[q.key]); this.areas[k].setAttribute('d', d); if (!k) this.wash.setAttribute('d', `${d}L${X(P[P.length - 1].t)} ${Y(0)}L${X(P[0].t)} ${Y(0)}Z`); }
        });
        this.cross.setAttribute('y1', T); this.cross.setAttribute('y2', H - B);
    }
    hover(e) {
        if (this.pts.length < 2) return;
        const r = this.svg.getBoundingClientRect(), x = (e.clientX - r.left) * (this.w / r.width), p = this.pts.reduce((a, b) => Math.abs(this.X(b.t) - x) < Math.abs(this.X(a.t) - x) ? b : a);
        for (const k of ['x1', 'x2']) this.cross.setAttribute(k, this.X(p.t)); this.cross.setAttribute('visibility', 'visible');
        tip(e.clientX, r.top, h('div', {}, h('b', {}, timeText(openMin() + p.t / 60))), this.o.series.slice().reverse().map(q => h('div', {}, h('i', { style: `background:${q.color}` }), h('b', {}, String(Math.round(p[q.key]))), q.label)));
    }
    leave() { this.cross.setAttribute('visibility', 'hidden'); $('tip').hidden = true; }
}
function tip(x, y, ...kids) { const t = $('tip'); t.replaceChildren(...kids.flat()); t.hidden = false; const r = t.getBoundingClientRect(); t.style.left = clamp(x - r.width / 2, 6, innerWidth - r.width - 6) + 'px'; t.style.top = Math.max(6, y - r.height - 6) + 'px'; }

// =====================================================================
// App core
// =====================================================================
const App = {
    mode: 'run', sim: null, issues: [], playing: false, speed: 5, SPEEDS: [1, 5, 20, 60],
    tab: 'now', sel: [], flash: null, follow: false, ff: null, _issueFns: [],
    prev: { x: new Float32Array(4096), y: new Float32Array(4096), f: new Int8Array(4096).fill(-1), n: 0 }, alpha: 1, owed: 0,
    perf: { frame: 0, step: 0, draws: 0 },

    // ---------- the simulated day ----------
    // Two kinds of change: ones that move things around need a fresh start; servers, opening,
    // menus and names can be applied to the day that is running.
    hardKey(d) {
        return JSON.stringify([d.floors.map(f => [f.id, f.width, f.height, f.pxPerMeter, f.walls, f.tables, f.entrances, f.exits, f.stations.map(q => [q.id, q.kind, q.x, q.y, q.w, q.h, q.rot, q.queue, q.style, q.startEnd]), f.restrooms]), d.connectors]);
    },
    fullKey() { return JSON.stringify([Layout.data.floors.map(f => ({ ...f, image: 0, name: 0, stations: f.stations.map(q => ({ ...q, color: 0 })) })), Layout.data.connectors, Layout.settings]); },
    build() {
        const data = JSON.parse(JSON.stringify(Layout.data, (k, v) => k === 'src' ? '' : v));
        this.sim = new DiningEngine.Sim(data, clone(Layout.settings), { seed: 1 }); this.tried.clear();
        this.hard = this.hardKey(Layout.data); this.owed = 0; this.alpha = 1; this.prev.f.fill(-1); this.prev.n = 0; Render._hops.clear(); this.saidDone = false;
        this.setIssues(this.sim.issues);
        for (const w of Object.values(Windows.open)) if (w.type === 'student' || !this.exists(w)) Windows.close(w.type); else Windows.rebuild(w);
        this.follow = false; Render.need = true;
    },
    exists(w) { const k = { station: 'stations', connector: 'connectors', restroom: 'restrooms' }[w.type]; return !!k && (this.sim[k] || []).some(q => q.id === w.id); },
    restart(play) { this.ff = null; this.build(); if (play != null) this.playing = play; this.refresh(true); },
    applySoft() {
        const sim = this.sim, now = new Map(stationsOf().map(q => [q.id, q]));
        for (const st of sim.stations) {
            const q = now.get(st.id), o = st.src; if (!q) continue;
            st.name = o.name = q.name; o.color = st.color = q.color; o.serviceMean = q.serviceMean; o.serviceSd = q.serviceSd;
            if (JSON.stringify(o.menu) !== JSON.stringify(q.menu)) st.menu = o.menu = clone(q.menu);
            if (o.servers !== q.servers) { o.servers = q.servers; if (!walks(q) && st.spots.length !== q.servers) sim.setServers(st.id, q.servers); }
            if (o.closed !== q.closed) { o.closed = q.closed; if (st.open === q.closed) sim.setOpen(st.id, !q.closed); }
        }
        Object.assign(sim.settings, clone(Layout.settings)); sim.avgParty = sim.partyMix().reduce((a, [n, p]) => a + n * p, 0);
    },
    onLayout() {
        for (const b of document.querySelectorAll('#toasts .toast button:not(.close)')) b.parentNode.remove(); // an old Undo button would now undo something else
        Render.setFloor(clamp(Render.floor, 0, Layout.data.floors.length - 1)); Render.invalidate(); if (this.mode === 'run') { if (this.autoFit) Render.fit(); else Render.rearrange(); }
        if (this.mode === 'run') {
            if (this.hardKey(Layout.data) !== this.hard) this.build(); else this.applySoft();
            this.checkSoon();
        } else this.checkSoon();
        UI.hallNote(); if (Layout.saveError && !this.warnedSave) { this.warnedSave = true; this.toast(Layout.saveError); }
        this.refresh(true); Panel.layoutChanged();
    },
    checkSoon() { clearTimeout(this._chk); this._chk = setTimeout(() => { try { this.setIssues(DiningEngine.validate(JSON.parse(JSON.stringify(Layout.data, (k, v) => k === 'src' ? '' : v)))); } catch (e) { console.warn(e); } }, 350); },
    setIssues(list) { this.issues = list.slice(); for (const f of this._issueFns) try { f(this.issues); } catch (e) { console.warn(e); } UI.issues(); },
    onIssues(fn) { this._issueFns.push(fn); },
    requestDraw() { Render.need = true; }, // the editor calls Render.invalidate() when the drawing itself changed
    openPanel() { // bring the panel into view: on a phone, unfold the sheet if it is folded
        const el = this.mode === 'edit' ? $('editor') : $('panes');
        if (isPhone() && document.body.dataset.sheet === 'low') { UI.sheet('mid'); el.scrollTop = 0; }
        return el;
    },

    // ---------- modes and floors ----------
    setMode(m) {
        if (m === this.mode) return;
        this.ff = null; this.mode = m; document.body.dataset.mode = m; UI.closePops();
        if (m === 'edit') { // one floor at a time: the one being looked at
            const all = Render.all(); this.back = { all: Render.showAll, floor: Render.floor, cam: { ...Render.cam }, place: Render.place.map(q => ({ ...q })), fit: this.autoFit, W: innerWidth };
            if (all && !this.autoFit) { const c = Render.middle(); Render.setFloor(Render.floorAt(c.x, c.y)); }
            Render.editing = true; Render.hover = null; if (all) this.autoFit = true;
            this.wasPlaying = this.playing; this.playing = false; if (isPhone()) UI.sheet('mid'); Editor.enter && Editor.enter();
        } else {
            Editor.exit && Editor.exit(); this.canvasCursor(''); Render.editing = false; if (this.hardKey(Layout.data) !== this.hard) { const had = this.sim.time > 0; this.build(); if (had) this.toast('The layout changed, so the day starts again from opening time.'); } else this.applySoft(); if (isPhone()) UI.sheet('low');
            const b = this.back; Render.invalidate(); if (b && b.all && Layout.data.floors.length > 1) { Render.showAll = true; this.autoFit = b.fit || b.W !== innerWidth; if (!this.autoFit) { Render.cam = b.cam; Render.place = b.place; Render.floor = Math.min(b.floor, Layout.data.floors.length - 1); Render.rearrange(); } }
        }
        Render.invalidate(); this.layoutPage(); this.refresh(true);
    },
    showEverything() { Render.showAll = true; this.autoFit = true; this.follow = false; Render.fit(); UI.floors(); UI.legend(); },
    setFloor(i) { // show one floor by itself; while editing, the floor to work on
        const F = Layout.data.floors; if (!F[i]) return;
        if (Render.all()) { Render.showAll = false; Render.setFloor(i); this.autoFit = true; Render.fit(); UI.floors(); UI.legend(); return; }
        if (i === Render.floor) return; const m = Render.middle(), c = Render.toWorld(m.x, m.y), k = Render.f().pxPerMeter, S = Render.cam.s, b = F[i];
        Render.setFloor(i); if (this.autoFit) Render.fit(); else Render.centerOn(c.x / k * b.pxPerMeter, c.y / k * b.pxPerMeter, S / b.pxPerMeter);
        if (!this.autoFit) { // a close-up of one floor is often a bare patch of another: show the whole floor instead
            const I = Render.insets, p = Render.toWorld(I.l, I.t), q = Render.toWorld(Render.W - I.r, Render.H - I.b), seen = o => o.x < q.x && o.y < q.y && o.x + o.w > p.x && o.y + o.h > p.y;
            if (![...b.stations, ...b.tables, ...Layout.data.connectors.flatMap(k => k.ends.filter(e => e.floor === b.id))].some(seen)) { this.autoFit = true; Render.fit(); }
        }
        if (this.mode === 'edit' && Editor.floorChanged) Editor.floorChanged(); UI.floors(); UI.legend();
    },
    goTo(floor, x, y, minMeter) { // pan to a place, zooming in if needed
        if (Render.all()) Render.floor = floor; else if (floor !== Render.floor) this.setFloor(floor); this.autoFit = false; this.follow = false;
        Render.centerOn(x, y, Math.max(Render.cam.s, minMeter || 26) / Layout.data.floors[floor].pxPerMeter, floor); this.flash = { floor, x, y, until: performance.now() + 2200 };
        if (isPhone()) UI.sheet('low');
    },
    findPlace(id) { const F = Layout.data.floors; for (let i = 0; i < F.length; i++) for (const k of ['stations', 'restrooms']) { const q = (F[i][k] || []).find(o => o.id === id); if (q) return { i, q }; } const c = Layout.data.connectors.find(o => o.id === id); return c ? { i: Layout.floorIndex(c.ends[0].floor), q: c.ends[0] } : null; },
    goPlace(id) { const p = this.findPlace(id); if (p) this.goTo(p.i, p.q.x + p.q.w / 2, p.q.y + p.q.h / 2); return !!p; },

    // ---------- time ----------
    toggle() { if (this.mode !== 'run') return; if (this.sim.done) { this.restart(true); return; } this.playing = !this.playing; this.owed = 0; UI.bar(); },
    setSpeed(v) { this.speed = v; this.owed = 0; this.meas = null; UI.bar(); },
    endTime() { return Math.max(Layout.settings.durationMin * 60 + 1800, this.sim ? this.sim.time : 0); },
    rushTime() { // when the last 25 minutes brought in the most people
        const S = Layout.settings, n = S.durationMin; let sum = 0, best = 0, at = 0; const r = t => t < 0 || t >= n ? 0 : S.arrivalRates[Math.floor(t / S.binMin)] || 0;
        for (let t = 0; t < n; t++) { sum += r(t) - r(t - 25); if (sum > best + 1e-6) { best = sum; at = t + 1; } } return Math.min(at + 5, n) * 60;
    },
    skipTo(t) {
        if (this.mode !== 'run') return; t = clamp(t, 0, this.endTime());
        if (t < this.sim.time - 1) { const p = this.playing; this.build(); this.playing = p; }
        if (t - this.sim.time < 1) { this.refresh(true); return; }
        this.ff = { from: this.sim.time, to: t };
    },
    remember() { // where everyone is now, so the next step can be drawn smoothly
        const P = this.prev, S = this.sim; if (S.nextId > P.x.length) { const n = S.nextId * 2; for (const k of ['x', 'y']) { const o = P[k]; P[k] = new Float32Array(n); P[k].set(o); } const f = P.f; P.f = new Int8Array(n).fill(-1); P.f.set(f); }
        for (const a of S.agents) if (a.id < P.n && P.f[a.id] >= 0 && P.f[a.id] !== a.floor) Render.hop(a, P.x[a.id], P.y[a.id], P.f[a.id]); P.n = S.nextId; for (const a of S.agents) { P.x[a.id] = a.x; P.y[a.id] = a.y; P.f[a.id] = a.floor; }
    },
    frame(now) {
        requestAnimationFrame(t => this.frame(t));
        const dt = Math.min(0.1, Math.max(0, (now - (this.last || now)) / 1000)); this.last = now;
        if (document.hidden) return;
        const t0 = performance.now(), sim = this.sim; let moved = false, n = 0;
        if (this.mode === 'run' && this.ff) {
            const t = this.ff.to; while (sim.time < t && !sim.done && performance.now() - t0 < 26) { sim.step(0.2); n++; } this.alpha = 1; moved = true; this.prev.n = 0;
            if (sim.time >= t || sim.done) { this.ff = null; this.refresh(true); } UI.skip();
        } else if (this.mode === 'run' && this.playing && !sim.done) {
            const st = this.speed <= 5 ? 0.1 : 0.2, a0 = sim.time; this.owed += dt * this.speed;
            while (this.owed >= st && !sim.done) { if (performance.now() - t0 > 11) { this.owed = Math.min(this.owed, st); break; } this.remember(); sim.step(st); this.owed -= st; n++; }
            this.alpha = clamp(this.owed / st, 0, 1); moved = true;
            const m = this.meas || (this.meas = { real: 0, sim: 0 }); m.real += dt; m.sim += sim.time - a0; if (m.real > 1.5) { this.real = m.sim / m.real; this.meas = null; UI.speed(); }
        }
        const t1 = performance.now(); if (n) this.perf.step = this.perf.step * 0.9 + (t1 - t0) * 0.1;
        if (sim.done && this.mode === 'run' && !this.saidDone) { this.saidDone = true; this.playing = false; UI.bar(); this.refresh(true); if (sim.stats.entered) this.toast(`The day is over. ${plural(sim.stats.fed, 'student')} got food${sim.stats.hungry ? `, ${sim.stats.hungry} left without any` : ''}.`, { label: 'Start again', run: () => this.restart(true) }); }
        this.track();
        const flash = this.flash && now < this.flash.until; if (flash || moved || this.mode === 'edit') Render.need = true;
        if (this.mode === 'run' && this.sel.some(e => e.type === 'student') && !Render.reduced) Render.need = true;
        if (Render.need) { Render.need = false; if (Render.draw({ ...this.scene(), now })) Render.need = true; this.perf.draws++; }
        this.perf.frame = this.perf.frame * 0.9 + (performance.now() - t0) * 0.1;
        if (now - (this.slowAt || 0) > (this.playing || this.ff ? 250 : 600)) { this.slowAt = now; this.refresh(false); }
    },
    scene() { return { mode: this.mode, sim: this.sim, alpha: this.alpha, prev: this.prev, sel: this.sel, flash: this.flash, lineOf: q => this.lineOf(q) }; },
    track() { // keep a chosen student in view
        const e = this.sel.find(q => q.type === 'student'); if (!e || this.mode !== 'run') return; const a = e.agent; if (a.state === 'gone') { this.follow = false; return; }
        if (e.floor !== a.floor) { e.floor = a.floor; if (Render.all()) Render.floor = a.floor; else if (a.floor !== Render.floor) this.setFloor(a.floor); }
        if (this.follow && Render.shows(a.floor)) { const p = Render.agentScreen(a, this.scene()), m = Render.middle(), dx = m.x - p.x, dy = m.y - p.y, k = Render.reduced ? 1 : 0.12; if (Math.abs(dx) + Math.abs(dy) > 1) Render.panBy(dx * k, dy * k); }
    },
    // Every place that shows a line (signs, Now, station window) uses this one reading, so they never disagree.
    readLines() { const sim = this.sim; this.board = { sim, at: new Map(sim.stations.map(q => [q.id, { n: q.line.members.length, wait: sim.expectedWait(q) }])) }; Render.need = true; },
    lineOf(q) { if (!this.board || this.board.sim !== this.sim) this.readLines(); return this.board.at.get(q.id) || { n: q.line.members.length, wait: this.sim.expectedWait(q) }; },
    // Stations changed in today's run but not kept, so full-day runs do not know about them yet.
    tried: new Set(),
    liveChanges() { return this.sim.stations.filter(q => this.tried.has(q.id) && q.reachable && changed(q)); },
    keepLive(q) { const L = stationsOf().find(o => o.id === q.id); if (!L) return; if (!walks(q)) L.servers = q.spots.length; L.closed = !q.open; q.src.servers = L.servers; q.src.closed = L.closed; },
    refresh(full) { this.readLines(); UI.bar(); UI.floors(); this.obstacles(); Windows.update(); Panel.update(full); Timeline.draw(); },
    stateOf(a) {
        if (a.mode === 'ride') return a.ride && a.ride.conn.kind === 'elevator' ? 'Riding the elevator' : 'On the stairs';
        if (a.mode === 'lift') return 'Waiting for the elevator';
        const at = a.stn && a.stn.name;
        if (at && a.state === 'browsing') return `Going to look at ${at}`;
        if (at && a.state === 'looking') return `Checking the menu at ${at}`;
        if (at && a.state === 'toLine') return `Walking to the line at ${at}`;
        return (DiningEngine.STATE_LABEL[a.state] || 'Walking') + (at && ['inLine', 'serving', 'toCounter'].includes(a.state) ? ` at ${at}` : '');
    },

    // ---------- page layout ----------
    layoutPage() {
        const phone = isPhone(), cs = getComputedStyle(document.body), barH = parseFloat(getComputedStyle($('bar')).height) || 64; Render.resize();
        const pr = $('panel').getBoundingClientRect(), tr = $('transport').getBoundingClientRect(), panelW = phone ? 0 : parseFloat(cs.getPropertyValue('--panel')) || 384;
        Render.insets = phone ? { l: 6, r: 24, t: barH + 56, b: innerHeight - Math.min(document.body.dataset.sheet === 'high' ? innerHeight * 0.5 : pr.top, this.mode === 'run' && tr.height ? tr.top : pr.top) + 40 } : { l: 14, r: panelW + 14, t: barH + 64, b: 14 };
        const I = Render.insets; Render.area = phone ? { l: 6, r: 6, t: barH + 6, b: I.b - 34 } : { l: 8, r: panelW + 8, t: barH + 8, b: 8 };
        this.obstacles(true); if (this.autoFit) Render.fit(); Render.need = true; Timeline.draw();
    },
    obstacles(quiet) { // signs keep clear of the controls floating over the map
        const list = []; for (const e of [...$('left').children, $('legend'), $('zoom')]) { const r = e.getBoundingClientRect(); if (r.width) list.push({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }); }
        const k = JSON.stringify(list); if (k !== this._ok) { this._ok = k; Render.avoid = list; Render._signs = null; Render.need = true; if (!quiet && this.autoFit && this.mode === 'run') Render.fit(); }
    },
    hoverOn(k) { if ((k && k.id) !== (Render.hover && Render.hover.id)) { Render.hover = k; Render.need = true; } },
    canvasCursor(c) { if (Render.canvas.style.cursor !== c) Render.canvas.style.cursor = c; },
    toast(text, action) {
        const box = $('toasts'); box.replaceChildren();
        const t = h('div.toast', {}, h('span', {}, text), action && h('button', { onclick: () => { t.remove(); action.run(); } }, action.label), h('button.close', { 'aria-label': 'Dismiss', onclick: () => t.remove() }, icon('x'))); box.append(t); setTimeout(() => t.remove(), action ? 9000 : 5500);
    },
    undoToast(text) { this.toast(text, { label: 'Undo', run: () => Layout.undo() }); }
};
const isPhone = () => innerWidth <= 820;
// Walk-along counters: people serve themselves, so the number of servers means nothing there.
const walks = q => (q.src || q).style === 'walkalong';
const changed = q => (!walks(q) && q.spots.length !== q.src.servers) || q.open === !!q.src.closed;
const atCounter = q => walks(q) ? (q.walkers || []).length : q.spots.filter(p => p.who).length;

// =====================================================================
// Bar, floors, legend, menus on the map
// =====================================================================
const UI = {
    init() {
        const b = $('menuBtn'); b.append(icon('menu'), h('span.t', {}, 'File')); b.title = 'Save, open and sample layouts'; b.setAttribute('aria-label', 'File menu');
        $('undo').append(icon('undo')); $('redo').append(icon('redo')); $('undo').title = 'Undo (Ctrl+Z)'; $('redo').title = 'Redo (Ctrl+Shift+Z)'; $('restart').append(icon('restart'));
        $('zoomIn').append(icon('plus')); $('zoomOut').append(icon('minus')); $('zoomFit').append(icon('fit')); $('sheetGrip').append(icon('up'));
        $('viewBtn').append(icon('eye'), h('span.t', {}, 'View')); $('viewBtn').setAttribute('aria-label', 'View'); $('viewBtn').title = 'Colors, heat maps and what to show';
        for (const v of App.SPEEDS) $('speeds').append(h('button', { 'data-v': v, 'aria-pressed': 'false', 'aria-label': v === 1 ? 'Real time' : `${v} times real time`, onclick: () => App.setSpeed(v) }, v + 'x'));
        for (const q of $('modes').children) q.onclick = () => App.setMode(q.dataset.mode);
        $('play').onclick = () => App.toggle(); $('restart').onclick = () => { App.restart(App.playing); };
        $('undo').onclick = () => Layout.undo(); $('redo').onclick = () => Layout.redo(); $('rush').onclick = () => App.skipTo(App.rushTime()); $('skipStop').onclick = () => { App.ff = null; this.skip(); App.refresh(true); };
        const mid = k => { const m = Render.middle(); App.autoFit = false; Render.zoomAt(m.x, m.y, k); };
        $('zoomIn').onclick = () => mid(1.4); $('zoomOut').onclick = () => mid(1 / 1.4); $('zoomFit').onclick = () => { App.autoFit = true; App.follow = false; Render.fit(); };
        $('sheetGrip').onclick = () => this.sheet(document.body.dataset.sheet === 'low' ? 'mid' : document.body.dataset.sheet === 'mid' ? 'high' : 'low');
        const pop = (btn, el, fill) => { $(btn).onclick = () => { const open = $(el).hidden; this.closePops(); if (!open) return; fill($(el)); $(el).hidden = false; $(btn).setAttribute('aria-expanded', 'true'); const r = $(btn).getBoundingClientRect(), w = $(el).getBoundingClientRect(); $(el).style.left = clamp(r.left, 12, innerWidth - w.width - 12) + 'px'; $(el).style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - w.height - 12)) + 'px'; if (!isPhone() && r.bottom + 6 + w.height > innerHeight - 12) $(el).style.left = r.right + 8 + 'px'; const f = $(el).querySelector('button, input'); if (f) f.focus({ preventScroll: true }); }; };
        pop('menuBtn', 'menu', el => this.fileMenu(el)); pop('viewBtn', 'view', el => this.viewMenu(el)); pop('issuesBtn', 'issues', el => this.issueMenu(el));
        document.addEventListener('pointerdown', e => { if (!e.target.closest('.pop, #menuBtn, #viewBtn, #issuesBtn')) this.closePops(); }, true);
        document.addEventListener('click', e => { const q = e.detail && e.target.closest && e.target.closest('button'); if (q && !q.closest('.pop')) q.blur(); }); // so Space keeps meaning play
        this.legend();
    },
    closePops() { for (const [b, p] of [['menuBtn', 'menu'], ['viewBtn', 'view'], ['issuesBtn', 'issues']]) if (!$(p).hidden) { $(p).hidden = true; $(b).setAttribute('aria-expanded', 'false'); } },
    sheet(s) { if (document.body.dataset.sheet === s) return; document.body.dataset.sheet = s; App.layoutPage(); Panel.update(true); },
    bar() {
        const sim = App.sim, p = App.playing && !sim.done, k = sim.done ? 'restart' : p ? 'pause' : 'play';
        if (this._k !== k) { this._k = k; $('play').replaceChildren(icon(k)); $('play').setAttribute('aria-label', k === 'pause' ? 'Pause' : k === 'play' ? 'Play' : 'Start the day again'); $('play').title = k === 'pause' ? 'Pause (Space)' : k === 'play' ? 'Play (Space)' : 'Start the day again'; }
        setText($('clock'), timeText(Math.floor(openMin() + sim.time / 60 + 1e-6))); setText($('insideN'), String(sim.inside));
        for (const b of $('speeds').children) b.setAttribute('aria-pressed', String(+b.dataset.v === App.speed)); for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b.dataset.mode === App.mode));
        $('undo').disabled = !Layout.canUndo(); $('redo').disabled = !Layout.canRedo(); if (!p) this.speed(true);
    },
    speed(clear) { for (const b of $('speeds').children) { const slow = !clear && App.playing && +b.dataset.v === App.speed && App.real < App.speed * 0.85; b.classList.toggle('slow', slow); if (slow) { b.dataset.real = `(${App.real < 10 ? App.real.toFixed(1) : Math.round(App.real)}x)`; b.title = `This computer manages ${Math.round(App.real)}x right now`; } else b.removeAttribute('title'); } },
    skip() { const f = App.ff; $('skipping').hidden = !f; if (!f) return; setText($('skipText'), `Skipping ahead: ${timeText(openMin() + App.sim.time / 60)}`); $('skipBar').value = (App.sim.time - f.from) / Math.max(1, f.to - f.from); },
    floors() {
        const F = Layout.data.floors, box = $('floors'), edit = App.mode === 'edit', many = F.length > 1, all = Render.all(), key = F.map(f => f.id + f.name).join('|') + App.mode;
        if (this._fk !== key) {
            this._fk = key; const add = h('button.add', { title: 'Add floor', onclick: () => { App.setMode('edit'); if (Editor.addFloor) Editor.addFloor(); } }, icon('plus'), h('span.t', {}, 'Add floor'));
            box.replaceChildren(...(many && !edit ? [h('button', { 'data-i': 'all', title: 'Show every floor at once', onclick: () => App.showEverything() }, h('span', {}, 'All floors'), h('b'))] : []), ...F.map((f, i) => h('button', { 'data-i': i, title: many && !edit ? `Show only ${f.name}` : f.name, onclick: () => App.setFloor(i) }, h('span', {}, f.name), h('b'))).reverse(), add); // the top floor is on top
        }
        const n = F.map(() => 0); if (!edit) for (const a of App.sim.agents) n[a.floor]++;
        for (const b of box.children) if (b.dataset.i) { const w = b.dataset.i === 'all', i = +b.dataset.i, c = w ? App.sim.agents.length : n[i]; b.setAttribute('aria-pressed', String(w ? all : !all && i === Render.floor)); setText(b.lastChild, edit ? '' : String(c)); b.lastChild.title = edit ? '' : `${c} ${w ? 'in the building' : 'on this floor'}`; }
    },
    HEATS: { crowd: ['Where people wait', 'Total time people spent standing or walking in each spot since opening. Tables are left out.'], slow: ['Where people slow down', 'Spots where walkers were held up by others.'], traffic: ['Footpaths', 'The routes people walked most.'] },
    hallNote() { // someone who changed the old built-in hall is offered the new one, once
        const old = $('hallNote'); if (!Layout.newHallAvailable) { if (old) old.remove(); return; } if (old) return;
        document.body.append(h('section', { id: 'hallNote', 'aria-label': 'New layout available' }, h('b', {}, 'The full building is ready, with both floors'), h('p', {}, 'Loading it replaces the layout you have now. To keep a copy, choose File, then Save file first. You can also undo.'),
            h('div.row', {}, h('button.btn.small.primary', { onclick: () => { this.closePops(); Layout.loadPreset('commons'); Render.setFloor(0); App.showEverything(); App.undoToast('Loaded Malkin Sacks Commons.'); } }, 'Load it'), h('button.btn.small', { onclick: () => { Layout.dismissNewHall(); this.hallNote(); } }, 'Keep mine'))));
    },
    legend() {
        const el = $('legend'), by = Render.opts.colorBy, key = (c, t) => h('span.key', {}, h('span.dot', { style: `background:${c}` }), t), rows = [];
        if (Render.opts.people) rows.push(h('div.row', {}, ...(by === 'diet' ? DIETS().map(d => key(Render.DIET[d], DiningEngine.DIET_LABEL[d])) : by === 'doing' ? [key(Render.DOING.walking, 'Walking or at a counter'), key(Render.DOING.waiting, 'Waiting'), key(Render.DOING.eating, 'Eating')] : ['Happy', 'Fine', 'Restless', 'Annoyed', 'Fed up'].map((t, i) => key(Render.MOOD[i], t))), h('span.key', { title: 'They just gave up on a line, or have waited too long' }, h('span.bang', {}, '!'), 'Just had a complaint')));
        const k = Render.opts.heat; if (k) rows.push(h('div.row', {}, h('b', {}, this.HEATS[k][0]), h('span.key', {}, 'Less', h('span.ramp', { style: `background:linear-gradient(90deg,${Render.HEAT.map(c => `rgb(${c})`).join()})` }), 'More')));
        el.replaceChildren(...rows); el.hidden = !rows.length;
    },
    viewMenu(el) {
        const o = Render.opts, pic = Render.visible().some(i => Layout.data.floors[i].image.src), set = (k, v) => { o[k] = v; Render._heat = {}; Render.need = true; Render._signs = null; this.legend(); this.saveView(); };
        const group = (name, title, list, cur, key) => [h('h3', { id: 'v-' + name }, title), h('div.choices', { role: 'radiogroup', 'aria-labelledby': 'v-' + name }, list.map(([v, t]) => h('label', {}, h('input', { type: 'radio', name, checked: cur === v, onchange: () => set(key, v) }), t)))];
        const sw = (t, k, dis) => h('label.switch', {}, h('input', { type: 'checkbox', checked: o[k], disabled: dis, onchange: e => set(k, e.target.checked) }), t);
        el.replaceChildren(...group('by', 'Color students by', [['diet', 'Diet'], ['mood', 'Mood (waiting too long turns red)'], ['doing', 'What they are doing']], o.colorBy, 'colorBy'),
            ...group('heat', 'Heat map', [[null, 'Off'], ['crowd', 'Where people wait'], ['slow', 'Where people slow down'], ['traffic', 'Footpaths']], o.heat, 'heat'),
            h('h3', {}, 'Show'), sw(pic ? 'Plan image (off gives a clean map)' : 'Plan image (this floor has none)', 'image', !pic), sw('Station signs', 'signs'), sw('Students', 'people'));
    },
    saveView() { try { localStorage.setItem('diningSim.view', JSON.stringify(Render.opts)); } catch (e) { /* private window */ } },
    issues() {
        const L = App.issues.filter(i => i.level !== 'info'), b = $('issuesBtn'), err = L.some(i => i.level === 'error'); b.hidden = !App.issues.length; if (b.hidden) { this.closePops(); return; }
        b.className = 'chip ' + (err ? 'bad' : L.length ? 'warn' : ''); b.replaceChildren(icon(L.length ? 'warn' : 'info'), h('span', {}, String(L.length || App.issues.length)), h('span.t', {}, L.length === 1 ? 'problem' : L.length ? 'problems' : App.issues.length === 1 ? 'note' : 'notes')); b.setAttribute('aria-label', L.length ? plural(L.length, 'problem') : plural(App.issues.length, 'note')); if (!$('issues').hidden) this.issueMenu($('issues'));
    },
    issueMenu(el) {
        const order = { error: 0, warn: 1, info: 2 }; el.replaceChildren(h('h3', {}, 'About this layout'), ...App.issues.slice().sort((a, b) => order[a.level] - order[b.level]).map(i => h('button.item', { style: `color:${i.level === 'error' ? 'var(--bad)' : 'inherit'}`, onclick: () => { this.closePops(); if (i.x != null) App.goTo(i.floor, i.x, i.y); else if (i.floor != null && !Render.all()) App.setFloor(i.floor); } }, icon(i.level === 'info' ? 'info' : 'warn'), h('span', { style: 'font-weight:500;color:var(--ink)' }, i.msg, i.x != null && h('small', {}, 'Show me')))));
    },
    fileMenu(el) {
        const load = (n, t) => { this.closePops(); Layout.loadPreset(n); Render.setFloor(0); App.showEverything(); App.undoToast(t); };
        const item = (i, t, sub, run) => h('button.item', { onclick: run }, icon(i), h('span', {}, t, sub && h('small', {}, sub)));
        el.replaceChildren(h('h3', {}, 'This layout'), item('save', 'Save file', 'Keep a copy of the layout, menus and settings', () => { this.closePops(); download(`dining-hall-${stamp()}.json`, Layout.exportJSON(), 'application/json'); App.toast('Saved to your downloads folder.'); }),
            item('open', 'Open file', 'Load a copy you saved before', () => { this.closePops(); pickFile('.json,application/json', (text, name) => { try { Layout.importJSON(text); Render.setFloor(0); App.showEverything(); App.undoToast(`Opened ${name}.`); } catch (e) { App.toast(`Could not open ${name}. ${e.message}`); } }); }),
            h('h3', {}, 'Start from'), item('hall', 'Malkin Sacks Commons', 'Both floors. The first floor is partly an estimate.', () => load('commons', 'Loaded Malkin Sacks Commons.')), item('hall', 'Second floor only', 'Traced from your plan', () => load('secondFloor', 'Loaded the second floor.')),
            h('p', { style: 'padding:8px;font-size:12.5px;color:var(--ink2)' }, 'Your work is remembered in this browser. Keys: Space plays and pauses, Ctrl+Z undoes, + and - zoom, 0 fits everything on the screen.'));
    }
};
const stamp = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function download(name, text, type) { const u = URL.createObjectURL(new Blob([text], { type })), a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
function pickFile(accept, done) { const f = $('file'); f.accept = accept; f.value = ''; f.onchange = async () => { const q = f.files[0]; if (!q) return; if (q.size > 60e6) { App.toast('That file is too big.'); return; } let t; try { t = await q.text(); } catch (e) { App.toast('That file could not be read.'); return; } done(t, q.name); }; f.click(); }

// The day at a glance: arrivals behind, people inside in front. Click to jump.
const Timeline = {
    init() {
        const el = this.el = $('timeline'); this.c = el.querySelector('canvas'); const at = e => { const r = el.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * App.endTime(); };
        el.addEventListener('pointerdown', e => { if (e.button) return; el.setPointerCapture(e.pointerId); this.drag = at(e); this.tip(this.drag); this.draw(); });
        el.addEventListener('pointermove', e => { const t = at(e); if (this.drag != null) this.drag = t; this.hover = t; this.tip(t); this.draw(); });
        el.addEventListener('pointerup', () => { if (this.drag == null) return; const t = this.drag; this.drag = null; App.skipTo(t); });
        el.addEventListener('pointercancel', () => { this.drag = null; }); el.addEventListener('pointerleave', () => { if (this.drag == null) { this.hover = null; $('tlTip').hidden = true; this.draw(); } });
        el.addEventListener('keydown', e => { const k = { ArrowRight: 300, ArrowUp: 300, ArrowLeft: -300, ArrowDown: -300, PageUp: 1800, PageDown: -1800 }[e.key]; if (k || e.key === 'Home' || e.key === 'End') { e.preventDefault(); e.stopPropagation(); this.key = clamp(e.key === 'Home' ? 0 : e.key === 'End' ? App.endTime() : (this.key != null ? this.key : App.sim.time) + k, 0, App.endTime()); this.tip(this.key); this.draw(); clearTimeout(this.kt); this.kt = setTimeout(() => { const t = this.key; this.key = null; $('tlTip').hidden = true; App.skipTo(t); }, 700); } });
    },
    tip(t) { const q = $('tlTip'); q.hidden = false; setText(q, t < App.sim.time - 60 ? `Go back to ${timeText(openMin() + t / 60)}` : `Skip to ${timeText(openMin() + t / 60)}`); const w = this.el.clientWidth; q.style.left = clamp(t / App.endTime() * w, 60, Math.max(60, w - 60)) + 'px'; },
    draw() {
        if (!this.c || App.mode !== 'run') return; const W = this.el.clientWidth, H = this.el.clientHeight, D = window.devicePixelRatio || 1; if (!W) return;
        if (this.c.width !== Math.round(W * D) || this.c.height !== Math.round(H * D)) { this.c.width = Math.round(W * D); this.c.height = Math.round(H * D); }
        const x = this.c.getContext('2d'), S = Layout.settings, end = App.endTime(), X = t => t / end * W, B = H - 14, sim = App.sim; x.setTransform(D, 0, 0, D, 0, 0); x.clearRect(0, 0, W, H);
        const n = Math.ceil(S.durationMin / S.binMin), mx = Math.max(1, ...S.arrivalRates.slice(0, n));
        x.beginPath(); x.moveTo(0, B); for (let i = 0; i < n; i++) { const y = B - (S.arrivalRates[i] || 0) / mx * (B - 5); x.lineTo(X(i * S.binMin * 60), y); x.lineTo(X(Math.min(S.durationMin, (i + 1) * S.binMin) * 60), y); } x.lineTo(X(S.durationMin * 60), B); x.closePath();
        x.fillStyle = 'rgba(255,255,255,.17)'; x.fill(); x.save(); x.beginPath(); x.rect(0, 0, X(sim.time), H); x.clip(); x.beginPath();
        const P = sim.series, pk = Math.max(40, sim.stats.peakInside) * 1.05; if (P.length > 1) { const e = Math.max(1, Math.floor(P.length / 200)); x.moveTo(0, B); for (let i = 0; i < P.length; i += e) x.lineTo(X(P[i].t), B - P[i].inside / pk * (B - 3)); x.lineTo(X(P[P.length - 1].t), B); x.closePath(); x.fillStyle = 'rgba(245,184,46,.75)'; x.fill(); } x.restore();
        x.fillStyle = 'rgba(255,255,255,.35)'; x.fillRect(0, B, W, 1); x.fillStyle = '#cfe0d6'; x.font = `500 10.5px ${Render.FONT}`; x.textAlign = 'center'; const o = openMin(), gap = [30, 60, 120, 180, 240].find(g => W / (end / 60 / g) > 46) || 360; for (let m = Math.ceil(o / gap) * gap; (m - o) * 60 <= end; m += gap) { const q = X((m - o) * 60); if (q < 16 || q > W - 16) { if (q < 2) { x.textAlign = 'left'; x.fillText(timeText(m).replace(/ [AP]M/, ''), 0, H - 2); x.textAlign = 'center'; } continue; } x.fillText(timeText(m).replace(/ [AP]M/, ''), q, H - 2); }
        const mark = (t, c, w) => { x.fillStyle = c; x.fillRect(clamp(X(t) - w / 2, 0, W - w), 0, w, B + 1); }; const g = this.drag != null ? this.drag : this.key != null ? this.key : this.hover; if (g != null) mark(g, 'rgba(255,255,255,.7)', 2); mark(sim.time, '#fff', 3); x.beginPath(); x.arc(clamp(X(sim.time), 5, W - 5), 5, 5, 0, 7); x.fillStyle = '#fff'; x.fill();
        this.el.setAttribute('aria-valuenow', String(Math.round(sim.time / end * 100))); this.el.setAttribute('aria-valuetext', timeText(o + sim.time / 60));
    }
};

// =====================================================================
// Map input: App owns the pointers and hands them to the editor in edit mode
// =====================================================================
const Input = {
    pts: new Map(), pinch: null, one: null,
    init() {
        const c = Render.canvas, at = e => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }, edit = () => App.mode === 'edit';
        c.addEventListener('pointerdown', e => {
            if (document.activeElement && document.activeElement !== c && document.activeElement !== document.body) document.activeElement.blur(); c.focus({ preventScroll: true });
            const p = at(e); this.pts.set(e.pointerId, p); try { c.setPointerCapture(e.pointerId); } catch (x) { /* already gone */ }
            if (this.pts.size === 2) { if (this.one && this.one.editor && Editor.cancel) Editor.cancel(); this.one = null; this.pinch = this.span(); return; } if (this.pts.size > 2) return;
            const o = this.one = { id: e.pointerId, x: p.x, y: p.y, px: p.x, py: p.y, moved: false, touch: e.pointerType === 'touch', button: e.button, editor: false };
            if (edit() && e.button !== 1 && Editor.pointerDown) { o.sent = true; o.editor = !!Editor.pointerDown(Render.toWorld(p.x, p.y), e); App.requestDraw(); }
            if (e.button === 1) e.preventDefault();
        });
        c.addEventListener('pointermove', e => {
            const p = at(e); if (this.pts.has(e.pointerId)) this.pts.set(e.pointerId, p);
            if (this.pinch && this.pts.size >= 2) { const q = this.span(); App.autoFit = false; App.follow = false; Render.panBy(q.x - this.pinch.x, q.y - this.pinch.y); Render.zoomAt(q.x, q.y, q.d / Math.max(10, this.pinch.d)); this.pinch = q; return; }
            const o = this.one;
            if (o && o.id === e.pointerId) {
                if (o.editor) { Editor.pointerMove && Editor.pointerMove(Render.toWorld(p.x, p.y), e); App.requestDraw(); return; }
                if (!o.moved && Math.hypot(p.x - o.x, p.y - o.y) > (o.touch ? 9 : 4)) { o.moved = true; o.px = p.x; o.py = p.y; }
                if (o.moved) { Render.panBy(p.x - o.px, p.y - o.py); o.px = p.x; o.py = p.y; App.autoFit = false; App.follow = false; App.canvasCursor('grabbing'); } return;
            }
            if (e.pointerType === 'touch' || this.pts.size) return;
            if (edit()) { Editor.pointerMove && Editor.pointerMove(Render.toWorld(p.x, p.y), e); App.canvasCursor((Editor.cursor && Editor.cursor(Render.toWorld(p.x, p.y))) || 'grab'); App.requestDraw(); } else { const k = Render.pick(p.x, p.y, App.scene()); App.canvasCursor(k ? 'pointer' : ''); App.hoverOn(k && k.type === 'connector' ? k : null); }
        });
        c.addEventListener('pointerleave', () => App.hoverOn(null));
        const up = e => {
            const p = at(e), o = this.one; this.pts.delete(e.pointerId); if (this.pts.size < 2) this.pinch = null; if (!o || o.id !== e.pointerId) return; this.one = null;
            if (o.editor || (edit() && o.sent && !o.moved)) { if (e.type === 'pointercancel') Editor.cancel && Editor.cancel(); else Editor.pointerUp && Editor.pointerUp(Render.toWorld(p.x, p.y), e); App.requestDraw(); return; }
            App.canvasCursor(''); if (e.type === 'pointerup' && !o.moved && !o.button && !edit()) this.tap(p, o.touch);
        };
        c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('contextmenu', e => e.preventDefault());
        c.addEventListener('dblclick', e => { const p = at(e); if (edit()) { Editor.doubleClick && Editor.doubleClick(Render.toWorld(p.x, p.y), e); App.requestDraw(); } else if (!Render.pick(p.x, p.y, App.scene())) { App.autoFit = false; Render.zoomAt(p.x, p.y, 1.7); } });
        c.addEventListener('wheel', e => { e.preventDefault(); const p = at(e), d = e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 300 : 1); App.autoFit = false; if (App.follow) { const m = Render.middle(); p.x = m.x; p.y = m.y; } Render.zoomAt(p.x, p.y, Math.exp(-clamp(d, -240, 240) * (e.ctrlKey ? 0.01 : 0.0018))); }, { passive: false });
        document.addEventListener('keydown', e => this.key(e));
        // controls inside the editor's panel change the drawing too
        for (const t of ['input', 'change', 'click']) $('editor').addEventListener(t, () => App.requestDraw());
    },
    span() { const [a, b] = [...this.pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; },
    tap(p, touch) {
        const e = Render.pick(p.x, p.y, { ...App.scene(), touch }); if (!e) { if (isPhone()) for (const w of Object.keys(Windows.open)) Windows.close(w); return; }
        const at = e.type === 'student' ? { i: e.agent.floor } : e.type === 'connector' ? null : App.findPlace(e.id); if (at && Render.all()) Render.floor = at.i; Windows.show(e);
    },
    key(e) {
        const t = e.target, typing = t.matches && t.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable]'), mod = e.ctrlKey || e.metaKey;
        if ($('dialog').open) return;
        if (e.key === 'Escape' && !typing && !$('menu').hidden + !$('view').hidden + !$('issues').hidden) { const b = document.querySelector('.barbtn[aria-expanded=true], .chip[aria-expanded=true]'); UI.closePops(); if (b) b.focus(); return; }
        if (typing) return;
        if (mod && /^[zy]$/i.test(e.key)) { e.preventDefault(); (e.key.toLowerCase() === 'y' || e.shiftKey) ? Layout.redo() : Layout.undo(); return; }
        if (App.mode === 'edit') { if (Editor.key && Editor.key(e)) { e.preventDefault(); } App.requestDraw(); if (e.defaultPrevented) return; }
        if (mod || e.altKey) return; const onCtl = t.closest && t.closest('button, a, summary, [role=slider], input, dialog');
        if (e.key === ' ' && !onCtl) { e.preventDefault(); if (!e.repeat) App.toggle(); return; }
        const m = Render.middle();
        if (e.key === '+' || e.key === '=') { App.autoFit = false; Render.zoomAt(m.x, m.y, 1.3); } else if (e.key === '-') { App.autoFit = false; Render.zoomAt(m.x, m.y, 1 / 1.3); } else if (e.key === '0') $('zoomFit').click();
        else if (t === Render.canvas && App.mode === 'run' && /^Arrow/.test(e.key)) { e.preventDefault(); App.autoFit = App.follow = false; Render.panBy(e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0, e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0); }
        else if (e.key === 'Escape') { const k = Object.keys(Windows.open).pop(); if (k) Windows.close(k); }
    }
};

// =====================================================================
// Windows: one for a student, one for a station or a set of stairs
// =====================================================================
const Windows = {
    open: {},
    show(e) {
        const slot = e.type === 'student' ? 'student' : 'place'; if (isPhone()) for (const k of Object.keys(this.open)) this.close(k); else for (const k of Object.keys(this.open)) if ((this.open[k].type === 'student') === (slot === 'student')) { this.at = this.at || {}; this.close(k); }
        const w = this.open[e.type] = { ...e, floor: e.agent ? e.agent.floor : null }; w.title = h('h2'); w.dot = h('span.dot'); w.body = h('div.body');
        w.el = h('section.win', { role: 'dialog', 'aria-label': 'Details' }, h('header', {}, w.dot, w.title, h('button', { 'aria-label': 'Close', onclick: () => this.close(e.type) }, icon('x'))), w.body); $('windows').append(w.el);
        this[e.type](w); this.place(w, slot); this.drag(w, slot); this.sync(); this.update();
    },
    place(w, slot) {
        const pos = this.at && this.at[slot], r = w.el.getBoundingClientRect(), pw = parseFloat(getComputedStyle(document.body).getPropertyValue('--panel')) || 0, bar = $('bar').offsetHeight;
        let x = pos ? pos.x : slot === 'student' ? 12 : innerWidth - pw - r.width - 12, y = pos ? pos.y : slot === 'student' ? Math.max(bar + 170, Math.min($('left').getBoundingClientRect().bottom + 10, innerHeight - r.height - 60)) : bar + 12;
        if (!pos && !isPhone()) { // the usual corner, unless that hides what was clicked
            const see = this.focus(w), others = Object.values(this.open).filter(o => o !== w).map(o => o.el.getBoundingClientRect()), hide = (a, b, q) => see.reduce((n, f) => n + (a < f.x + 14 && a + r.width > f.x - 14 && b < f.y + 14 && b + r.height > f.y - 14 ? q : 0), 0), cost = (a, b) => hide(a, b, 10) + others.reduce((n, o) => n + (a < o.right && a + r.width > o.left && b < o.bottom && b + r.height > o.top ? 6 : 0), 0);
            if (hide(x, y, 1)) { let best = cost(x, y); const X = innerWidth - pw - r.width - 12, Y = Math.max(bar + 64, innerHeight - r.height - 60); for (const a of [X, 12, X / 2, X - 60]) for (const b of [bar + 12, bar + 64, (bar + 64 + Y) / 2, Y]) { const c = cost(a, b) + (b < bar + 60 && a < X - 1 ? 1 : 0); if (c < best) { best = c; x = a; y = b; } } }
        }
        w.el.style.left = clamp(x, 4, Math.max(4, innerWidth - r.width - 4)) + 'px'; w.el.style.top = clamp(y, bar + 4, Math.max(bar + 4, innerHeight - 60)) + 'px'; w.el.style.maxHeight = isPhone() ? '' : `calc(100vh - ${Math.round(parseFloat(w.el.style.top)) + 12}px)`;
    },
    focus(w) { // page positions of the things this window is about
        const at = (x, y, i) => { if (!Render.shows(i)) return []; const p = Render.toScreen(x, y, i), c = Render.canvas.getBoundingClientRect(); return [{ x: p.x + c.left, y: p.y + c.top }]; };
        if (w.type === 'student') return at(w.agent.x, w.agent.y, w.agent.floor);
        if (w.type === 'connector') { const c = Layout.data.connectors.find(q => q.id === w.id); return c ? c.ends.flatMap(e => at(e.x + e.w / 2, e.y + e.h / 2, Layout.data.floors.findIndex(f => f.id === e.floor))) : []; }
        const o = App.findPlace(w.id); return o ? at(o.q.x + o.q.w / 2, o.q.y + o.q.h / 2, o.i) : [];
    },
    drag(w, slot) {
        const hd = w.el.firstChild; let d = null; hd.addEventListener('pointerdown', e => { if (e.target.closest('button') || isPhone()) return; const r = w.el.getBoundingClientRect(); d = { x: e.clientX - r.left, y: e.clientY - r.top }; hd.setPointerCapture(e.pointerId); });
        hd.addEventListener('pointermove', e => { if (!d) return; (this.at || (this.at = {}))[slot] = { x: e.clientX - d.x, y: e.clientY - d.y }; this.place(w, slot); }); hd.addEventListener('pointerup', () => { d = null; }); hd.addEventListener('pointercancel', () => { d = null; });
    },
    close(k) { const w = this.open[k]; if (!w) return; w.el.remove(); delete this.open[k]; if (k === 'student') App.follow = false; this.sync(); },
    rebuild(w) { w.body.replaceChildren(); this[w.type](w); this.update(); },
    sync() { App.sel = Object.values(this.open); Render.need = true; },
    update() { for (const w of Object.values(this.open)) if (w.tick) w.tick(); },
    changedLive() { App.readLines(); this.update(); Panel.update(true); },

    student(w) {
        const a = w.agent, sim = App.sim; w.title.textContent = `Student ${a.id}`; const ref = {}; const f = (k, l) => h('div', {}, ref[k] = h('b', {}, ''), l);
        const others = a.party.members.filter(m => m !== a);
        w.body.append(h('div', {}, ref.doing = h('div.doing'), h('div', { style: 'color:var(--ink2);font-size:13px' }, DiningEngine.DIET_LABEL[a.diet] + (a.stepFree ? ', uses the elevator' : ''), others.length ? ', here with ' : ', here alone', others.length ? plural(others.length, 'friend') : '')),
            h('div.facts', {}, f('line', 'in this line'), f('wait', 'waiting in all'), f('time', 'inside')),
            h('div.row', {}, ref.follow = h('button.btn.small', { onclick: () => { App.follow = !App.follow; App.autoFit = false; if (App.follow && Render.cam.s < 24) { const p = Render.agentScreen(a, App.scene()); Render.zoomAt(p.x, p.y, 30 / Render.cam.s); } this.update(); } }, 'Follow'), others.length ? h('button.btn.small', { onclick: () => { const m = a.party.members.filter(q => q.state !== 'gone'), n = m[(m.indexOf(a) + 1) % m.length]; if (n && n !== a) this.show({ type: 'student', id: n.id, agent: n }); else App.toast('The friends have already left.'); } }, 'Next friend') : null),
            h('div', {}, h('h3', {}, 'Thoughts'), ref.th = h('ul.quotes')), h('div', {}, h('h3', {}, 'So far'), ref.log = h('ul.log', { tabindex: '0', 'aria-label': 'What this student has done' })));
        w.tick = () => {
            const gone = a.state === 'gone', T = gone ? (w.end || (w.end = sim.time)) : sim.time, inLine = a.mode === 'line' ? T - a.joinT : a.mode === 'lift' && a.ride ? T - a.ride.t0 : 0; w.dot.style.background = Render.colorOf(a, sim);
            setText(ref.doing, gone ? (a.ate ? 'Finished and left' : 'Left without eating') : App.stateOf(a)); const mm = q => q < 1 ? '0:00' : `${Math.floor(q / 60)}:${String(Math.floor(q % 60)).padStart(2, '0')}`; setText(ref.line, inLine ? mm(inLine) : '-'); setText(ref.wait, mm(a.waitT + inLine + a.seatWaitT)); setText(ref.time, mm(T - a.inT));
            ref.follow.setAttribute('aria-pressed', String(App.follow)); ref.follow.disabled = gone; setText(ref.follow, App.follow ? 'Following' : 'Follow');
            const tk = a.thoughts.length + '/' + (a.thoughts.length ? a.thoughts[a.thoughts.length - 1].t : 0); if (w.tk !== tk) { w.tk = tk; ref.th.replaceChildren(...(a.thoughts.length ? a.thoughts.slice(-3).reverse().map(q => h('li' + (q.tone === 'bad' ? '.bad' : ''), {}, q.text)) : [h('li', {}, 'Nothing to complain about')])); }
            const lk = a.log.length + '/' + (a.log.length ? a.log[a.log.length - 1].t : 0); if (w.lk !== lk) { w.lk = lk; ref.log.replaceChildren(...a.log.map(q => h('li', {}, h('time', {}, timeText(Math.floor(openMin() + q.t / 60)).replace(/ [AP]M/, '')), h('span', {}, q.text)))); ref.log.scrollTop = 1e6; }
        };
    },
    station(w) {
        const find = () => App.sim.stations.find(q => q.id === w.id), st0 = find(); if (!st0) return; const ref = {}, f = (k, l) => h('div', {}, ref[k] = h('b', {}, ''), l), isFood = st0.kind !== 'dish';
        const ch = new Chart({ height: 104, label: 'People in line over time', series: [{ key: 'n', label: 'in line', color: '#e8841a' }], min: 4 });
        const set = d => { const q = find(); if (!q) return; const was = q.spots.length; App.tried.add(q.id); App.sim.setServers(q.id, was + d); if (q.spots.length === was && d > 0) App.toast(`Only ${was} fit along this counter.`); this.changedLive(); };
        const say = w.say || ''; w.say = '';
        w.body.append(ref.warn = h('div.note.gold', { hidden: true }, 'Students cannot reach this station. Check the layout.'), h('div.facts', {}, f('line', 'in line'), f('wait', 'expected wait'), f('served', 'served')), h('div.facts.two', {}, f('busy', 'of the counter busy now'), f('avg', 'average wait so far')),
            h('div', {}, h('h3', {}, 'Line since opening'), ch.el),
            h('div.row.between', {}, walks(st0) ? h('div', { style: 'flex:1 1 100%' }, h('h3', {}, 'Self-service'), ref.room = h('p', { style: 'font-size:13px' })) : h('div', {}, h('h3', {}, 'Served at once'), h('div.stepper', {}, ref.minus = h('button', { 'aria-label': 'One fewer', onclick: () => set(-1) }, icon('minus')), ref.n = h('output', { 'aria-live': 'polite' }), ref.plus = h('button', { 'aria-label': 'One more', onclick: () => set(1) }, icon('plus')))), h('div', {}, h('h3', {}, 'Station'), ref.open = h('div.seg.light', { role: 'group', 'aria-label': 'Open or closed' }, ...[['Open', true], ['Closed', false]].map(([t, v]) => h('button', { onclick: () => { const q = find(); if (q.open !== v) { App.tried.add(q.id); App.sim.setOpen(q.id, v); } this.changedLive(); } }, t))))),
            ref.keep = h('div.note.gold', { hidden: true }, h('p', {}, 'This change only lasts until the day restarts. Full-day results leave it out until you keep it.'), h('div.row', { style: 'margin-top:6px' }, h('button.btn.small.primary', { onclick: () => { const q = find(); App.keepLive(q); Layout.changed('layout'); App.undoToast(`Kept. ${q.name} now ${!q.open ? 'stays closed' : walks(q) ? 'is open' : 'serves ' + q.spots.length + ' at once'} every day.`); } }, 'Keep this change'), h('button.btn.small.link', { onclick: () => { const q = find(); if (!walks(q)) App.sim.setServers(q.id, q.src.servers); App.sim.setOpen(q.id, !q.src.closed); this.changedLive(); } }, 'Put it back'))),
            isFood && h('div', {}, h('h3', {}, 'Menu'), ref.menu = h('ul.plain', { style: 'font-size:13px' }), h('button.btn.link', { onclick: () => { Panel.show('menus'); const q = document.getElementById('menu-' + w.id); if (q) q.scrollIntoView({ block: 'start' }); } }, 'Edit menu')));
        w.tick = () => {
            const q = find(); if (!q) return; setText(w.title, q.name); w.dot.style.background = q.color; const { n, wait } = App.lineOf(q), on = atCounter(q), mw = q.waits.length ? q.waits.reduce((a, b) => a + b, 0) / q.waits.length : 0;
            ref.warn.hidden = q.reachable; setText(ref.line, String(n)); setText(ref.wait, q.open ? Render.waitText(wait) : 'Closed'); setText(ref.served, String(q.served)); setText(ref.busy, `${on} of ${q.spots.length}`); setText(ref.avg, q.waits.length ? fmtDur(mw) : '-'); if (ref.room) setText(ref.room, `People serve themselves along the counter: room for ${q.spots.length}.`); else { setText(ref.n, String(q.spots.length)); ref.minus.disabled = !q.reachable || q.spots.length < 2; ref.plus.disabled = !q.reachable || q.spots.length >= 20; }
            ref.busy.nextSibling.textContent = `${ref.room ? 'at the counter now' : 'serving now'}, ${q.openT ? Math.round(q.busyT / q.openT * 100) : 0}% busy today`; [...ref.open.children].forEach((b, i) => { b.disabled = !q.reachable; b.setAttribute('aria-pressed', String(q.open === !i)); });
            ref.keep.hidden = !q.reachable || !changed(q) || (q.spots.length < q.src.servers && w.cap === q.spots.length && q.open === !q.src.closed); if (w.cap == null) w.cap = q.spots.length;
            ch.update(App.sim.series.map(p => ({ t: p.t, n: p.lines[q.id] || 0 })), Math.max(App.sim.time, 1800));
            if (ref.menu) { const mk = JSON.stringify(q.menu); if (w.mk !== mk) { w.mk = mk; ref.menu.replaceChildren(...(q.menu.length ? q.menu.map(m => h('li', { style: 'padding:2px 0' }, m.name, h('span', { style: 'color:var(--ink2)' }, ' ' + [m.veg === 'meat' ? 'meat' : m.veg, m.gf && 'gluten-free', m.halal && 'halal'].filter(Boolean).join(', ')))) : [h('li', {}, 'Nothing on the menu, so nobody will come.')])); } }
        };
    },
    restroom(w) {
        const find = () => (App.sim.restrooms || []).find(q => q.id === w.id), r0 = find(); if (!r0) return; const ref = {}, f = (k, l) => h('div', {}, ref[k] = h('b', {}, ''), l); w.dot.style.background = Render.C.sign;
        w.body.append(ref.warn = h('div.note.gold', { hidden: r0.ok }, 'Students cannot get to this door. Check the layout.'), h('div.facts.two', {}, f('n', 'inside now'), f('q', 'waiting'), f('used', 'used so far'), f('avg', 'average wait')), h('p', { style: 'font-size:13px;color:var(--ink2)' }, `${{ men: 'Men\u2019s restroom', women: 'Women\u2019s restroom' }[r0.kind] || 'For everyone'}. Room for ${r0.stalls}. A visit takes about ${fmtDur(r0.mean).replace(' 00 sec', '')}.`),
            h('div.row', {}, h('button.btn.link', { onclick: () => { Panel.show('setup'); const i = $('sWc'); if (i) { i.scrollIntoView({ block: 'center' }); i.focus({ preventScroll: true }); } } }, 'Change how many students go')));
        w.tick = () => { const r = find(); if (!r) return; setText(w.title, r.name); setText(ref.n, `${r.inside.length} of ${r.stalls}`); setText(ref.q, String(r.line.members.length)); setText(ref.used, String(r.used)); setText(ref.avg, r.waits.length ? fmtDur(r.waits.reduce((a, b) => a + b, 0) / r.waits.length) : '-'); };
    },
    connector(w) {
        const find = () => App.sim.connectors.find(q => q.id === w.id), c0 = find(); if (!c0) return; const lift = c0.kind === 'elevator', ref = {}, f = (k, l) => h('div', {}, ref[k] = h('b', {}, ''), l); w.dot.style.background = Render.letter(w.id).color;
        w.body.append(h('div.facts', {}, f('up', 'went up'), f('down', 'went down'), f('on', lift ? 'riding now' : 'on it now')), h('div.facts', {}, f('q', 'waiting now'), f('avg', 'average wait'), f('max', 'longest wait')), h('p', { style: 'font-size:13px;color:var(--ink2)' }, lift ? `Holds ${c0.capacity} people. One trip takes about ${Math.round(c0.travel)} seconds.` : `Room for ${plural(c0.lanes, 'person')} side by side. Takes about ${Math.round(c0.travel)} seconds.`.replace('persons', 'people'), c0.dir === 'both' ? '' : ` One way, ${c0.dir} only.`),
            h('div.row', {}, ...c0.ends.map(e => h('button.btn.small', { onclick: () => { const L = Layout.data.connectors.find(q => q.id === w.id).ends.find(q => Layout.floorIndex(q.floor) === e.floor); App.goTo(e.floor, L.x + L.w / 2, L.y + L.h / 2); } }, `See ${Layout.data.floors[e.floor].name}`))));
        w.tick = () => { const c = find(); if (!c) return; setText(w.title, Layout.data.floors.length > 1 ? `${c.name} (${Render.letter(w.id).text})` : c.name); const mean = c.waits.length ? c.waits.reduce((a, b) => a + b, 0) / c.waits.length : 0; setText(ref.up, String(c.up)); setText(ref.down, String(c.down)); setText(ref.on, String(lift ? c.car.riders.length : c.laneQ.reduce((a, q) => a + q.length, 0))); setText(ref.q, String(lift ? c.lines.reduce((a, l) => a + l.members.length, 0) : App.sim.agents.filter(a => a.via && a.via.conn === c && a.boardT).length)); setText(ref.avg, fmtDur(mean)); setText(ref.max, fmtDur(c.waits.reduce((a, b) => Math.max(a, b), 0))); };
    }
};

// =====================================================================
// Side panel
// =====================================================================
const Panel = {
    init() {
        const tabs = [...$('tabs').children]; for (const b of tabs) b.onclick = () => { if (isPhone() && App.tab === b.dataset.tab && document.body.dataset.sheet !== 'low') UI.sheet('low'); else this.show(b.dataset.tab); };
        $('tabs').addEventListener('keydown', e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); const n = tabs[(tabs.findIndex(b => b.dataset.tab === App.tab) + d + tabs.length) % tabs.length]; this.show(n.dataset.tab); n.focus(); });
        Now.init($('pane-now')); Find.init($('pane-find')); Setup.init($('pane-setup')); Menus.init($('pane-menus')); this.show('now', true);
    },
    show(t, quiet) {
        App.tab = t; document.body.dataset.tab = t; for (const b of $('tabs').children) { const on = b.dataset.tab === t; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; $('pane-' + b.dataset.tab).hidden = !on; } $('panes').scrollTop = 0; App.layoutPage();
        if (App.mode === 'edit') App.setMode('run'); if (!quiet && isPhone() && document.body.dataset.sheet === 'low') UI.sheet('mid'); this.update(true);
    },
    update(full) { if (App.mode !== 'run' || (isPhone() && document.body.dataset.sheet === 'low')) return; if (App.tab === 'now') Now.update(); if (full && App.tab === 'find') Find.update(); if (full && App.tab === 'setup') Setup.sync(); },
    layoutChanged() { Now.key = null; Find.stale(); Setup.sync(); Menus.sync(); }
};
const head = (t, p) => h('div', {}, h('h2', {}, t), p && h('p', {}, p));

const Now = {
    init(el) {
        const r = this.r = {}, big = (k, l) => h('div', {}, r[k] = h('b', {}, '0'), r[k + 'L'] = h('span', {}, l)), D = Render.DOING;
        this.chart = new Chart({ height: 168, stacked: true, min: 20, label: 'People inside over time, by what they are doing', series: [{ key: 'eating', label: 'eating', color: D.eating }, { key: 'waiting', label: 'waiting', color: D.waiting }, { key: 'walking', label: 'walking or at a counter', color: D.walking }] });
        el.append(r.start = h('div.note.gold', {}, h('p', {}, h('b', {}, 'Press play to open the doors.'), ' Or jump to the busiest part of the day.'), h('button.btn.small', { style: 'margin-top:8px', onclick: () => App.skipTo(App.rushTime()) }, 'Skip to rush')),
            h('div.big', {}, big('wait', 'waiting right now'), big('food', 'average wait for food'), big('fed', 'got food so far'), big('hungry', 'left without eating')),
            h('div.block', {}, head('Who is inside'), h('div.legendrow.tight', {}, ...[['walking', 'Walking or at a counter'], ['waiting', 'Waiting'], ['eating', 'Eating']].map(([k, t]) => h('span.key', {}, h('span.sw', { style: `background:${D[k]}` }), t, ' ', r['k_' + k] = h('b')))), this.chart.el),
            h('div.block', {}, head('Lines', 'How long someone joining now would wait.'), r.lines = h('div.lines'), r.also = h('p', { style: 'color:var(--ink2);font-size:13px', hidden: true })), h('div.block', {}, head('What students are thinking'), r.th = h('div')));
    },
    update() {
        const sim = App.sim, st = sim.stats, r = this.r, n = { walking: 0, waiting: 0, eating: 0 }; for (const a of sim.agents) n[Render.doing(a)]++;
        const food = sim.stations.filter(q => q.kind === 'food'), W = food.reduce((a, q) => a + q.waits.reduce((x, y) => x + y, 0), 0), C = food.reduce((a, q) => a + q.waits.length, 0);
        r.start.hidden = sim.time > 0 || App.playing || !!App.ff; setText(r.wait, String(n.waiting)); r.food.replaceChildren(C ? fmtMin(W / C) : '-', C ? h('small', {}, ' min') : ''); setText(r.fed, String(st.fed)); setText(r.hungry, String(st.hungry)); for (const k in n) setText(r['k_' + k], String(n[k]));
        this.chart.update(sim.series.map(p => ({ t: p.t, eating: p.seated, waiting: p.waiting, walking: p.walking + p.riding + (p.restroom || 0) })), Math.max(sim.time, Math.min(App.endTime(), 3600)));
        const key = sim.stations.map(q => q.id + q.name + q.color).join(); if (this.key !== key) {
            this.key = key; const order = { food: 0, drinks: 1, dessert: 2, dish: 3 }, many = Layout.data.floors.length > 1; this.rows = sim.stations.slice().sort((a, b) => order[a.kind] - order[b.kind]).map(q => { const o = { id: q.id, q: h('span.q'), p: h('span.pill') }; o.el = h('button', { title: many ? Layout.data.floors[q.floor].name : null, onclick: () => { App.goPlace(q.id); Windows.show({ type: 'station', id: q.id }); } }, h('span.nm', {}, h('span.dot', { style: `background:${q.color}` }), h('span', {}, q.name)), o.q, o.p); return o; });
            r.lines.replaceChildren(...(this.rows.length ? this.rows.map(o => o.el) : [h('p', {}, 'This layout has no stations yet.')]));
        }
        const by = new Map(sim.stations.map(q => [q.id, q])); for (const o of this.rows) { const q = by.get(o.id); if (!q) continue; const { wait: w, n: m } = App.lineOf(q), k = Render.status(w, q.open); setText(o.q, m ? m + ' in line' : 'No line'); setText(o.p, q.open ? Render.waitText(w) : 'Closed'); if (o.k !== k) { o.k = k; o.p.className = 'pill ' + k; } }
        let lift = 0, seat = 0; for (const a of sim.agents) if (a.mode === 'lift') lift++; else if (a.state === 'waitSeat') seat++;
        r.also.hidden = !(lift || seat); setText(r.also, 'Also waiting: ' + [lift && `${lift} for the elevator`, seat && `${seat} for a seat`].filter(Boolean).join(', ') + '.');
        const T = [...sim.thoughts.values()].sort((a, b) => b.n - a.n).slice(0, 6), tk = T.map(t => t.key + t.n).join() + (sim.time > 0); if (this.tk !== tk || !r.th.firstChild) { this.tk = tk; r.th.replaceChildren(...(T.length ? T.map(t => { const id = t.key.slice(t.key.indexOf(':') + 1), go = by.has(id) || !!App.findPlace(id); return h((go ? 'button' : 'div') + '.thought' + (t.tone === 'bad' ? '.bad' : ''), go ? { onclick: () => App.goPlace(id) } : {}, h('b', {}, String(t.n)), h('span', {}, t.text)); }) : [h('p', { style: 'color:var(--ink2)' }, sim.time ? 'No complaints so far.' : 'Nobody is here yet.')])); }
    }
};

// ---------- findings ----------
const Find = {
    result: null, key: null, settings: null, fixes: null, fixKey: null, busy: null, snaps: [], cmp: null,
    init(el) { this.el = el; try { const q = JSON.parse(localStorage.getItem('diningSim.snaps') || '[]'); if (Array.isArray(q)) this.snaps = q.filter(x => x && x.name && x.r && Array.isArray(x.r.stations) && Array.isArray(x.r.diets)).slice(0, 6); } catch (e) { /* none saved */ } this.cmp = this.snaps.length ? 0 : null; this.render(); },
    saveSnaps() { try { localStorage.setItem('diningSim.snaps', JSON.stringify(this.snaps)); } catch (e) { /* kept for this visit only */ } },
    stale() { this.now = App.fullKey(); $('tab-find').querySelector('.flag')?.remove(); if (this.result && this.now !== this.key) $('tab-find').append(h('span.flag', { title: 'Out of date' })); if (App.tab === 'find') this.render(); },
    update() { if (this.now == null) this.stale(); else if (App.tab === 'find' && this.live !== this.liveKey()) this.render(); },
    liveKey() { return App.sim ? App.liveChanges().map(q => [q.id, q.spots.length, q.open]).join() : ''; },
    liveNote() { // a change tried on the map is not in the saved layout, so a full day would silently ignore it
        const L = App.sim ? App.liveChanges() : []; if (!L.length) return null; const what = q => !q.open && !q.src.closed ? `${q.name} is closed` : q.open && q.src.closed ? `${q.name} is open` : walks(q) ? `${q.name} is open` : `${q.name} serves ${q.spots.length} at once`;
        return h('div.note.gold', {}, h('p', {}, `${L.map(what).join(', ')} in today's run only. Full days do not include that yet.`), h('div.row', { style: 'margin-top:6px' }, h('button.btn.small', { onclick: () => { for (const q of L) App.keepLive(q); Layout.changed('layout'); App.undoToast(L.length === 1 ? 'Kept. Full days will include it.' : 'Kept. Full days will include them.'); } }, L.length === 1 ? 'Keep this change' : 'Keep these changes')));
    },
    async work(label, fn) {
        if (this.busy) return; const b = this.busy = { label, done: 0, total: 0 }; this.render();
        try { await fn((d, t) => { b.done = d; b.total = t; if (this.bar) { this.bar.value = d / t; setText(this.barText, `${d} of ${t} days`); } }); } catch (e) { if (e.message !== 'cancelled') { console.warn(e); App.toast('That did not work. ' + e.message); } } finally { this.busy = null; this.stale(); this.render(); }
    },
    snapshotLayout() { return clone({ l: { ...Layout.data, floors: Layout.data.floors.map(f => ({ ...f, image: { src: '' } })) }, s: Layout.settings }); },
    runDay() { const q = this.snapshotLayout(), key = App.fullKey(); return this.work('Running 3 full days', async p => { const r = await Lab.day(q.l, q.s, 3, p); this.result = r; this.key = key; this.settings = q.s; }); },
    runFixes() { const q = this.snapshotLayout(), key = App.fullKey(); return this.work('Trying changes', async p => { const r = await Lab.findFixes(q.l, q.s, p); this.result = r.base; this.key = key; this.settings = q.s; this.fixes = r.fixes; this.fixKey = key; this.fixBase = q.l; }); },
    apply(fix) {
        const fresh = App.fullKey() === this.fixKey; if (this.result && !this.snaps.length) this.keep('Before');
        if (fix.layout) { // copy over only what the idea changed, so later edits survive
            const F = Layout.data; for (const nf of fix.layout.floors) { const of = this.fixBase.floors.find(f => f.id === nf.id), cf = F.floors.find(f => f.id === nf.id); if (!cf || !of) continue; for (const kind of ['stations', 'tables', 'walls', 'entrances', 'exits']) for (const n of nf[kind]) { const o = of[kind].find(q => q.id === n.id), c = cf[kind].find(q => q.id === n.id); if (!o) { if (!c) cf[kind].push(clone(n)); continue; } if (c) for (const k in n) if (JSON.stringify(n[k]) !== JSON.stringify(o[k])) c[k] = clone(n[k]); } }
        }
        if (fix.settings) Layout.settings = Layout.cleanSettings(fix.settings(clone(Layout.settings)));
        if (fresh) { this.result = fix.result; this.settings = clone(Layout.settings); this.key = App.fullKey(); }
        Layout.changed(fix.layout ? 'layout' : 'settings'); $('panes').scrollTop = 0; App.undoToast(`Applied: ${fix.title}.`);
    },
    keep(name) { this.snaps.unshift({ name: String(name || 'Before').slice(0, 40), r: clone(this.result) }); this.snaps.length = Math.min(6, this.snaps.length); this.cmp = 0; this.saveSnaps(); },
    render() {
        const el = this.el, R = this.result, old = R && this.key !== this.now, B = this.busy, kids = []; if (this.now == null) this.now = App.sim ? App.fullKey() : null; this.live = this.liveKey();
        const hd = h('div.block', {}, head(R ? 'What happens on a full day' : 'Find the bottlenecks', 'Runs the whole day three times in the background with your current layout and settings.'));
        if (B) { hd.append(h('div.note', {}, h('div', { style: 'font-weight:600;margin-bottom:4px' }, B.label), h('div.working', {}, this.bar = h('progress', { max: 1, 'aria-label': B.label }), this.barText = h('span', {}, B.total ? `${B.done} of ${B.total} days` : 'Starting'), h('button.btn.small', { onclick: () => Lab.cancel() }, 'Cancel')))); this.bar.value = B.total ? B.done / B.total : 0; }
        else { this.bar = null; const ln = this.liveNote(); if (ln) hd.append(ln); if (old) hd.append(h('div.note.gold', {}, 'You changed something since these results. Run it again to see the effect.')); hd.append(h('div.row', {}, h('button.btn' + (!R || old ? '.primary' : ''), { onclick: () => this.runDay() }, R ? 'Run the day again' : 'Run a full day'), h('button.btn' + (R && !old ? '.primary' : ''), { onclick: () => this.runFixes() }, 'Find the best fix'))); }
        kids.push(hd);
        if (R) {
            const go = id => id && stationsOf().some(q => q.id === id);
            const cmp = this.compare(old), first = this.different(); if (first) kids.push(cmp); if (this.fixes) kids.push(this.fixList());
            const F = Lab.findings(R, this.settings), show = this.all ? F : F.slice(0, 5);
            kids.push(h('div.block', { style: old ? 'opacity:.6' : '' }, head('What we noticed', 'The most serious come first, in red. Pick one to see it on the map.'), ...show.map(f => h((go(f.stationId) ? 'button' : 'div') + '.card.' + f.tone, go(f.stationId) ? { onclick: () => App.goPlace(f.stationId) } : {}, icon(f.tone), h('b', {}, f.title), h('p', {}, f.detail))), F.length > 5 && h('div', {}, h('button.btn.small', { onclick: () => { this.all = !this.all; this.render(); } }, this.all ? 'Show fewer' : `Show ${F.length - 5} more`))),
                h('p', { style: 'font-size:12.5px;color:var(--ink2)' }, 'Results come from simulated students and estimated service times. Use them to compare options, not to predict exact numbers.'));
            if (!first) kids.push(cmp); kids.push(this.stationTable(R), this.dietTable(R));
        }
        const y = $('panes').scrollTop; el.replaceChildren(...kids); if (App.tab === 'find') $('panes').scrollTop = y;
    },
    fixList() {
        const old = this.fixKey !== this.now, words = { clear: 'Better on every day we tried', maybe: 'Better on some days, not all', none: 'No real difference' };
        return h('div.block', {}, head('Changes worth trying', 'Minutes saved per student, compared with doing nothing. This counts time in food lines, time looking for a seat, plus 45 minutes for anyone who leaves without eating or gets stuck and 15 for anyone who takes the food to go. Results come from simulated students and estimated service times. When two numbers are close, either could come out ahead on a real day.'), old && h('div.note.gold', {}, 'These were worked out before your latest change.'), h('div', {}, ...this.fixes.map(f => h('div.fix', {}, h('div.save', {}, f.sure === 'none' ? '0' : f.saved.toFixed(1), h('small', {}, 'min saved')), h('div', {}, h('b', {}, f.title), h('p', {}, f.note ? f.note[0].toUpperCase() + f.note.slice(1) : ''), h('span.sure', {}, words[f.sure] || '', f.tied ? '. Too close to call with the top fix' : '')), h('button.btn.small', { onclick: () => this.apply(f), 'aria-label': 'Try it: ' + f.title }, 'Try it')))));
    },
    different() { const S = this.cmp != null ? this.snaps[this.cmp] : null, R = this.result; return !!S && !(S.r.fed === R.fed && JSON.stringify(S.r.stations.map(q => q.served)) === JSON.stringify(R.stations.map(q => q.served))); },
    compare(old) {
        const R = this.result, S = this.cmp != null ? this.snaps[this.cmp] : null, box = h('div.block', {}, head('Before and after')); const inp = h('input', { type: 'text', id: 'snapName', value: S ? 'After' : 'Before', maxlength: 40, 'aria-label': 'Name for this result', style: 'flex:1' });
        if (S) {
            const same = !this.different(); const M = [['Minutes in food lines, per student', r => r.avgWaitTotal / 60, 1, 0.15], ['Minutes waiting per food line', r => r.foodWait / 60, 1, 0.15], ['One in ten food waits is over (min)', r => r.foodWaitP90 / 60, 1, 0.3], ['Left without eating', r => r.hungry, 0, 1], ['Took food to go, no seat', r => r.toGo || 0, 0, 1], ['Could not find a seat', r => r.seatWaiters, 0, 1], ['Got food', r => r.fed, 0, 5, true], ['Most people inside at once', r => r.peakInside, 0, 4]];
            box.append(h('div.row', {}, h('label', { for: 'snapPick' }, 'Compare with'), h('select', { id: 'snapPick', style: 'width:auto;max-width:190px', onchange: e => { this.cmp = +e.target.value; this.render(); } }, ...this.snaps.map((q, i) => h('option', { value: i, selected: i === this.cmp }, q.name))), h('button.btn.link', { onclick: () => { this.snaps.splice(this.cmp, 1); this.cmp = this.snaps.length ? 0 : null; this.saveSnaps(); this.render(); } }, 'Remove')));
            box.append(same ? h('p', { style: 'color:var(--ink2)' }, 'This is the same result. Change something, then run the day again to compare.') : h('table.wide', {}, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, S.name), h('th', {}, old ? 'Last run' : 'Now'), h('th', {}, 'Change'))), h('tbody', {}, ...M.map(([t, f, d, eps, up]) => { const a = f(S.r), b = f(R), c = b - a, small = Math.abs(c) < eps; return h('tr', {}, h('td', {}, t), h('td', {}, a.toFixed(d)), h('td', {}, b.toFixed(d)), h('td', {}, small ? 'Same' : h('span', { class: t.startsWith('Most') ? '' : (c < 0) === !up ? 'better' : 'worse' }, (c > 0 ? '+' : '\u2212') + Math.abs(c).toFixed(d) + (t.startsWith('Most') ? '' : (c < 0) === !up ? ' better' : ' worse')))); }))));
        } else box.append(h('p', { style: 'color:var(--ink2);font-size:13px' }, 'Save this result, change something, then run the day again to see the difference.'));
        box.append(h('div.row', { style: 'flex-wrap:nowrap' }, inp, h('button.btn', { disabled: old || !!this.busy, title: old ? 'Run the day again first' : null, onclick: () => { this.keep(inp.value.trim()); this.render(); App.toast('Saved. New results will be compared with this one.'); } }, 'Save to compare'))); return box;
    },
    stationTable(R) {
        const many = Layout.data.floors.length > 1; return h('div.block', {}, head('Stations', 'Waits in minutes. Averages of the three days.'), h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, ...['Station', 'Average wait', '1 in 10 waits over', 'Longest line', 'Time busy', 'Served', 'Skipped'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, ...R.stations.slice().sort((a, b) => b.wait * b.served - a.wait * a.served).map(q => h('tr', {}, h('td', {}, h('button', { onclick: () => App.goPlace(q.id), title: many && Layout.data.floors[q.floor] ? Layout.data.floors[q.floor].name : null }, q.name)), ...(q.open ? [fmtMin(q.wait), fmtMin(q.waitP90), Math.round(q.maxLine), Math.round(q.util * 100) + '%', Math.round(q.served), Math.round(q.balked + q.gaveUp)] : ['Closed', '', '', '', '', '']).map(v => h('td', {}, String(v)))))))));
    },
    dietTable(R) { return h('div.block', {}, head('By diet'), h('table', {}, h('thead', {}, h('tr', {}, ...['Diet', 'Food stations', 'Got food', 'Left without', 'Average wait'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, ...R.diets.map(d => h('tr', {}, h('td', {}, h('span.key', {}, h('span.dot', { style: `background:${Render.DIET[d.diet]}` }), d.label)), h('td', {}, String(d.choices)), h('td', {}, String(Math.round(d.served))), h('td', {}, d.hungry > 0 && d.hungry < 0.5 ? '<1' : String(Math.round(d.hungry))), h('td', {}, fmtMin(d.wait) + ' min')))))); }
};

// ---------- setup ----------
const Setup = {
    init(el) {
        const r = this.r = {}, num = (id, attrs, onset) => { const i = h('input', { type: 'number', id, inputmode: 'decimal', ...attrs }); this.wire(i, onset); return i; }; this.inputs = [];
        const field = (id, label, help, unit, attrs, get, set) => { const i = num(id, attrs, set); this.inputs.push({ i, get }); return h('div.field', {}, h('label', { for: id }, label), h('p', {}, help), h('div.ctl', {}, i, h('span', {}, unit))); };
        const S = () => Layout.settings, pct = k => [() => Math.round(S()[k] * 100), v => { S()[k] = clamp(v / 100, 0, 1); }], val = (k, lo, hi) => [() => +S()[k].toFixed(2), v => { S()[k] = clamp(v, lo, hi); }], P = { min: 0, max: 100, step: 5 };
        r.total = num('totalStudents', { min: 0, step: 10 }, v => { const t = this.total(); const s = S(); if (t > 0) s.arrivalRates = s.arrivalRates.map(q => q * v / t); else s.arrivalRates = Array.from({ length: this.bins() }, () => v / s.durationMin); this.capRates(); });
        r.open = h('input', { type: 'time', id: 'openTime' }); r.open.addEventListener('change', () => { if (/^\d\d:\d\d$/.test(r.open.value)) { S().openTime = r.open.value; Layout.changed('settings'); } else this.sync(); });
        r.len = num('openLen', { min: 5, max: 1440, step: 15 }, v => { S().durationMin = clamp(Math.round(v), 5, 1440); const n = this.bins(); while (S().arrivalRates.length < n) S().arrivalRates.push(0); });
        r.size = h('select', { id: 'binSize', onchange: e => { const s = S(), m = +e.target.value; s.arrivalRates = Csv.rebin(s.arrivalRates, s.binMin, m, s.durationMin); s.binMin = m; Layout.changed('settings'); } });
        el.append(r.live = h('div.note', {}, h('div.row.between', {}, h('span', { style: 'flex:1 1 180px' }, 'Changes here apply to students who arrive from now on.'), h('button.btn.small', { onclick: () => App.restart(App.playing) }, 'Restart the day'))),
            h('div.block', {}, head('When students arrive', 'Drag a bar up or down. Numbers are students arriving in that slot.'), r.bars = h('div.bars'), r.axis = h('div.axis'),
                h('div.row.between', { style: 'flex-wrap:nowrap;align-items:end' }, h('label', { style: 'flex:1' }, 'Total students', r.total), h('label', { style: 'flex:1' }, 'Each bar is', r.size)),
                h('div.row.between', { style: 'flex-wrap:nowrap;align-items:end' }, h('label', { style: 'flex:1' }, 'Opens at', r.open), h('label', { style: 'flex:1' }, 'Open for (minutes)', r.len)), r.closes = h('p', { style: 'font-size:13px;color:var(--ink2)' }),
                r.det = h('details', {}, h('summary', {}, 'Type exact numbers'), r.nums = h('div.numgrid')),
                h('div.row', {}, h('button.btn', { onclick: () => pickFile('.csv,.tsv,.txt,text/csv,text/plain', (t, n) => Importer.counts(t, n)) }, 'Import door counts'), h('button.btn.link', { onclick: () => download('sample-door-counts.csv', this.sample(), 'text/csv') }, 'Sample file'))),
            h('div.block', {}, head('Diets', 'How common each diet is. The shares always add up to 100%.'), r.mix = h('div.mix'), r.diets = h('div.block')),
            h('div.block', {}, head('How students behave'),
                field('sPat', 'Patience', 'How long people stand in line before they look for something else.', 'min', { min: 0.5, max: 120, step: 1 }, ...val('patienceMin', 0.5, 120)), field('sEat1', 'Quickest meal', 'Shortest time at a table.', 'min', { min: 1, max: 180, step: 1 }, ...val('eatMinMin', 0.5, 240)), field('sEat2', 'Longest meal', 'Longest time at a table.', 'min', { min: 1, max: 180, step: 1 }, ...val('eatMaxMin', 0.5, 240)),
                field('sDec', 'Know what they want', 'Walk straight to a station. The rest look around first.', '%', P, ...pct('pDecisive')), field('sGrp', 'Come with friends', 'Groups of 2 to 4 who sit together.', '%', P, ...pct('pGroup')), field('sDri', 'Get a drink', 'Stop for a drink after their food.', '%', P, ...pct('pDrink')), field('sDes', 'Get dessert', 'Go for dessert after eating.', '%', P, ...pct('pDessert')), field('sSec', 'Go back for seconds', 'Join a food line again.', '%', P, ...pct('pSeconds')), this.slider(field, 'sWc', 'Uses the restroom', 'Goes once during the visit.', 'pRestroom'), field('sLift', 'Need the elevator', 'Cannot use stairs.', '%', { min: 0, max: 100, step: 1 }, ...pct('pStepFree')),
                field('sSpd', 'Walking speed', '1.3 is a normal walk. 1.0 is a stroll.', 'm/s', { min: 0.3, max: 3, step: 0.1 }, ...val('walkSpeed', 0.3, 3))),
            h('div', {}, h('button.btn', { onclick: () => { Layout.settings = Layout.defaultSettings(); Layout.changed('settings'); App.undoToast('Setup is back to the starting values.'); } }, 'Reset all of setup')));
        for (const d of DIETS()) { const id = 'mix-' + d, set = v => { S().dietMix[d] = clamp(v, 0, 1000); if (!DIETS().some(k => S().dietMix[k] > 0)) S().dietMix.omnivore = 1; }, rg = h('input', { type: 'range', min: 0, max: 100, id: id + '-r', 'aria-label': DiningEngine.DIET_LABEL[d] }), nb = num(id, { min: 0, max: 1000, step: 1 }, set), out = h('output'); rg.addEventListener('input', () => { set(+rg.value); this.syncMix(); }); rg.addEventListener('change', () => Layout.changed('settings')); (this.mix = this.mix || []).push({ d, rg, nb, out }); r.diets.append(h('div.diet', {}, h('label.key', { for: id }, h('span.dot', { style: `background:${Render.DIET[d]}` }), DiningEngine.DIET_LABEL[d]), rg, nb, out)); }
        this.dragBars(); this.sync();
    },
    slider(field, id, label, help, key) { // a share that is dragged instead of typed
        const i = h('input', { type: 'range', id, min: 0, max: 100, step: 5 }), o = h('output', { for: id }), get = () => Math.round((Layout.settings[key] || 0) * 100), say = () => setText(o, i.value + '%');
        i.addEventListener('input', say); i.addEventListener('change', () => { Layout.settings[key] = clamp(+i.value / 100, 0, 1); Layout.changed('settings'); }); this.inputs.push({ i, get, say }); return h('div.field', {}, h('label', { for: id }, label), h('p', {}, help), h('div.ctl', {}, i, o));
    },
    // A number box that never fights the person typing: it is only read when it makes sense.
    wire(i, set) { const read = () => i.value.trim() !== '' && isFinite(+i.value) && +i.value >= 0 ? +i.value : null; i.addEventListener('input', () => i.classList.toggle('odd', read() == null)); i.addEventListener('change', () => { const v = read(); if (v != null) { set(v); Layout.changed('settings'); } i.classList.remove('odd'); this.sync(true); }); i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); }); },
    bins() { const s = Layout.settings; return Math.max(1, Math.ceil(s.durationMin / s.binMin)); },
    width(i) { const s = Layout.settings; return Math.min(s.durationMin, (i + 1) * s.binMin) - i * s.binMin; },
    count(i) { return (Layout.settings.arrivalRates[i] || 0) * this.width(i); },
    total() { let t = 0; for (let i = 0; i < this.bins(); i++) t += this.count(i); return t; },
    capRates() { const s = Layout.settings; if (s.arrivalRates.some(v => v > 200)) { s.arrivalRates = s.arrivalRates.map(v => Math.min(200, v)); App.toast('That is more than 200 students a minute, so it was capped.'); } },
    sample() { const s = Layout.settings, o = openMin(); return 'Time,Students\r\n' + Array.from({ length: this.bins() }, (_, i) => `${timeText(o + i * s.binMin)},${Math.round(this.count(i))}`).join('\r\n') + '\r\n'; },
    dragBars() {
        const el = this.r.bars; let on = null; const move = e => { const b = el.getBoundingClientRect(), i = on.i, v = clamp((b.bottom - 2 - e.clientY) / (b.height - 20), 0, 1.25) * on.max; Layout.settings.arrivalRates[i] = Math.min(200, Math.round(v) / this.width(i)); on.bar.classList.add('on'); this.paint(on.max); setText(on.bar.querySelector('em'), String(Math.round(this.count(i)))); if (document.activeElement !== this.r.total) this.r.total.value = Math.round(this.total()); };
        el.addEventListener('pointerdown', e => { const bar = e.target.closest('.bar'); if (!bar || e.button) return; e.preventDefault(); el.setPointerCapture(e.pointerId); on = { i: +bar.dataset.i, bar, max: this.max }; bar.focus({ preventScroll: true }); move(e); }); el.addEventListener('pointermove', e => { if (on) move(e); });
        const end = () => { if (!on) return; on.bar.classList.remove('on'); on = null; Layout.changed('settings'); }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
        el.addEventListener('keydown', e => { const bar = e.target.closest('.bar'), d = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key]; if (!bar || !d) return; e.preventDefault(); const i = +bar.dataset.i; Layout.settings.arrivalRates[i] = Math.max(0, Math.round(this.count(i)) + d) / this.width(i); this.paint(); clearTimeout(this.kt); this.kt = setTimeout(() => Layout.changed('settings'), 500); });
    },
    paint(max) {
        const n = this.bins(), c = Array.from({ length: n }, (_, i) => this.count(i)); this.max = max || Math.max(20, ...c) * 1.12; const few = n <= 16, peak = c.indexOf(Math.max(...c)); [...this.r.bars.children].forEach((b, i) => { b.firstChild.style.height = clamp(c[i] / this.max, 0, 1) * 100 + '%'; b.lastChild.style.bottom = `calc(${clamp(c[i] / this.max, 0, 1) * 100}% + 2px)`; setText(b.lastChild, few || i === peak || b.classList.contains('on') ? String(Math.round(c[i])) : ''); b.setAttribute('aria-valuenow', Math.round(c[i])); });
    },
    syncMix() { const m = Layout.settings.dietMix, t = this.mix.reduce((a, q) => a + m[q.d], 0) || 1; for (const q of this.mix) { if (document.activeElement !== q.nb) q.nb.value = +m[q.d].toFixed(1); if (document.activeElement !== q.rg || +q.rg.value !== m[q.d]) q.rg.value = m[q.d]; setText(q.out, Math.round(m[q.d] / t * 100) + '%'); } this.r.mix.replaceChildren(...this.mix.filter(q => m[q.d] > 0).map(q => h('i', { title: DiningEngine.DIET_LABEL[q.d], style: `flex:${m[q.d]};background:${Render.DIET[q.d]}` }))); },
    sync() {
        const r = this.r, s = Layout.settings, n = this.bins(), o = openMin(), act = document.activeElement; if (!r) return; r.live.hidden = !App.sim || App.sim.time === 0;
        if (r.bars.children.length !== n) r.bars.replaceChildren(...Array.from({ length: n }, (_, i) => h('div.bar', { 'data-i': i, role: 'slider', tabindex: '0', 'aria-valuemin': 0, 'aria-orientation': 'vertical' }, h('i'), h('em'))));
        [...r.bars.children].forEach((b, i) => b.setAttribute('aria-label', `Students arriving from ${timeText(o + i * s.binMin)}`)); this.paint(); const gap = s.durationMin > 600 ? 120 : s.durationMin > 100 ? 60 : 30, ax = []; for (let m = Math.ceil(o / gap) * gap; m <= o + s.durationMin; m += gap) { const p = (m - o) / s.durationMin * 100; if (p < 94) ax.push(h('span', { style: `left:${p}%${p < 4 ? ';transform:none' : ''}` }, timeText(m).replace(':00', ''))); } r.axis.replaceChildren(...ax);
        const put = (i, v) => { if (act !== i) i.value = v; }; put(r.total, Math.round(this.total())); put(r.open, String(Math.floor(o / 60)).padStart(2, '0') + ':' + String(o % 60).padStart(2, '0')); put(r.len, s.durationMin); setText(r.closes, `Doors close to new students at ${timeText(o + s.durationMin)}.`);
        const sizes = [...new Set([5, 10, 15, 20, 30, 60, s.binMin])].filter(v => v <= Math.max(s.durationMin, s.binMin)).sort((a, b) => a - b); if (act !== r.size || r.size.options.length !== sizes.length) r.size.replaceChildren(...sizes.map(v => h('option', { value: v, selected: v === s.binMin }, `${v} minutes`))); r.size.value = s.binMin;
        if (r.nums.children.length !== n || this.nk !== o + '/' + s.binMin) { this.nk = o + '/' + s.binMin; r.nums.replaceChildren(...Array.from({ length: n }, (_, i) => { const inp = h('input', { type: 'number', min: 0, step: 1, id: 'bin' + i, inputmode: 'decimal' }); this.wire(inp, v => { Layout.settings.arrivalRates[i] = v / this.width(i); this.capRates(); }); return h('label', {}, timeText(o + i * s.binMin), inp); })); } [...r.nums.children].forEach((l, i) => put(l.lastChild, +this.count(i).toFixed(1)));
        for (const q of this.inputs) { put(q.i, q.get()); if (q.say) q.say(); } this.syncMix();
    }
};

// ---------- menus ----------
const Menus = {
    init(el) { this.el = el; this.sync(true); },
    serves(q) { const ok = DIETS().filter(d => q.menu.some(m => DiningEngine.canEat(d, m))); return ok.length === DIETS().length ? 'Has something for every diet' : ok.length ? 'Works for: ' + ok.map(d => DiningEngine.DIET_LABEL[d].toLowerCase()).join(', ') : 'No menu yet, so nobody will come here'; },
    keyOf() { return JSON.stringify(Layout.data.floors.map(f => [f.name, f.stations.map(q => [q.id, q.name, q.color, q.kind, q.menu])])); },
    commit() { this.key = this.keyOf(); Layout.changed('layout'); this.summary(); },
    summary() { const F = stationsOf().filter(q => q.kind === 'food' && !q.closed); this.sum.replaceChildren(...DIETS().map(d => { const n = F.filter(q => q.menu.some(m => DiningEngine.canEat(d, m))).length; return h('span.key', {}, h('span.dot', { style: `background:${Render.DIET[d]}` }), `${DiningEngine.DIET_LABEL[d]} `, h('b', {}, String(n))); })); },
    sync(force) {
        const k = this.keyOf(); if (!force && k === this.key) return; this.key = k; const act = document.activeElement, id = this.el.contains(act) ? act.id : null, y = $('panes').scrollTop; this.n = 0; this.sum = h('div.legendrow');
        const many = Layout.data.floors.length > 1, list = Layout.data.floors.flatMap(f => f.stations.filter(q => q.kind !== 'dish').map(q => ({ f, q })));
        this.el.replaceChildren(h('div.block', {}, head('Menus', 'Popular items pull more students. 1 is low, 5 is high.'), h('div.row', {}, h('button.btn', { onclick: () => pickFile('.csv,.tsv,.txt,text/csv,text/plain', (t, n) => Importer.menu(t, n)) }, 'Import menus'), h('button.btn.link', { onclick: () => download('menus.csv', this.csv(), 'text/csv') }, 'Download as a spreadsheet')), h('div', {}, h('h4', { style: 'font-size:13px;margin-bottom:4px' }, 'Food stations each diet can use'), this.sum)), ...list.map(({ f, q }) => this.station(q.id, q, many ? f.name : ''))); this.summary();
        if (App.tab === 'menus') $('panes').scrollTop = y; if (id && $(id)) $(id).focus({ preventScroll: true });
    },
    csv() { const q = v => /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; return 'Station,Item,Diet tags,Popularity\r\n' + stationsOf().filter(o => o.kind !== 'dish').flatMap(o => o.menu.map(m => [q(o.name), q(m.name), [m.veg, m.gf && 'gluten-free', m.halal && 'halal'].filter(Boolean).join(' '), m.pop].join())).join('\r\n') + '\r\n'; },
    station(id, st, floor) {
        const cur = () => stationsOf().find(q => q.id === id), sv = h('p.serves', {}, this.serves(st)), box = h('div.stationmenu', { id: 'menu-' + id }, h('div.row', {}, h('span.dot', { style: `background:${st.color}` }), h('h3', {}, st.name), floor && h('span.serves', {}, floor)), sv), done = () => { this.commit(); setText(sv, this.serves(cur())); };
        st.menu.forEach((m, i) => {
            const n = 'm' + this.n++, it = () => cur().menu[i], name = h('input', { type: 'text', id: n + 'a', value: m.name, 'aria-label': `Item at ${st.name}`, maxlength: 80 }); name.addEventListener('change', () => { const v = name.value.trim(); if (!v) { name.value = it().name; return; } it().name = v; done(); });
            const pops = [...new Set([1, 2, 3, 4, 5, m.pop])].sort((a, b) => a - b);
            box.append(h('div.dish', {}, name, h('button.x', { 'aria-label': `Remove ${m.name}`, onclick: () => { const t = it().name; cur().menu.splice(i, 1); Layout.changed('layout'); this.sync(true); App.undoToast(`Removed ${t}.`); } }, icon('x')), h('div.opts', {}, h('select', { id: n + 'b', 'aria-label': `Type of ${m.name}`, onchange: e => { it().veg = e.target.value; done(); } }, ...[['vegan', 'Vegan'], ['vegetarian', 'Vegetarian'], ['meat', 'Meat or fish']].map(([v, t]) => h('option', { value: v, selected: m.veg === v }, t))),
                h('label.tick', { title: 'Gluten-free' }, h('input', { type: 'checkbox', id: n + 'c', checked: m.gf, 'aria-label': `${m.name} is gluten-free`, onchange: e => { it().gf = e.target.checked; done(); } }), 'GF'), h('label.tick', {}, h('input', { type: 'checkbox', id: n + 'd', checked: m.halal, 'aria-label': `${m.name} is halal`, onchange: e => { it().halal = e.target.checked; done(); } }), 'Halal'), h('select', { id: n + 'e', 'aria-label': `Popularity of ${m.name}`, title: 'Popularity', onchange: e => { it().pop = +e.target.value; done(); } }, ...pops.map(v => h('option', { value: v, selected: v === m.pop }, `Pop. ${v}`))))));
        });
        box.append(h('div', {}, h('button.btn.small', { onclick: () => { cur().menu.push({ name: 'New item', veg: 'vegetarian', gf: false, halal: false, pop: 1 }); Layout.changed('layout'); this.sync(true); const a = $('menu-' + id).querySelectorAll('input[type=text]'), l = a[a.length - 1]; if (l) { l.focus(); l.select(); } } }, icon('plus'), 'Add item'))); return box;
    }
};

// ---------- importing files, always with a look before anything changes ----------
const Importer = {
    dialog(title, body, okText, ok) {
        const d = $('dialog'), btn = h('button.btn.primary', { onclick: () => { if (ok() !== false) d.close(); } }, okText); d.replaceChildren(h('header', {}, h('h2', { id: 'dialogTitle' }, title)), h('div.body', {}, body), h('footer', {}, h('button.btn', { onclick: () => d.close() }, 'Cancel'), btn)); if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); } return btn;
    },
    counts(text, file) {
        const rows = Csv.rows(text), pick = {}, box = h('div.block'); let plan = null; const btn = this.dialog('Import door counts', box, 'Use these numbers', () => { if (!plan) return false; const s = Layout.settings; Object.assign(s, plan); Setup.capRates(); Layout.changed('settings'); App.undoToast(`Arrivals now follow ${file}.`); });
        const draw = () => {
            const c = Csv.counts(rows, pick), s = Layout.settings; plan = null; if (c.error) { box.replaceChildren(h('div.note.gold', {}, c.error), h('p', {}, 'A simple file has two columns, a time and a number of students, like this: 11:15, 42')); btn.disabled = true; return; }
            const o = openMin(), close = o + s.durationMin, asIs = Csv.bin(c.recs, o, s.durationMin, 1), snap = c.step ? Math.max(5, c.step) : 15, lo = Math.floor(c.first / (c.step >= 5 ? c.step : 15)) * (c.step >= 5 ? c.step : 15), hi = Math.max(lo + snap, c.step ? c.last : Math.floor(c.last / 15 + 1) * 15), out = asIs.outside, need = out > 0.5 || c.first >= close; if (pick.fit == null) pick.fit = need;
            const start = pick.fit ? lo : o, len = pick.fit ? clamp(Math.ceil((hi - lo) / 5) * 5, 5, 1440) : s.durationMin, size = clamp(Math.round(snap), 1, 120), b = Csv.bin(c.recs, start, len, size), rates = b.bins.map((n, i) => n / (Math.min(len, (i + 1) * size) - i * size)), tot = b.bins.reduce((a, q) => a + q, 0); plan = { binMin: size, arrivalRates: rates, durationMin: len, openTime: `${Math.floor(start / 60) % 24}:${String(Math.round(start % 60)).padStart(2, '0')}` };
            const sel = (id, label, opts, cur, set) => h('label', { style: 'flex:1 1 160px' }, label, h('select', { id, onchange: e => { set(e.target.value); draw(); $(id) && $(id).focus(); } }, ...opts.map(([v, t]) => h('option', { value: v, selected: String(v) === String(cur) }, t))));
            const mx = Math.max(1, ...b.bins), kids = [h('p', {}, h('b', {}, `${plural(Math.round(tot), 'student')}, ${timeText(c.first)} to ${timeText(c.last)}. `), c.perRow ? `${file} has one row per student.` : `${file} has a count every ${c.step || '?'} minutes.`, c.days.length > 1 ? ` It covers ${c.days.length} days.` : '')];
            const ctl = []; if (c.times.length > 1) ctl.push(sel('impT', 'Time column', c.times.map(q => [q.i, q.name]), c.timeCol, v => { pick.time = +v; pick.fit = null; })); if (c.nums.length && (c.ambiguous || pick.count != null)) ctl.push(sel('impC', 'Number of students', [...c.nums.map(q => [q.i, q.name]), [-1, 'One student per row']], c.countCol, v => { pick.count = +v; pick.fit = null; })); if (c.days.length > 1) ctl.push(sel('impD', 'Day', [['average', 'Average day'], ...c.days.map(d => [d, d])], c.day, v => { pick.day = v; pick.fit = null; })); if (ctl.length) kids.push(h('div.row', { style: 'align-items:end' }, ctl));
            kids.push(h('div', {}, h('div.bars', { style: 'height:120px;cursor:default', role: 'img', 'aria-label': 'Preview of arrivals' }, ...b.bins.map((n, i) => h('div.bar', { title: `${timeText(start + i * size)}: ${Math.round(n)}` }, h('i', { style: `height:${n / mx * 88}%` }), h('em', { style: `bottom:calc(${n / mx * 88}% + 2px)` }, b.bins.length <= 20 ? String(Math.round(n)) : '')))), h('div.axis', {}, h('span', { style: 'left:0;transform:none' }, timeText(start)), h('span', { style: 'left:auto;right:0;transform:none' }, timeText(start + len)))));
            if (need || pick.fit) kids.push(h('div.note.gold', {}, h('label.switch', { style: 'background:none' }, h('input', { type: 'checkbox', id: 'impFit', checked: pick.fit, onchange: e => { pick.fit = e.target.checked; draw(); $('impFit').focus(); } }), h('span', {}, `Change opening hours to ${timeText(lo)} to ${timeText(hi)}`)), h('p', {}, out > 0.5 ? `${plural(Math.round(out), 'student')} in the file came outside your current hours, ${timeText(o)} to ${timeText(close)}.` : '', !pick.fit && b.outside > 0.5 ? ' They will be left out.' : '')));
            if (c.guessed) kids.push(h('p.serves', {}, 'The times have no AM or PM, so times after noon were read as afternoon.')); if (c.totals) kids.push(h('p.serves', {}, c.totals === 1 ? 'The totals row was left out, so nobody is counted twice.' : `${c.totals} totals rows were left out, so nobody is counted twice.`)); if (c.bad) kids.push(h('p.serves', {}, `${plural(c.bad, 'row')} skipped because the time or number was unclear (${c.sample}).`)); box.replaceChildren(...kids); btn.disabled = tot < 0.5;
        }; draw();
    },
    menu(text, file) {
        const m = Csv.menu(Csv.rows(text)), box = h('div.block'), S = stationsOf().filter(q => q.kind !== 'dish'); let mode = 'replace'; if (m.error) { this.dialog('Import menus', h('div.block', {}, h('div.note.gold', {}, m.error), h('p', {}, 'Use four columns: station, item, diet tags, popularity. For example: Grill, Veggie burger, vegan halal, 2')), 'Import', () => false).disabled = true; return; }
        const all = m.items, opts = k => [...new Set(all.map(i => i[k]).filter(Boolean))], days = opts('day'), meals = opts('meal'), pick = { day: days.length > 1 ? days[0] : '', meal: meals.length > 1 ? meals.find(q => /lunch/i.test(q)) || meals[0] : '' };
        const chosen = () => all.filter(i => (!pick.day || !i.day || i.day === pick.day) && (!pick.meal || !i.meal || i.meal === pick.meal));
        const names = [...new Set(all.map(i => i.station))], to = new Map(names.map(n => { const q = Csv.match(n, S); return [n, q ? q.id : '']; })); const btn = this.dialog('Import menus', box, 'Import', () => {
            const by = new Map(); for (const i of chosen()) { const id = to.get(i.station); if (id) by.set(id, [...(by.get(id) || []), i.item]); } for (const [id, items] of by) { const st = stationsOf().find(q => q.id === id); if (st) st.menu = mode === 'replace' ? clone(items) : [...st.menu.filter(a => !items.some(b => b.name.toLowerCase() === a.name.toLowerCase())), ...clone(items)]; } Layout.changed('layout'); App.undoToast(`Menus updated from ${file}.`);
        });
        const draw = () => {
            const cur = chosen(), here = names.filter(n => cur.some(i => i.station === n)), miss = here.filter(n => !to.get(n)); btn.disabled = miss.length === here.length;
            const sel = (k, label, list) => list.length > 1 && h('label', { style: 'flex:1 1 160px' }, label, h('select', { id: 'imp-' + k, onchange: e => { pick[k] = e.target.value; draw(); $('imp-' + k).focus(); } }, ...list.map(v => h('option', { value: v, selected: pick[k] === v }, v)), h('option', { value: '', selected: !pick[k] }, 'All of them at once')));
            box.replaceChildren(h('p', {}, h('b', {}, `${plural(cur.length, 'item')} for ${plural(here.length, 'station')}.`), days.length > 1 ? ` The file covers ${days.length} days. The simulation runs one day at a time, so pick one.` : '', m.bad ? ` ${plural(m.bad, 'row')} skipped because the station or item was missing.` : ''), days.length > 1 || meals.length > 1 ? h('div.row', { style: 'align-items:end' }, sel('day', 'Day', days), sel('meal', 'Meal', meals)) : '', miss.length ? h('div.note.gold', {}, `No station matches ${miss.map(n => `"${n}"`).join(', ')}. Pick one below, or leave it out.`) : '',
                ...here.map((n, k) => h('div', { style: 'border-top:1px solid var(--line);padding-top:9px' }, h('div.row', { style: 'flex-wrap:nowrap' }, h('b', { style: 'flex:1' }, n), h('select', { id: 'impS' + k, 'aria-label': `Station for ${n}`, style: 'flex:1', onchange: e => { to.set(n, e.target.value); draw(); $('impS' + k).focus(); } }, h('option', { value: '' }, 'Leave out'), ...S.map(q => h('option', { value: q.id, selected: to.get(n) === q.id }, q.name)))), h('p.serves', {}, cur.filter(i => i.station === n).map(i => `${i.item.name} (${[i.item.veg, i.item.gf && 'GF', i.item.halal && 'halal'].filter(Boolean).join(', ')})`).join('; ')))),
                h('div.choices', { role: 'radiogroup', 'aria-label': 'What to do with the current menus' }, ...[['replace', 'Replace the menus at these stations'], ['add', 'Add to the menus that are there']].map(([v, t]) => h('label', {}, h('input', { type: 'radio', name: 'impMode', checked: mode === v, onchange: () => { mode = v; } }), t))));
        }; draw();
    }
};

// =====================================================================
// Start
// =====================================================================
App.start = function () {
    Layout.init(); if (typeof window.Editor === 'undefined' && typeof Editor === 'undefined') window.Editor = {};
    Render.init($('map')); try { const v = JSON.parse(localStorage.getItem('diningSim.view') || 'null'); if (v) { for (const k of ['image', 'signs', 'people']) if (typeof v[k] === 'boolean') Render.opts[k] = v[k]; if (['diet', 'mood', 'doing'].includes(v.colorBy)) Render.opts.colorBy = v.colorBy; } } catch (e) { /* fresh start */ }
    Render.onImageError = () => this.toast('The plan image could not be loaded. Showing the clean map instead.');
    this.autoFit = true; Render.setFloor(0); UI.init(); Timeline.init(); this.build(); Panel.init(); Input.init(); Layout.on(() => this.onLayout()); UI.hallNote(); if (Layout.hallReplaced) this.toast('Your dining hall now has both floors.'); try { if (Editor.mount) Editor.mount($('editor')); } catch (e) { console.error(e); }
    this.layoutPage(); this.refresh(true); addEventListener('resize', () => this.layoutPage()); if (window.ResizeObserver) new ResizeObserver(() => { if (Render.resize()) this.layoutPage(); }).observe($('map'));
    document.addEventListener('visibilitychange', () => { this.last = null; this.owed = 0; }); requestAnimationFrame(t => this.frame(t));
};
if (typeof document !== 'undefined') { window.App = App; App.start(); }
if (typeof module !== 'undefined') module.exports = { Csv };
