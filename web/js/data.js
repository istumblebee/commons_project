// data.js - bringing in real attendance and menus from spreadsheets.
// Sections: HallData (pure, also runs in Node): words and dates / files / tables /
// attendance / menus / the saved library / using a day. Then DataUI: the window on the page.
//
// Privacy: columns that name a person (names, ids, cards, emails) are emptied right after a
// file is split into cells, before anything else looks at it. Only counts per 5 minutes per
// door per day, and menus, are ever saved.
'use strict';

const HallData = (() => {
    const csv = () => typeof Csv !== 'undefined' ? Csv : require('./app.js').Csv;
    const SLOT = 5, SLOTS = 288, DAWN = 240;       // a day runs from 4:00 AM to 4:00 AM, in 5-minute slots
    class Trouble extends Error {}                 // a message meant for the person reading it

    // =================================================================
    // Words and dates
    // =================================================================
    const squash = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    const norm = s => squash(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}%#$]+/gu, ' ').trim();
    const pad = n => String(n).padStart(2, '0');
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    // calendar days are plain day numbers, so clock changes cannot move anything
    const dayNum = (y, m, d) => { if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100)) return null; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCDate() === d ? t.getTime() / 864e5 : null; };
    const isoDay = n => new Date(n * 864e5).toISOString().slice(0, 10);
    const dayOf = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? dayNum(+m[1], +m[2], +m[3]) : null; };
    const dow = n => ((n + 4) % 7 + 7) % 7;
    const dayText = (key, short) => { // '2025-11-04' -> 'Tue, Nov 4, 2025'; 'dow:2' -> 'A usual Tuesday'
        if (key === 'any') return 'Day without a date'; if (key.startsWith('dow:')) return 'A usual ' + DAYS[+key.slice(4)];
        const n = dayOf(key), t = new Date(n * 864e5); const mo = MONTHS[t.getUTCMonth()]; return `${DAYS[dow(n)].slice(0, 3)}, ${mo[0].toUpperCase() + mo.slice(1)} ${t.getUTCDate()}${short ? '' : ', ' + t.getUTCFullYear()}`;
    };
    const clock = min => { const t = ((Math.round(min) % 1440) + 1440) % 1440; return `${(Math.floor(t / 60) + 11) % 12 + 1}:${pad(t % 60)} ${t < 720 ? 'AM' : 'PM'}`; };

    const MEALS = [['Breakfast', /\b(breakfasts?|b fast|bfast|brkfst|bkfst|brkfast)\b/], ['Brunch', /\bbrunch\b/], ['Lunch', /\b(lunch(es)?|lun)\b/], ['Dinner', /\b(dinners?|suppers?|din)\b/], ['Late night', /\b(late ?night|after hours|night owl)\b/]];
    const mealOf = s => { const n = norm(s), hits = MEALS.filter(m => m[1].test(n)); return hits.length === 1 ? hits[0][0] : null; };
    const TOTAL = /^(grand |sub ?|daily |day |weekly |week |overall |column |row )?(total|totals|sum|average|avg)\b/;

    const TAIL = String.raw`(?:,?[T ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m?\.?)?\s*(z|utc|gmt|[+-]\d{2}:?\d{2}|[a-z]{3,4})?)?$`;
    const RX_ISO = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})` + TAIL, 'i'), RX_NUM = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})` + TAIL, 'i');
    const RX_TIME = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m?\.?)?$/i;
    const mon = w => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1, year = y => y == null ? null : +y < 100 ? 2000 + +y : +y;
    // hours, minutes, seconds, a/p -> minutes after midnight, or null
    function mins(h, m, s, ap) {
        h = +h; m = +(m || 0); s = +(s || 0); if (m > 59 || s > 59 || h > 24 || (h === 24 && m) || (ap && (h < 1 || h > 12))) return null;
        if (ap) h = h % 12 + (/p/i.test(ap) ? 12 : 0); return h * 60 + m + s / 60;
    }
    // a, b are the two numbers of 11/4/2025. A date that is impossible one way round is read the other way.
    function numDay(a, b, y, order) { a = +a; b = +b; return order === 'dmy' ? dayNum(y, b, a) || dayNum(y, a, b) : dayNum(y, a, b) || dayNum(y, b, a); }

    // Read whatever date, weekday and time a cell holds. ctx: {order:'mdy'|'dmy', today:<day number>, year}
    // -> {d: day number|null, w: weekday|-1, t: minutes|null, te: end minutes|null, ap, z, loose: no year given, rest: what was not understood}
    function when(text, ctx) {
        const s = squash(text), o = { d: null, w: -1, t: null, te: null, ap: false, z: false, stamp: false, loose: false, rest: '' }; if (!s) return o;
        let m = RX_ISO.exec(s) || null, us = false; if (!m) { m = RX_NUM.exec(s); us = !!m; }
        if (m) {
            const d = us ? numDay(m[1], m[2], year(m[3]), ctx.order) : dayNum(+m[1], +m[2], +m[3]);
            if (d != null) { o.d = d; if (m[4] != null) { o.t = mins(m[4], m[5], m[6], m[7]); o.ap = !!m[7]; o.z = !!m[8] && /^(z|utc|gmt|[+-]00:?00)$/i.test(m[8]); o.stamp = o.t != null; } return o; }
        }
        if ((m = RX_TIME.exec(s))) { o.t = mins(m[1], m[2], m[3], m[4]); o.ap = !!m[4]; if (o.t == null) o.rest = s; return o; }
        return dig(s, ctx, o);
    }
    function dig(s, ctx, o) { // the slow way: find the pieces one by one and keep what is left over
        let r = ' ' + s.toLowerCase().replace(/[\u2013\u2014]/g, '-') + ' ', m; const cut = x => { r = r.replace(x, ' '); };
        const noYear = (mo, d) => { o.loose = true; return { mo, d }; }; let part = null;
        if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})(?=[t\s]|\b)/.exec(r))) { o.d = dayNum(+m[1], +m[2], +m[3]); cut(m[0]); r = r.replace(/^(\s*)t(?=\d)/, ' '); }
        else if ((m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(r)) && numDay(m[1], m[2], year(m[3]), ctx.order) != null) { o.d = numDay(m[1], m[2], year(m[3]), ctx.order); cut(m[0]); }
        else if ((m = /\b(\d{1,2})(?:st|nd|rd|th)?[ -]*(?:of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:[ ,-]+(\d{4}|'?\d{2})\b(?!:))?/.exec(r)) && +m[1] > 0 && +m[1] < 32) { const y = m[3] && year(m[3].replace("'", '')); if (y) o.d = dayNum(y, mon(m[2]), +m[1]); else part = noYear(mon(m[2]), +m[1]); cut(m[0]); }
        else if ((m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[ -]*(\d{1,2})(?:st|nd|rd|th)?\b(?!:)(?:[ ,-]+(\d{4}|'\d{2})\b(?!:))?/.exec(r))) { const y = m[3] && year(m[3].replace("'", '')); if (y) o.d = dayNum(y, mon(m[1]), +m[2]); else part = noYear(mon(m[1]), +m[2]); cut(m[0]); }
        else if ((m = /^\s*(20\d{2})(\d{2})(\d{2})(?!\d)/.exec(r)) && dayNum(+m[1], +m[2], +m[3]) != null) { o.d = dayNum(+m[1], +m[2], +m[3]); cut(m[0]); }
        else if ((m = /(?:^|[^\d:/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(r))) { const a = +m[1], b = +m[2], f = ctx.order === 'dmy' ? [b, a] : [a, b]; if (f[0] > 12) f.reverse(); if (f[0] >= 1 && f[0] <= 12 && f[1] >= 1 && f[1] <= 31) { part = noYear(f[0], f[1]); cut(m[0]); } }
        if ((m = /\b(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)(day|nesday|sday|rsday|urday)?s?\b\.?/.exec(r)) && (!m[2] || DAYS.some(d => d.toLowerCase() === m[1] + m[2]))) { o.w = DAYS.findIndex(d => d.toLowerCase().startsWith(m[1].slice(0, 3))); cut(m[0]); }
        if (part) { const y = guessYear(part, o.w, ctx); o.d = dayNum(y, part.mo, part.d); }
        const T = String.raw`(\d{1,2})(?:[:.h](\d{2}))?(?::(\d{2})(?:\.\d+)?)?\s*(?:([ap])\.?\s?m?\b\.?)?`;
        if ((m = new RegExp(String.raw`(?<![\d:.,/])` + T + String.raw`\s*(?:-|to|until|through|thru)\s*` + T + String.raw`(?![\d:/])`).exec(r)) && (m[2] || m[4] || m[6] || m[8])) {
            const e = mins(m[5], m[6], m[7], m[8]); let a = mins(m[1], m[2], m[3], m[4]);
            if (a != null && e != null) { if (!m[4] && m[8] && +m[1] <= 12) { a = mins(m[1], m[2], m[3], m[8]); if (a != null && a >= e && !(e < 60)) a = (a + 720) % 1440; } o.t = a; o.te = Math.ceil(e) % 5 === 4 ? Math.ceil(e) + 1 : Math.ceil(e); if (Math.ceil(e) % 5 === 0) o.te = Math.ceil(e); if (o.te <= o.t) o.te += 1440; o.ap = !!(m[4] || m[8]); cut(m[0]); }
        } else if ((m = /(?<![\d:.,/])(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m?\b\.?)?/.exec(r)) || (m = /(?<![\d:.,/])(\d{1,2})()()\s*([ap])\.?\s?m?\b\.?/.exec(r))) { const t = mins(m[1], m[2], m[3], m[4]); if (t != null) { o.t = t; o.ap = !!m[4]; cut(m[0]); const z = /^\s*(z|utc|gmt|[+-]\d{2}:?\d{2}|[ecmp][sd]t|a[k]?[sd]t)\b/.exec(r.trim() + ' '); if (z) { o.z = /^(z|utc|gmt|[+-]00:?00)$/.test(z[1]); r = r.replace(z[1], ' '); } } }
        else if ((m = /\b(noon|midday|midnight)\b/.exec(r))) { o.t = m[1] === 'midnight' ? 1440 : 720; o.ap = true; cut(m[0]); }
        o.stamp = o.d != null && o.t != null; o.rest = r.replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return o;
    }
    function guessYear(p, w, ctx) { // no year written: the one that fits the weekday, or else the closest to today
        if (ctx.year && w < 0) return ctx.year; const Y = new Date(ctx.today * 864e5).getUTCFullYear(); let best = Y, cost = Infinity;
        for (let y = Y - 6; y <= Y + 1; y++) { const d = dayNum(y, p.mo, p.d); if (d == null) continue; const c = (w >= 0 && dow(d) !== w ? 5000 : 0) + (ctx.year ? Math.abs(y - ctx.year) * 400 : 0) + (d > ctx.today + 60 ? (d - ctx.today) * 2 : Math.abs(d - ctx.today)); if (c < cost) { cost = c; best = y; } }
        return best;
    }
    // Is 3/4/2025 March 4 or April 3? -> {order, sure, seen: an example that could be read both ways}
    function dateOrder(list, today) {
        let month = 0, day = 0, seen = '', dots = 0; const pairs = new Map(), votes = [0, 0], ctx = { order: 'mdy', today };
        for (const s of list) {
            const m = /^\s*(?:([a-z]{3,9})\.?,? +)?(\d{1,2})([/.-])(\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?![\d/.-])/i.exec(s || ''); if (!m) continue; const a = +m[2], b = +m[4]; if (!m[5] && m[3] !== '/') continue;
            if (a > 12 && a < 32 && b <= 12) day++; else if (b > 12 && b < 32 && a <= 12) month++; else if (a <= 12 && b <= 12 && a !== b) {
                if (m[3] === '.') dots++; const y = m[5] ? year(m[5]) : null; if (!seen) seen = m[2] + m[3] + m[4] + (m[5] ? m[3] + m[5] : ''); if (pairs.size < 400) pairs.set(a + '/' + b + '/' + (y || ''), [a, b, y || 2024]);
                if (m[1] && y) { const w = dig(m[1], ctx, { w: -1 }).w; if (w >= 0) { if (dow(dayNum(y, a, b)) === w) votes[0]++; if (dow(dayNum(y, b, a)) === w) votes[1]++; } }
            }
        }
        if (day && !month) return { order: 'dmy', sure: true, seen: '' }; if (month && !day) return { order: 'mdy', sure: true, seen: '' };
        if (votes[0] !== votes[1]) return { order: votes[0] > votes[1] ? 'mdy' : 'dmy', sure: true, seen: '' };
        const P = [...pairs.values()], gap = f => { const n = [...new Set(P.map(f))].sort((x, y) => x - y); return n.length > 1 ? (n[n.length - 1] - n[0]) / (n.length - 1) : 0; };
        const us = gap(p => dayNum(p[2], p[0], p[1])), eu = gap(p => dayNum(p[2], p[1], p[0])); // real files cover days in a row
        return { order: (P.length > 2 && eu < 4 && us > 20) || (dots && dots >= pairs.size) ? 'dmy' : 'mdy', sure: !P.length || (P.length > 2 && us < 4 && eu > 20), seen };
    }
    const number = s => { s = squash(s); if (/^\(\d[\d,]*\)$/.test(s)) return -csv().number(s.slice(1, -1)); return csv().number(s.replace(/ ?(students?|people|swipes?|guests?|portions?|servings?|ea)$/i, '')); };

    // =================================================================
    // Files: bytes -> tables of text cells
    // =================================================================
    // Long jobs are generators that pause now and then, so the page stays alive.
    const finish = gen => { for (;;) { const r = gen.next(); if (r.done) return r.value; } };
    async function gently(gen, tell) {
        const now = () => performance.now(); let t = now();
        for (;;) { const r = gen.next(); if (r.done) return r.value; if (now() - t > 28) { if (tell && tell(r.value || 0) === false) throw new Trouble('Stopped.'); await new Promise(f => setTimeout(f)); t = now(); } }
    }
    const SAVE_AS = 'In Excel, choose File, Save As, and pick "Excel Workbook (.xlsx)" or "CSV". Then add that file here.';
    const has = (b, sig, at) => sig.every((v, i) => b[(at || 0) + i] === v);
    const wide = w => [...w].flatMap(c => [c.charCodeAt(0), 0]);
    function find(b, sig, from) { outer: for (let i = b.indexOf(sig[0], from || 0); i >= 0 && i <= b.length - sig.length; i = b.indexOf(sig[0], i + 1)) { for (let j = 1; j < sig.length; j++) if (b[i + j] !== sig[j]) continue outer; return i; } return -1; }

    // -> [{file, sheet, rows}] (sheet is '' unless a workbook). Throws Trouble with something the person can act on.
    async function open(name, bytes, tell) {
        const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1] || '', no = t => { throw new Trouble(t); };
        if (!b.length) no('This file is empty.');
        if (has(b, [0x25, 0x50, 0x44, 0x46])) no('This is a PDF, which cannot be read as a table. Open the original spreadsheet, or export the report again as Excel or CSV. You can also copy the table and paste it here.');
        if (has(b, [0xD0, 0xCF, 0x11, 0xE0])) no(find(b, wide('EncryptedPackage')) >= 0 ? 'This file has a password. Open it in Excel, choose File, Info, Protect Workbook, Encrypt with Password, and clear the password. Save it and add it again.' : 'This is the old Excel format (.xls). ' + SAVE_AS);
        if (has(b, [0x50, 0x4B, 3, 4]) || has(b, [0x50, 0x4B, 5, 6])) return workbook(name, b, tell);
        if (has(b, [0x89, 0x50, 0x4E, 0x47]) || has(b, [0xFF, 0xD8, 0xFF]) || has(b, [0x47, 0x49, 0x46])) no('This is a picture. A spreadsheet is needed: .xlsx or .csv.');
        const text = decode(b); if (/\u0000/.test(text.slice(0, 4000))) no('This file could not be read. ' + SAVE_AS);
        const start = text.slice(0, 3000); if (/^\s*\{/.test(start) && /"(layout|floors)"/.test(start)) no('This looks like a saved layout. Open it from the File menu instead.');
        if (/^\s*<|<(table|html)\b/i.test(start) && /<(table|html|(\w+:)?Workbook)\b/i.test(start)) return markup(text).map((t, i, L) => ({ file: name, sheet: L.length > 1 ? t.name || 'Table ' + (i + 1) : '', rows: t.rows }));
        if (/^(xls|ods|numbers)$/i.test(ext) && !/[,;\t]/.test(start)) no('This file could not be read. ' + SAVE_AS);
        return [{ file: name, sheet: '', rows: await gently(cells(text), tell) }];
    }
    function decode(b) {
        if (has(b, [0xFF, 0xFE])) return new TextDecoder('utf-16le').decode(b); if (has(b, [0xFE, 0xFF])) return new TextDecoder('utf-16be').decode(b);
        if (b.length > 8 && !b[1] && !b[3] && !b[5] && b[0]) return new TextDecoder('utf-16le').decode(b);
        try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('windows-1252').decode(b); }
    }
    const paste = text => finish(cells(text));
    // text -> rows of trimmed cells. Blank lines are dropped; row.line is the line a spreadsheet would show.
    function* cells(text) {
        text = text.replace(/^\uFEFF/, ''); if (/\r/.test(text)) text = text.replace(/\r\n?/g, '\n'); let forced = /^"?sep=(.)"?\n/i.exec(text); if (forced) { text = text.slice(forced[0].length); forced = forced[1]; }
        const head = text.slice(0, 20000).split('\n').filter(l => l.trim()).slice(0, 40), bare = head.map(l => l.replace(/"[^"]*"/g, '')); let sep = forced || ',', best = 0;
        if (!forced) for (const s of ['\t', ';', ',', '|']) { const n = bare.filter(l => l.includes(s)).length; if (n > best) { best = n; sep = s; } }
        const out = [], push = (row, line) => { if (row.some(c => c !== '')) { row.line = line; out.push(row); } };
        if (!best && !forced && bare.some(l => /\S(\t| {2,})\S/.test(l))) { let n = 0; for (const l of text.split('\n')) push(l.trim().split(/ {2,}/).map(c => c.trim()), ++n + 0); return out; } // columns lined up with spaces
        const S = sep.charCodeAt(0), N = text.length; let i = 0, line = 1, row = [], from = 1;
        while (i <= N) {
            let j = i; while (text.charCodeAt(j) === 32) j++;
            if (text.charCodeAt(j) === 34) { // quoted: look for the closing quote
                let v = '', k = j + 1; for (;;) { let q = text.indexOf('"', k); if (q < 0) { q = text.indexOf('\n', k); if (q < 0) q = N; v += text.slice(k, q); k = q; break; } if (text.charCodeAt(q + 1) === 34) { v += text.slice(k, q + 1); k = q + 2; } else { v += text.slice(k, q); k = q + 1; break; } }
                for (let q = v.indexOf('\n'); q >= 0; q = v.indexOf('\n', q + 1)) line++;
                let e = k; while (e < N) { const c = text.charCodeAt(e); if (c === S || c === 10) break; e++; }
                row.push((v + text.slice(k, e)).trim()); i = e;
            } else { let e = i; while (e < N) { const c = text.charCodeAt(e); if (c === S || c === 10) break; e++; } row.push(e > i ? text.slice(i, e).trim() : ''); i = e; }
            if (i >= N || text.charCodeAt(i) === 10) { push(row, from); row = []; line++; from = line; if (line % 2000 === 0) yield i / N; if (i >= N) break; }
            i++;
        }
        for (const r of out) for (let c = 0; c < r.length; c++) { const v = r[c]; if (v.charCodeAt(0) === 39 && /^'[=+@-]/.test(v)) r[c] = v.slice(1); else if (v.charCodeAt(0) === 61 && /^="[^"]*"$/.test(v)) r[c] = v.slice(2, -1); } // ="0042" and '=text are how other programs protect cells
        return out;
    }
    const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    const unxml = s => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => { if (e[0] !== '#') return ENT[e.toLowerCase()] || m; const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; });
    // Many card systems save a web page or XML and call it .xls. Read as plain text, never put on the page.
    function markup(text) {
        const out = [], xml = /<(\w+:)?Workbook\b/.test(text), T = xml ? /<(?:\w+:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Worksheet>/gi : /<table\b([^>]*)>([\s\S]*?)(?:<\/table>|$)/gi; let m;
        while ((m = T.exec(text))) {
            const rows = []; let line = 0; for (const r of m[2].split(/<(?:\w+:)?(?:tr|Row)\b/i).slice(1)) {
                line++; const row = []; for (const c of r.matchAll(/<(?:\w+:)?(td|th|Cell)\b([^>]*?)(?:\/>|>([\s\S]*?)(?=<(?:\w+:)?(?:td|th|Cell)\b|<\/(?:\w+:)?(?:tr|Row)\b|<\/(?:\w+:)?(?:td|th|Cell)\b|$))/gi)) {
                    const at = /ss:Index="(\d+)"/i.exec(c[2]); if (at) while (row.length < +at[1] - 1 && row.length < 500) row.push('');
                    let v = squash(unxml((c[3] || '').replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')).split('\n').map(squash).join('\u0001')).replace(/ ?\u0001 ?/g, '\n'); const iso = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)/.exec(v); if (iso) v = iso[1] === '1899-12-31' || iso[1] === '1899-12-30' ? iso[2] : iso[2] === '00:00:00' ? iso[1] : iso[1] + ' ' + iso[2]; row.push(v);
                    const span = Math.min(50, +(/colspan\s*=\s*"?(\d+)/i.exec(c[2]) || [])[1] || 1); for (let i = 1; i < span; i++) row.push(number(v) == null ? v : '');
                } if (row.some(Boolean)) { row.line = line; rows.push(row); }
            } if (rows.length) out.push({ name: unxml((/Name="([^"]*)"/.exec(m[1]) || [])[1] || ''), rows });
        } if (!out.length) throw new Trouble('No table was found in this file. ' + SAVE_AS); return out;
    }

    // ---------- .xlsx ----------
    async function inflate(raw, max) {
        if (typeof DecompressionStream === 'undefined') throw new Trouble('This browser is too old to open Excel files. Save the sheet as CSV and add that, or update the browser.');
        const rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = []; let n = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > max) { rd.cancel().catch(() => {}); throw new Trouble('This workbook is too big to open here. Split it into smaller files, or save the sheet as CSV.'); } parts.push(value); }
        const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
    }
    function unzip(b) {
        const v = new DataView(b.buffer, b.byteOffset, b.byteLength), broken = () => new Trouble('This file is damaged or was not fully copied. Save it again and add the new copy.'); let e = b.length - 22; while (e >= 0 && e > b.length - 66000 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0 || v.getUint32(e, true) !== 0x06054b50) throw broken();
        const big = p => v.getUint32(p, true) + v.getUint32(p + 4, true) * 4294967296; let count = v.getUint16(e + 10, true), at = v.getUint32(e + 16, true); if ((at === 0xffffffff || count === 0xffff) && e >= 20 && v.getUint32(e - 20, true) === 0x07064b50) { const z = big(e - 12); count = big(z + 32); at = big(z + 48); }
        const files = new Map(); try {
            for (let i = 0; i < count; i++) {
                if (v.getUint32(at, true) !== 0x02014b50) throw broken(); const nl = v.getUint16(at + 28, true), xl = v.getUint16(at + 30, true), cl = v.getUint16(at + 32, true), f = { flags: v.getUint16(at + 8, true), how: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), full: v.getUint32(at + 24, true), at: v.getUint32(at + 42, true) };
                for (let x = at + 46 + nl; x < at + 46 + nl + xl;) { const id = v.getUint16(x, true), len = v.getUint16(x + 2, true); if (id === 1) { let q = x + 4; if (f.full === 0xffffffff) { f.full = big(q); q += 8; } if (f.size === 0xffffffff) { f.size = big(q); q += 8; } if (f.at === 0xffffffff) f.at = big(q); } x += 4 + len; }
                files.set(new TextDecoder().decode(b.subarray(at + 46, at + 46 + nl)).replace(/^\//, ''), f); at += 46 + nl + xl + cl;
            }
        } catch (err) { throw err instanceof Trouble ? err : broken(); }
        return { names: [...files.keys()], async text(name) {
            const f = files.get(name) || files.get([...files.keys()].find(k => k.toLowerCase() === name.toLowerCase())); if (!f) return ''; if (f.flags & 1) throw new Trouble('This file has a password. Remove the password in Excel, save it and add it again.');
            const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = b.subarray(s, s + f.size); if (f.how && f.how !== 8) throw broken(); let out = raw; if (f.how === 8) try { out = await inflate(raw, 4e8); } catch (err) { throw err instanceof Trouble ? err : broken(); }
            let t = new TextDecoder().decode(out); const px = /<(\w+):(worksheet|workbook|sst|styleSheet)\b/.exec(t.slice(0, 2000)); if (px) t = t.replace(new RegExp(`(</?)${px[1]}:`, 'g'), '$1'); return t;
        } };
    }
    const attr = (s, k) => { const m = new RegExp(`(?:^|\\s)${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(s); return m ? unxml(m[1] != null ? m[1] : m[2]) : ''; };
    // Which cell styles show a date or a time?
    function dateStyles(xml) {
        const custom = new Map(); for (const m of xml.matchAll(/<numFmt\b([^>]*)/g)) custom.set(+attr(m[1], 'numFmtId'), attr(m[1], 'formatCode'));
        const isDate = id => { if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) return true; const c = custom.get(id); if (!c) return false; const p = c.split(';')[0].replace(/"[^"]*"|\\.|_.|\*.|\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, ''); return /[dyhs]|m/i.test(p) && !/[#0?](?![.\d]*s)/.test(p.replace(/s\.0+/gi, 's')); };
        const xfs = (/<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(xml) || [''])[0]; return [...xfs.matchAll(/<xf\b([^>]*)/g)].map(m => isDate(+attr(m[1], 'numFmtId') || 0));
    }
    // Excel counts days from 1900 (or 1904 on old Macs); the fraction is the time of day.
    function serial(v, old) {
        let day = Math.floor(v + 1e-9), sec = Math.round((v - day) * 86400); if (sec >= 86400) { day++; sec = 0; } if (sec < 0) sec = 0; const t = `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)}`; if (v < 0) return String(v);
        if (day < 2) return t; const d = isoDay(day + (old ? 1462 : 0) - 25569 + (!old && day < 60 ? 1 : 0)); return sec ? `${d} ${t}` : d;
    }
    async function workbook(name, b, tell) {
        const zip = unzip(b), any = re => zip.names.find(n => re.test(n)), no = t => { throw new Trouble(t); }, main = any(/(^|\/)workbook\.xml$/i);
        if (!main) no(any(/workbook\.bin$/i) ? 'This is the .xlsb kind of Excel file. ' + SAVE_AS : any(/^word\//) ? 'This is a Word document. Copy the table and paste it here, or save it as a spreadsheet.' : any(/^ppt\//) ? 'This is a PowerPoint file. A spreadsheet is needed: .xlsx or .csv.' : any(/\.iwa$|^Index\.zip$/) ? 'This is a Numbers file. In Numbers, choose File, Export To, Excel. Then add that file here.' : any(/^content\.xml$/) ? 'This is an OpenDocument file (.ods). Choose File, Save As, and pick Excel (.xlsx) or CSV.' : 'This is a zip file. Open it and add the spreadsheets that are inside.');
        const dir = main.replace(/[^/]*$/, ''), book = await zip.text(main), rels = new Map(); for (const m of (await zip.text(dir + '_rels/' + main.slice(dir.length) + '.rels')).matchAll(/<(?:\w+:)?Relationship\b([^>]*)/g)) { const t = attr(m[1], 'Target'); rels.set(attr(m[1], 'Id'), t[0] === '/' ? t.slice(1) : (dir + t).replace(/[^/]+\/\.\.\//g, '')); }
        const old = /<workbookPr\b[^>]*date1904\s*=\s*["'](1|true)/i.test(book), styles = dateStyles(await zip.text(any(/(^|\/)styles\.xml$/i) || '')), strings = [];
        await gently(sharedText(await zip.text(any(/(^|\/)sharedStrings\.xml$/i) || ''), strings), tell);
        let list = [...book.matchAll(/<sheet\b([^>]*)/g)].map(m => ({ name: attr(m[1], 'name'), hidden: /hidden/i.test(attr(m[1], 'state')), path: rels.get(attr(m[1], '\\w+:id')) || '' })).filter(s => /sheet/i.test(s.path) && !/chartsheet/i.test(s.path)); if (list.some(s => !s.hidden)) list = list.filter(s => !s.hidden);
        const out = []; for (let i = 0; i < list.length; i++) { const x = await zip.text(list[i].path), rows = await gently(sheet(x, strings, styles, old), tell && (p => tell((i + p) / list.length))); if (rows.length) out.push({ file: name, sheet: list.length > 1 ? squash(list[i].name) : '', rows }); }
        if (!out.length) no('This workbook has no cells with anything in them.'); return out;
    }
    function* sharedText(x, strings) { for (const m of x.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) { strings.push(rich(m[1] || '')); if (strings.length % 5000 === 0) yield 0.05; } }
    const rich = x => { x = x.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''); let s = ''; for (const m of x.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) s += m[1] || ''; return unxml(s).replace(/_x000D_/g, '').replace(/\r\n?/g, '\n').trim(); };
    const column = r => { let n = 0; for (let i = 0; i < r.length; i++) { const c = r.charCodeAt(i) | 32; if (c < 97 || c > 122) break; n = n * 26 + c - 96; } return n - 1; };
    function* sheet(x, strings, styles, old) {
        const out = [], R = /<row\b([^>]*?)(\/>|>)/g, C = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let m, line = 0;
        while ((m = R.exec(x))) {
            line = +attr(m[1], 'r') || line + 1; if (m[2] === '/>') continue; let end = x.indexOf('</row>', R.lastIndex); if (end < 0) end = x.length; const row = [], part = x.slice(R.lastIndex, end); R.lastIndex = end; C.lastIndex = 0; let c, at = -1;
            while ((c = C.exec(part))) {
                const a = c[1], ref = /(?:^|\s)r="([A-Z]+)/.exec(a); at = ref ? column(ref[1]) : at + 1; if (at > 2000 || c[2] == null) continue; const type = (/(?:^|\s)t="(\w+)"/.exec(a) || [])[1] || 'n'; let v;
                if (type === 'inlineStr') v = rich(c[2]); else { const q = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2]); if (!q) continue; v = unxml(q[1]).trim(); if (type === 's') v = strings[+v] || ''; else if (type === 'e') v = ''; else if (type === 'b') v = v === '1' ? 'TRUE' : 'FALSE'; else if (type === 'd') v = v.replace('T', ' ').replace(/ 00:00:00(\.0+)?$/, ''); else if (type === 'n' && v !== '') { const n = +v; if (isFinite(n)) { const st = /(?:^|\s)s="(\d+)"/.exec(a); v = st && styles[+st[1]] ? serial(n, old) : String(Math.abs(n - Math.round(n)) < 1e-9 ? Math.round(n) : n); } } else v = v.replace(/\r\n?/g, '\n').trim(); }
                while (row.length < at) row.push(''); row[at] = v;
            }
            if (row.some(c => c)) { row.line = line; out.push(row); } if (out.length % 1000 === 0) yield end / x.length;
        }
        // a merged heading belongs to every column or row under it (numbers are not repeated, they would count twice)
        const by = new Map(out.map(r => [r.line, r])), blank = r => { for (let i = 0; i < r.length; i++) if (r[i] == null) r[i] = ''; }; out.forEach(blank);
        for (const g of x.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) { const c0 = column(g[1]), c1 = Math.min(column(g[3]), c0 + 200), r0 = +g[2], r1 = Math.min(+g[4], r0 + 500), v = (by.get(r0) || [])[c0]; if (!v || number(v) != null) continue; for (let r = r0; r <= r1; r++) { const row = by.get(r); if (!row) continue; for (let c = c0; c <= c1; c++) { while (row.length <= c) row.push(''); if (!row[c]) row[c] = v; } } }
        return out;
    }

    // =================================================================
    // Tables: find the header, work out what each column is, drop anything personal
    // =================================================================
    const COUNT = /\b(count|counts|total|totals|number of|no of|# of|qty|quantity|swipes|students|guests|patrons|customers|entries|entrances|visits|visitors|covers|headcount|head count|people|attendance|participation|transactions|scans|taps|volume|meals|in|entered|arrivals)\b/;
    const PLACE = /\b(location|loc|door|entrance|entry|terminal|register|reader|venue|gate|kiosk|turnstile|device|station|site|building|hall|unit|outlet|lane|pos|checkpoint|access point|concept|counter|scanner)\b/;
    const PERSON = /\b(names?|first|last|middle|surname|fname|lname|id|ids|card|cards|iso|badge|banner|uin|emplid|netid|net id|username|user|users|email|e mail|mail|phone|address|birth|birthday|dob|patron|cardholder|customer|holder|person|account|acct|student|guest|member|employee|cashier|operator|attendant|supervisor|pin|ssn|gender|sex|race|ethnicity|major|residence|dorm|room|receipt|sequence|seq|serial|transaction number|transaction no|trans no|trans num|check number|note|notes|comment|comments|remarks)\b/;
    // The plain meaning of a column heading, or null.
    function roleOf(text) {
        const n = norm(text).replace(/\bstudent (center|centre|union|life|commons)\b/g, 'campus $1'); if (!n || n.length > 48) return null; const is = re => re.test(n);
        if (is(/^(menu )?(items?|dish|food|recipe|entree|product|offering)( name| description| desc)?( \d+)?$/)) return 'item';
        if (is(/amount|price|cost|balance|tender|revenue|\btax\b|\bfee\b|dollar|\$|remaining|\bsales\b/)) return 'money';
        if (is(/^(is )?vegan( y n)?$/)) return 'vegan'; if (is(/^(is )?(vegetarian|veggie|veg)( y n)?$/)) return 'vegetarian'; if (is(/^(is |avoiding |made without |no |contains )?(gluten( free| friendly)?|gf)( y n)?$/)) return /contains/.test(n) || n === 'gluten' ? 'hasgluten' : 'gf'; if (is(/^(is )?halal( y n)?$/)) return 'halal';
        if (is(/ingredient/)) return 'ingredients'; if (is(/allergen|allergy|^contains$/)) return 'allergens'; if (is(/\b(diet|dietary|tags?|labels?|icons?|lifestyle)\b/)) return 'tags';
        if (is(/date ?time|time ?stamp|date and time/)) return 'when'; if (is(/^(end|stop|to|until|finish|thru|through)( time)?$|\b(interval|slot|period) end\b/)) return 'end';
        if (is(/\bdate\b|^dt$|^(week ?)?days?$|^day (of|name)|^dow$/)) return 'date'; if (is(/^meal( period| name| type| time)?$|meal period|day ?part|^period( name)?$|^service( period)?$|^session$/)) return 'meal';
        if (is(/\btime\b|\bhours?\b|interval|^start$|^from$|slot/)) return 'time';
        if (is(/portions?|servings?|\bserved\b|\bsold\b|consumed|\bproduced\b|\bprepared\b|\bplanned\b|\bforecast\b/)) return 'served'; if (is(/popularity|^pop$|rating|\brank\b|\bscore\b|\bshare\b|\bweight\b|\bdemand\b/)) return 'pop';
        if (is(/\b(exits?|exited|out|occupancy|cumulative|running|capacity|percent|percentage|rate)\b|%/)) return 'other';
        if (is(/status|result|\bvoid(ed)?\b|denied|declined?|\bvalid\b|approved|accepted|response|outcome|disposition|revers|refund|direction|^in out$|^(transaction |trans |swipe |entry )?type$|reason/)) return 'status';
        if (COUNT.test(n) && !is(/\b(id|card|number|name|time)s?$/)) return 'count'; if (is(/^stations?( name)?$/)) return 'station';
        if (PLACE.test(n) && !is(/\b(student|card|cardholder|patron|customer|guest|person|member|employee)\b/)) return 'door'; if (is(/^(category|section|area|line|platform|menu ?zone)$/)) return 'section'; if (PERSON.test(n)) return 'private'; return null;
    }
    // "Terminal" holds door numbers; "North Entrance" or "Register 2" over numbers holds counts.
    const holdsDoors = c => /^((location|loc|door|entrance|entry|terminal|register|reader|venue|gate|kiosk|turnstile|device|station|unit|outlet|lane|pos|checkpoint|access point|scanner|concept|counter|site|building|hall|id|no|number|name|code|num|#) ?)+$/.test(norm(c.name));
    // What a heading above a column of a grid says: a day, a weekday, a time, a meal or a total. Null if it is just words.
    function headOf(text, ctx) {
        const s = squash(text); if (!s || s.length > 60 || (/^\d+([.,]\d+)?$/.test(s) && !/^20\d{6}$/.test(s))) return null; const w = when(s, ctx), meal = mealOf(s); let rest = norm(w.rest); for (const m of MEALS) if (m[0] === meal) rest = rest.replace(m[1], ' ');
        rest = rest.replace(/\b(meals?|periods?|menu|day|week of|week|count|counts|students?|swipes|date)\b/g, ' ').trim(); if (w.d == null && w.w < 0 && w.t == null && !meal) return TOTAL.test(norm(s)) || /\btotals?$/.test(norm(s)) ? { total: true } : null;
        if (/[\p{L}]/u.test(rest.replace(/\btotals?\b/, ''))) return null; if (/\b(total|average|avg)\b/.test(rest) && w.t == null && !(meal && w.d == null && w.w < 0)) return { total: true }; const o = {}; if (w.d != null) o.d = w.d; if (w.w >= 0) o.w = w.w; if (w.t != null) { o.t = w.t; o.te = w.te; o.ap = w.ap; } if (meal) o.meal = meal; if (w.loose) o.loose = true; return o;
    }
    const kindOf = a => !a ? '' : a.total ? 'total' : a.t != null ? 'time' : a.d != null ? 'date' : a.w >= 0 ? 'day' : a.meal ? 'meal' : '';
    const distinct = r => new Set(r.filter(Boolean)).size;

    function findHeader(rows, ctx) {
        const N = Math.min(rows.length, 40); let hi = -1, best = 1; const kinds = rows.slice(0, N + 2).map(r => r.map(c => c && c.length < 40 ? kindOf(headOf(c, ctx)) : ''));
        for (let i = 0; i < N; i++) {
            const r = rows[i], full = r.filter(Boolean); if (distinct(r) < 2) continue; const next = kinds[i + 1] || [], later = kinds[i + 2] || []; let score = 0, bad = false; const by = {};
            r.forEach((c, k) => { if (!c) return; const kind = kinds[i][k]; if (kind === 'time' || kind === 'date' || kind === 'day' || kind === 'meal') (by[kind] = by[kind] || []).push(k); else if (kind !== 'total' && c.length <= 48 && roleOf(c)) score++; });
            for (const k in by) { const same = by[k].filter(c => next[c] === k || (!next[c] && later[c] === k)).length; if (by[k].length >= 2 && same < by[k].length / 2) score += by[k].length; else if (k === 'time' || k === 'date') bad = true; }
            const nums = r.filter(c => c && number(c) != null).length; if (bad || nums > full.length / 3) continue; if (score > best) { best = score; hi = i; }
        }
        if (hi < 0) { // no known words: the first row of plain words with numbers or times under it
            const words = r => r.filter(Boolean).length > 1 && r.every((c, k) => !c || (number(c) == null && !kindOf(headOf(c, ctx)))); const i = rows.slice(0, N).findIndex(r => distinct(r) > 1);
            if (i >= 0 && words(rows[i]) && rows.slice(i + 1, i + 4).some(r => r.some(c => c && (number(c) != null || kindOf(headOf(c, ctx)) === 'time')))) hi = i;
        }
        return hi;
    }
    // One look at a table, done once per file or sheet. The personal columns are emptied here.
    function prepare(T, env) {
        env = env || {}; const rows = T.rows, today = env.today != null ? env.today : Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5), ctx = { order: 'mdy', today }; T.today = today;
        const W = T.width = Math.min(2000, rows.reduce((m, r) => Math.max(m, r.length), 0)); const hi = findHeader(rows, ctx); let h0 = hi, h1 = hi;
        const kindsOf = r => r.map(c => kindOf(headOf(c, ctx))), heady = r => { const f = r.map((c, i) => [c, i]).filter(q => q[0]), k = kindsOf(r); return f.length && f.every(([c, i]) => (k[i] && k[i] !== 'total') || (i < 3 && (roleOf(c) || number(c) == null))) && f.some(([, i]) => k[i] && k[i] !== 'total'); };
        if (hi >= 0) {
            if (hi > 0 && distinct(rows[hi - 1]) > 1 && heady(rows[hi - 1]) && !rows[hi - 1].some(c => kindOf(headOf(c, ctx)) === 'time')) h0--;
            else if (hi > 0 && distinct(rows[hi - 1]) > 1 && kindsOf(rows[hi]).filter(k => k === 'date' || k === 'day').length > 1 && rows[hi - 1].every(c => !c || number(c) == null)) h0--;
            const below = rows[hi + 1], K = kindsOf(rows[hi]).filter(k => k === 'date' || k === 'day' || k === 'meal').length;
            if (below && K > 1 && !below.some(c => number(c) != null && !/^20\d{6}$/.test(c))) { const k = kindsOf(below); if (!k.includes('time') && ((heady(below) && k.filter(q => q === 'date' || q === 'day' || q === 'meal').length > 1) || (below.filter(Boolean).length > 2 && roleOf(below.find(Boolean)) && new Set(below.filter(Boolean)).size < below.filter(Boolean).length))) h1++; }
        }
        T.h0 = h0; T.h1 = h1; T.body = hi >= 0 ? h1 + 1 : 0;
        // what the lines above the header, the sheet name and the file name say about the date and the meal
        const above = rows.slice(0, Math.max(0, h0)).flatMap(r => [...new Set(r.filter(Boolean))]), hint = T.hint = { d: null, meal: null, year: null, sample: above.some(t => /made[ -]up/i.test(t)) };
        for (const t of [T.sheet, ...above, String(T.file || '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ')]) {
            if (!t || t.length > 200 || /print|generated|created|exported|run (on|date)|as of|updated/i.test(t)) continue; const w = when(t.replace(/\b(\d{1,2})[-.](\d{1,2})[-.](\d{4})\b/, '$1/$2/$3'), ctx); if (hint.d == null && w.d != null && !w.loose) hint.d = w.d; if (!hint.meal) hint.meal = mealOf(t); const y = /\b(20[0-3]\d)\b/.exec(t); if (!hint.year && y) hint.year = +y[1];
        }
        const B = rows.length - T.body, step = Math.max(1, Math.floor(B / 300)), sample = []; for (let i = T.body; i < rows.length; i += step) sample.push(rows[i]); const main = rows[hi] || [];
        T.cols = Array.from({ length: W }, (_, i) => {
            const heads = []; for (let r = h0; r >= 0 && r <= h1; r++) { let v = rows[r][i] || ''; if (!v && r < h1) for (let k = i; k >= 0 && !v; k--) v = rows[r][k] || ''; if (v && !heads.includes(v)) heads.push(v); }
            const name = squash(main[i] || heads[0] || ''), role = heads.map(roleOf).find(Boolean) || null; return { i, heads, name: name || 'Column ' + (i + 1), named: !!name, role, p: profile(sample, i, ctx) };
        });
        // is this a menu, a list of people coming in, or a table of numbers?
        const C = T.cols, role = r => C.find(c => c.role === r), timed = C.some(c => c.p.time > 0.5) || C.filter(c => c.heads.some(t => kindOf(headOf(t, ctx)) === 'time')).length > 1, across = C.filter(c => c.heads.some(t => ['date', 'day', 'meal'].includes(kindOf(headOf(t, ctx)))));
        const wordy = c => c.p.fill > 0 && c.p.num < 0.3 && c.p.time < 0.3 && c.p.date < 0.3, mostly = L => L.filter(c => c.p.fill).filter(wordy).length > L.filter(c => c.p.fill).length / 2, itemName = !timed && !role('item') && role('station') && C.find(c => /^(name|description|entree)$/.test(norm(c.name)));
        if (itemName) itemName.role = 'item'; T.kind = role('item') && (!timed || role('station')) && !C.some(c => c.p.time > 0.5 && c.p.odd) ? 'menu' : timed ? 'attendance' : across.length > 1 && mostly(across) ? 'menu' : across.length ? 'attendance' : role('station') && C.filter(wordy).length > 1 && !role('count') ? 'menu' : (role('date') || role('meal')) && C.some(c => c.p.num > 0.5 && !c.role?.match(/private|money/)) ? 'attendance' : C.filter(wordy).length > 1 ? 'menu' : 'attendance'; if (T.kind === 'menu' && hi < 0 && W < 2) T.kind = 'attendance';
        // privacy: empty every column that is about a person
        for (const c of C) {
            const p = c.p; if (T.kind === 'menu') { if (!p.email && (c.role !== 'private' || /^(notes?|comments?|remarks)$/.test(norm(c.name))) && !(c.role === 'private' && /name|description/.test(norm(c.name)) && !/first|last|student|customer|patron/.test(norm(c.name)))) { if (c.role === 'private') c.role = null; continue; } if (c.role === 'private' && !p.email && c.name && /^(name|menu name|dish name)$/.test(norm(c.name))) { c.role = 'item'; continue; } }
            else if (c.role === 'private' && p.num > 0.8 && /\b(student|guest|patron|customer|member|employee)$/.test(norm(c.name)) && p.max < 5000 && !p.long) { c.role = 'count'; continue; }
            const known = c.role && c.role !== 'private' && c.role !== 'other', attrs = c.heads.some(t => headOf(t, ctx)); if (c.role === 'private' || p.email || (known ? false : p.person || p.long || (!attrs && p.many && p.num < 0.5 && p.time < 0.5 && p.date < 0.5))) c.priv = true; else if (known && c.role === 'door' && (p.person || p.many)) c.priv = p.person && !p.placey; // a "location" column full of names
        }
        const drop = C.filter(c => c.priv).map(c => c.i); if (drop.length) for (let r = T.body; r < rows.length; r++) for (const i of drop) if (rows[r][i]) rows[r][i] = '';
        for (const c of C) if (c.priv) { c.p = { fill: 0, num: 0, time: 0, date: 0, day: 0, words: [] }; if (!c.named) c.name = 'Column ' + (c.i + 1); } rows.splice(0, Math.max(0, h0)).length; T.h1 -= Math.max(0, h0); T.body -= Math.max(0, h0); T.h0 = hi >= 0 ? 0 : -1; T.main = hi >= 0 ? hi - Math.max(0, h0) : -1; T.private = C.filter(c => c.priv && c.named).map(c => c.name); T.hidden = drop.length; T.ready = true; return T;
    }
    const PLACEY = /\b(door|entrance|entry|register|terminal|reader|gate|kiosk|main|north|south|east|west|commons|hall|cafe|dining|lobby|side|front|back|court|center|floor)\b/i;
    function profile(sample, i, ctx) {
        let fill = 0, num = 0, time = 0, date = 0, day = 0, money = 0, pct = 0, max = 0, email = 0, person = 0, long = 0, frac = 0, odd = 0, int = 0, meal = 0, placey = 0; const seen = new Map();
        for (const r of sample) {
            const c = r[i]; if (!c) continue; fill++; if (seen.size < 400) seen.set(c, (seen.get(c) || 0) + 1); const n = number(c);
            if (/^[-(]?\s*(?:[$\u20ac\u00a3]|USD)/i.test(c)) money++; if (/%$/.test(c)) pct++; else if (n != null) { num++; max = Math.max(max, Math.abs(n)); if (n % 1 === 0) int++; if (n > 0 && n < 1) frac++; if (/^[\d*xX-]*\d{5,}$/.test(c)) long++; }
            else if (/\S@\S+\.\w/.test(c)) email++; else { const w = c.length < 60 ? when(c, ctx) : null; if (w && w.t != null && !/\p{L}{3,}/u.test(w.rest)) { time++; if (w.t % 5) odd++; } if (w && w.d != null && !/\p{L}{3,}/u.test(w.rest)) date++; else if (w && w.w >= 0 && !w.rest) day++; if (mealOf(c)) meal++; if (!w || (w.t == null && w.d == null && w.w < 0)) { if (PLACEY.test(c)) placey++; else if (/^[\p{Lu}][\p{L}'.-]+,? [\p{Lu}][\p{L}'.-]*( [\p{Lu}][\p{L}'.-]*)?$/u.test(c)) person++; if (/^[xX*]{2,}[-\d*]*\d{2,}$/.test(c)) long++; } }
        }
        const f = Math.max(1, fill), D = seen.size; return { fill: fill / Math.max(1, sample.length), num: num / f, time: time / f, date: date / f, day: day / f, meal: meal / f, money: money / f > 0.5, pct: pct / f > 0.5, max, int: int === num, frac: num && frac === num, odd: odd / f > 0.4, email: email / f > 0.3, person: person / f > 0.6 && D > 2 && D > f * 0.3, long: long / f > 0.6 && D > Math.min(20, f * 0.3), many: D > 20 && D > f * 0.4, placey: placey / f > 0.5, D, words: D <= 40 ? [...seen.keys()] : [] };
    }
    // Columns that look the same can share one set of answers.
    const shapeKey = T => T.kind + '|' + (T.h0 < 0 ? T.width : T.cols.map(c => c.role || (c.heads.some(t => headOf(t, { order: 'mdy', today: T.today })) ? '#' : norm(c.name))).join().replace(/(#,?)+/g, '#'));

    // Cell -> date and time, for one column. Remembers what it has seen, since cells repeat a lot.
    function reader(col, ctx) {
        const p = col.p, memo = new Map(), timey = /time|hour|start|from|slot|interval/.test(norm(col.name)) || col.role === 'time' || col.role === 'end'; let f = s => when(s, ctx);
        if (p.num > 0.6) {
            const none = { d: null, w: -1, t: null, te: null, rest: '' };
            if (p.max > 30000 && p.max < 80000) f = s => { const n = number(s); return n == null ? when(s, ctx) : when(serial(n), ctx); }; else if (p.max > 19000000 && p.max < 21000000) f = s => when(s, ctx);
            else if (timey && p.frac) f = s => { const n = number(s); return n == null ? when(s, ctx) : { ...none, t: Math.round(n * 1440) }; }; else if (timey && p.int && p.max <= 24) f = s => { const n = number(s); return n == null ? when(s, ctx) : { ...none, t: n * 60 }; };
            else if (timey && p.int && p.max < 2400) f = s => { const n = number(s); return n == null ? when(s, ctx) : { ...none, t: mins(Math.floor(n / 100), n % 100) }; };
        }
        return s => { let v = memo.get(s); if (!v) { v = f(s); if (memo.size < 30000) memo.set(s, v); } return v; };
    }
    const timeable = c => c.p.time > 0.5 || (c.p.num > 0.6 && (c.role === 'time' || c.role === 'when' || c.role === 'end') && (c.p.frac || (c.p.int && c.p.max < 2400) || (c.p.max > 30000 && c.p.max < 80000)));
    const dateable = c => c.p.date > 0.5 || c.p.day > 0.5 || c.p.date + c.p.day > 0.6 || (c.p.num > 0.6 && (c.role === 'date' || c.role === 'when') && ((c.p.max > 30000 && c.p.max < 80000) || (c.p.max > 19000000 && c.p.max < 21000000)));
    // Shared by attendance and menus: how dates are written, and what each heading means.
    function dates(T, pick, dateCol) {
        const words = T.cols.flatMap(c => c.heads); if (dateCol >= 0) { let last = ''; for (let r = T.body; r < T.rows.length; r++) { const v = T.rows[r][dateCol]; if (v && v !== last) { words.push(v); last = v; } } }
        const o = dateOrder(words, T.today), ctx = { order: pick.order || o.order, today: T.today, year: T.hint.year }; return { ctx, unsure: !o.sure && !!o.seen, seen: o.seen, heads: T.cols.map(c => { const a = {}; for (const t of c.heads) Object.assign(a, headOf(t, ctx)); return kindOf(a) ? a : null; }) };
    }
    const BAD = /\b(void(ed)?|denied|deny|declined?|refused|revers(ed|al)|reject(ed)?|invalid|fail(ed|ure)?|refund(ed)?|cancel(l?ed)?|error|expired|no meals|not (valid|allowed|approved|accepted)|insufficient|inactive|exit(ed)?|out|deleted)\b/;
    const isYes = v => /^(y|yes|true|t|1|x|\u2713|\u2714|checked)$/i.test(squash(v)), isNo = v => /^(n|no|false|f|0|none|-|)$/i.test(squash(v));
    const badRow = c => { const n = norm(c.name), good = /\b(valid|approved|accepted)\b/.test(n), flag = /void|denied|declin|revers|refund|cancel/.test(n); return v => { if (!v) return false; if (good && isNo(v)) return true; if (flag && !/status|type/.test(n)) return isYes(v) || (!isNo(v) && BAD.test(norm(v))); return BAD.test(norm(v)); }; };
    const label = (c, v) => { v = squash(v).slice(0, 60); return /^\d+$/.test(v) ? `${c.role === 'door' && c.named && norm(c.name).length < 20 ? c.name.replace(/\s*(id|no\.?|number|#)$/i, '') : 'Door'} ${v}` : v; };

    // =================================================================
    // Attendance -> counts per 5 minutes per door per day
    // =================================================================
    // pick: {date, time, count, door, meal} are column numbers (-1 = none). count can also be 'rows' (each row is
    // one student), 'doors' (one column per door) or 'grid'. Also order, day (undated files), clock ('asis'|'pm'), zone ('asis'|'local').
    function* attendance(T, pick, env) {
        pick = pick || {}; env = env || {}; const C = T.cols, open = C.filter(c => !c.priv), fail = error => ({ kind: 'attendance', error, cols: options(), used: {}, days: new Map(), total: 0, private: T.private, hidden: T.hidden });
        const options = () => ({ time: open.filter(timeable).map(brief), date: open.filter(dateable).map(brief), num: open.filter(c => c.p.num > 0.5 && !c.p.money).map(brief), door: open.filter(c => c.p.D && c.p.D <= 60 && !timeable(c) && !dateable(c) && (c.p.num < 0.5 || (c.role === 'door' && holdsDoors(c)))).map(brief), meal: open.filter(c => c.p.D && c.p.D <= 20 && (c.role === 'meal' || c.p.meal > 0.5)).map(brief) });
        const brief = c => ({ i: c.i, name: c.name }), choose = (k, auto) => pick[k] != null ? pick[k] : auto ? auto.i : -1, byRole = (L, ...rs) => { for (const r of rs) { const c = L.find(q => q.role === r); if (c) return c; } return L[0]; };
        if (T.rows.length <= T.body) return fail('There are no rows under the headings.');
        const times = open.filter(timeable), days = open.filter(dateable), tc = choose('time', byRole(times.filter(c => c.role !== 'end'), 'when', 'time', 'date') || times[0]), dated = days.filter(c => c.p.date > 0.5 || c.p.num > 0.6), dc = choose('date', dated.find(c => c.i === tc) || byRole(dated.length ? dated : days, 'date', 'when'));
        const D = dates(T, pick, dc), end = times.find(c => c.role === 'end' && c.i !== tc), H = D.heads.map((a, i) => C[i].priv || i === tc || i === dc ? null : a), numeric = c => (c.p.num > 0.5 || !c.p.fill) && !c.p.money && !c.p.pct;
        const grid = open.filter(c => H[c.i] && !H[c.i].total && kindOf(H[c.i]) && numeric(c) && c.i !== tc && c.i !== dc && c.role !== 'count' ), looksId = c => c.role === 'private' || c.role === 'money' || c.role === 'other' || c.role === 'status' || c.role === 'served' || (c.role === 'door' && holdsDoors(c)) || c.p.max > 20000 || c.p.long;
        const nums = open.filter(c => c.p.num > 0.5 && numeric(c) && c.i !== tc && c.i !== dc && !(end && c === end) && !looksId(c) && !grid.includes(c)), isTotal = c => TOTAL.test(norm(c.name)) || /\btotals?$/.test(norm(c.name)), counts = nums.filter(c => c.role === 'count'), odd = tc >= 0 && C[tc].p.odd;
        const entr = (env.entrances || []).map(e => norm(e.name)), doorish = nums.filter(c => (c.role === 'door' && !holdsDoors(c)) || (c.named && (PLACEY.test(c.name) || entr.includes(norm(c.name))))), plain = nums.filter(c => c.named && !isTotal(c) && c.role !== 'count');
        let mode = pick.count; if (mode == null) mode = grid.length > 1 || (grid.length && !counts.length) ? 'grid' : doorish.length > 1 && !counts.some(c => !isTotal(c)) ? 'doors' : counts.length ? (nums.length > 2 && counts.find(isTotal) || counts.find(c => !isTotal(c)) || counts[0]).i : plain.length > 1 && !odd ? 'doors' : nums.length && !odd ? nums[0].i : tc >= 0 ? 'rows' : null;
        if (mode === null) return fail(open.some(c => c.p.pct) ? 'This file has percentages but no number of students. Add a column with counts.' : 'No times or numbers of students were found. A simple file has two columns, a time and a number, like this: 11:15 AM, 42');
        if (mode === 'rows' && tc < 0) return fail('One row per student only works when there is a column with times.');
        const used = new Set([tc, dc, end ? end.i : -1]), doorCols = open.filter(c => !used.has(c.i) && c.i !== mode && c.p.D && c.p.D <= 60 && (c.p.num < 0.5 || (c.role === 'door' && holdsDoors(c)))), auto = doorCols.filter(c => c.role === 'door' || c.role === 'station' || (c.p.placey && !c.role)).sort((a, b) => (b.p.D > 1) - (a.p.D > 1) || (a.role === 'door' ? 0 : 1) - (b.role === 'door' ? 0 : 1))[0];
        const oc = choose('door', auto && !(mode === 'doors' && nums.includes(auto)) ? auto : null), mc = choose('meal', open.find(c => c.i !== oc && c.role === 'meal' && !used.has(c.i) && (c.p.meal > 0.3 || /period|part/.test(norm(c.name))) && c.p.D <= 20) || open.find(c => !c.role && c.p.meal > 0.7)), bads = open.filter(c => c.role === 'status' || (!c.role && c.p.num < 0.5 && c.p.D <= 15 && c.p.words.some(w => /^(void(ed)?|denied|declined|approved|refund(ed)?)$/i.test(w)) && c.i !== oc && c.i !== mc)).map(c => ({ i: c.i, bad: badRow(c) }));
        const V = mode === 'grid' ? grid.map(c => ({ i: c.i, a: H[c.i], door: c.heads.filter(t => !headOf(t, D.ctx) && !roleOf(t)?.match(/count|date|time/)).map(squash)[0] || '' })) : mode === 'doors' ? nums.filter(c => !isTotal(c)).map(c => ({ i: c.i, a: null, door: squash(c.name) })) : mode === 'rows' ? [{ i: -1, a: null, door: '' }] : [{ i: +mode, a: H[mode] && !H[mode].total ? H[mode] : null, door: '' }];
        if (!V.length) return fail('No columns with numbers of students were found.');

        // ---- one pass over the rows ----
        const rows = T.rows, n0 = rows.length * V.length, cap = Math.min(n0, 5e6), aD = new Float64Array(cap), aT = new Float64Array(cap), aE = new Float64Array(cap), aN = new Float64Array(cap), aO = new Int32Array(cap), aM = new Int32Array(cap), aL = new Int32Array(cap); let k = 0;
        const doors = [], doorAt = new Map(), door = v => { let i = doorAt.get(v); if (i == null) { doorAt.set(v, i = doors.length); doors.push(v); } return i; }, meals = [], mealAt = new Map(), meal = v => { if (!v) return -1; let i = mealAt.get(v); if (i == null) { mealAt.set(v, i = meals.length); meals.push(v); } return i; };
        const readT = tc >= 0 ? reader(C[tc], D.ctx) : null, readD = dc >= 0 ? dc === tc ? readT : reader(C[dc], D.ctx) : null, readE = end ? reader(end, D.ctx) : null, skip = { totals: 0, voided: 0, zero: 0, unread: 0, lines: [], why: '' }, ctxDoor = oc >= 0 ? null : '';
        const headRow = T.main >= 0 ? rows[T.main].join('\u0001') : null; let sd = NaN, sw = -1, sMeal = '', sDoor = '', ap = false, z = 0, stamps = 0, loose = false, lastDoor = ''; const miss = (r, why) => { skip.unread++; if (skip.lines.length < 3) { skip.lines.push(r.line); skip.why = skip.why || why; } };
        const mealName = v => { const m = mealOf(v); if (m) return m; v = squash(v); return v && number(v) == null && v.length <= 30 ? v[0].toUpperCase() + v.slice(1).toLowerCase() : ''; }, mealMemo = new Map();
        for (let r = T.body; r < rows.length; r++) {
            if ((r & 1023) === 0) yield r / rows.length; const row = rows[r]; let filled = 0, first = '', total = false; for (let i = 0; i < row.length; i++) { const c = row[i]; if (!c) continue; if (!filled) first = c; else if (first !== c && filled === 1) filled = 2; if (!filled) filled = 1; if (!total && c.length < 40 && /tot|sum|av/i.test(c) && TOTAL.test(norm(c))) total = true; }
            if (!filled) continue; if (total) { skip.totals++; continue; }
            if (filled === 1 && T.width > 1) { // a line by itself: a day, a meal or a door for the rows below
                const a = headOf(first, D.ctx); if (a && a.t == null && !a.total) { if (a.d != null) sd = a.d; if (a.w >= 0) sw = a.w; if (a.meal) sMeal = a.meal; continue; } const m = /^(?:location|door|entrance|terminal|register|reader|venue|gate)\s*(?::|#|-)\s*(.+)$/i.exec(first); if (m || (PLACEY.test(first) && number(first) == null && first.length < 50 && !when(first, D.ctx).t)) { sDoor = squash(m ? m[1] : first).slice(0, 60); continue; } if (mode === 'rows' && readT && readT(first).t == null) { skip.unread++; continue; }
            }
            if (headRow && row[T.cols[0].i] === rows[T.main][0] && row.join('\u0001') === headRow) continue; let off = false; for (const b of bads) if (b.bad(row[b.i])) off = true;
            let d = sd, w = sw, t = null, te = null; if (readD) { const c = row[dc]; if (c) { const q = readD(c); if (q.d != null || q.w >= 0) { d = q.d == null ? NaN : q.d; w = q.w; sd = d; sw = w; if (q.loose) loose = true; } } }
            if (readT) { const q = readT(row[tc] || ''); t = q.t; te = q.te; if (q.ap) ap = true; if (q.z) z++; if (q.stamp) stamps++; if (q.d != null && dc < 0) d = q.d; if (t == null) { if (off) { skip.voided++; continue; } miss(row, 'the time was missing or unclear'); continue; } } if (readE && t != null) { const q = readE(row[end.i] || ''); if (q.t != null) { te = q.t <= t ? q.t + 1440 : q.t; if (te % 5 === 4) te++; if (te - t > 240) te = null; } }
            const o = oc >= 0 ? label(C[oc], row[oc] || '') || sDoor : sDoor; let me = -1; if (mc >= 0) { const v = row[mc] || ''; let m = mealMemo.get(v); if (m == null) mealMemo.set(v, m = mealName(v)); me = meal(m || sMeal); } else if (sMeal) me = meal(sMeal);
            let got = mode === 'rows'; for (const q of V) {
                let n = 1; if (q.i >= 0) { const c = row[q.i]; if (!c || /^[-\u2013\u2014.*]+$|^(n\/?a|closed)$/i.test(c)) { if (V.length > 1 || c) { got = true; } continue; } n = number(c); if (n == null) continue; got = true; if (n === 0) { skip.zero++; continue; } if (n < 0 && !(odd || stamps)) { continue; } }
                if (off) { skip.voided++; if (n < 0 && k < cap) { /* the reversal takes back an earlier swipe */ } else continue; }
                if (k >= cap) break; const a = q.a; aD[k] = a && a.d != null ? a.d : d; let ww = a && a.w >= 0 && a.d == null ? a.w : w; if (a && a.d == null && a.w >= 0) aD[k] = NaN; if (isNaN(aD[k])) aD[k] = ww >= 0 ? -1 - ww : NaN; const tt = a && a.t != null ? a.t : t; if (a && a.ap) ap = true;
                aT[k] = tt == null ? -1 : tt; const ee = a && a.t != null ? a.te : te; aE[k] = ee == null ? -1 : ee; aN[k] = n; aO[k] = door(q.door && o ? `${o}, ${q.door}` : q.door || o); aM[k] = a && a.meal ? meal(a.meal) : me; aL[k] = row.line || r + 1; k++;
            } if (!got) miss(row, mode === 'rows' ? 'it was unclear' : 'the number was missing');
        }
        if (!k) return fail('No rows with a number of students were found. Check the columns below.');

        // ---- clock questions, answered for the whole file at once ----
        const hasT = aT[0] >= 0, notes = []; let zone = null, clockHow = null;
        if (hasT && z > k / 2) { // written in universal time: convert if that gives sensible opening hours
            const night = f => { let c = 0; for (let i = 0; i < k; i += Math.ceil(k / 3000)) { const m = f(i); if (m >= 60 && m < 330) c++; } return c; }, local = i => { const e = new Date((aD[i] * 1440 + aT[i]) * 6e4); return e.getHours() * 60 + e.getMinutes(); }; zone = pick.zone || (night(local) <= night(i => aT[i]) ? 'local' : 'asis');
            if (zone === 'local') for (let i = 0; i < k; i++) if (aD[i] >= 0) { const e = new Date((aD[i] * 1440 + aT[i]) * 6e4); aD[i] = Math.round(Date.UTC(e.getFullYear(), e.getMonth(), e.getDate()) / 864e5); aT[i] = e.getHours() * 60 + e.getMinutes() + e.getSeconds() / 60; }
        }
        if (hasT && !ap) { // 11:15, 12:00, 1:15 with no AM or PM
            let top = 0, small = 0, noon = 0; for (let i = 0; i < k; i++) { const t = aT[i]; if (t > top) top = t; if (t >= 60 && t < 420) small++; if (t >= 600 && t < 780) noon++; }
            if (top < 780 && small && noon) { clockHow = pick.clock || 'pm'; if (clockHow === 'pm') { let pm = false, last = NaN; for (let i = 0; i < k; i++) { if (aD[i] !== last) { pm = false; last = aD[i]; } const t = aT[i]; if (t >= 60 && t < 420) { aT[i] += 720; if (aE[i] >= 0) aE[i] += 720; pm = true; } else if (t >= 720) { pm = pm || false; if (aE[i] >= 0 && aE[i] < t) aE[i] += 720; } else if (t >= 600) pm = false; else if (pm && t >= 420) { aT[i] += 720; if (aE[i] >= 0) aE[i] += 720; } } } }
        }
        // counts after midnight belong to the evening before. Files write that evening's date or the next one: see which
        let carry = 0; if (hasT) {
            let asc = 0, desc = 0, business = 0, calendar = 0; const axis = []; if (mode === 'grid' && V[0].a.t != null) for (const q of V) axis.push([0, q.a.t]); else { let last = -1; for (let i = 0; i < k; i++) if (V.length === 1 || aL[i] !== last) { axis.push([aD[i], aT[i]]); last = aL[i]; if (axis.length > 3e5) break; } }
            for (let i = 1; i < axis.length; i++) if (axis[i][0] === axis[i - 1][0] && axis[i][1] >= DAWN && axis[i - 1][1] >= DAWN) { if (axis[i][1] > axis[i - 1][1]) asc++; else if (axis[i][1] < axis[i - 1][1]) desc++; }
            for (let i = 0; i < axis.length; i++) if (axis[i][1] < DAWN) { const p = axis[i - 1], q = axis[i + 1], late = e => e && Object.is(e[0], axis[i][0]) && e[1] >= 1080, day = e => e && Object.is(e[0], axis[i][0]) && e[1] >= DAWN && e[1] < 1080; if (asc >= desc) { if (late(p)) business++; else if (day(q)) calendar++; } else { if (late(q)) business++; else if (day(p)) calendar++; } }
            const cal = stamps > k / 2 || business <= calendar; for (let i = 0; i < k; i++) if (aT[i] < DAWN) { carry++; aT[i] += 1440; if (aE[i] >= 0) aE[i] += 1440; if (cal) { if (aD[i] >= 0) aD[i]--; else if (!isNaN(aD[i])) { const w = -1 - aD[i]; aD[i] = -1 - (w + 6) % 7; } } }
        }
        // how far apart the times are
        let step = 0; if (hasT && mode !== 'rows') { const u = new Set(); for (let i = 0; i < k && u.size < 1441; i++) u.add(Math.round(aT[i])); const s = [...u].sort((a, b) => a - b); if (s.length > 1) { let g = 0; const gaps = new Map(); for (let i = 1; i < s.length; i++) { const q = s[i] - s[i - 1]; let a = g, b = q; while (b) [a, b] = [b, a % b]; g = a; gaps.set(q, (gaps.get(q) || 0) + 1); } step = g >= 5 ? g : [...gaps].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]; if (step < 5 || (odd && g < 5)) step = 0; if (step > 120) step = 60; } if (tc >= 0 && /\bend(ing)?\b/.test(norm(C[tc].name)) && step) for (let i = 0; i < k; i++) if (aE[i] < 0) aT[i] -= step; }
        // files without dates
        let undated = '', fixed = pick.day ? dayOf(pick.day) : null; const monday = fixed != null ? fixed : pick.day === '' ? null : T.hint.d; let asked = null;
        for (let i = 0; i < k; i++) { if (isNaN(aD[i])) { undated = undated || 'day'; if (monday != null) { aD[i] = monday; asked = monday; } } else if (aD[i] < 0) { undated = 'week'; if (monday != null) { const w = -1 - aD[i]; aD[i] = monday + ((w - dow(monday)) % 7 + 7) % 7; asked = monday; } } }

        // ---- into 5-minute slots ----
        const out = new Map(), cuts = new Map(); let total = 0, first = Infinity, last = 0, wide = 0; const key = v => isNaN(v) ? 'any' : v < 0 ? 'dow:' + (-1 - v) : isoDay(v);
        const names = new Map(); for (let i = 0; i < k; i++) {
            if ((i & 8191) === 0) yield 1; const dk = names.get(aD[i]) || (names.set(aD[i], key(aD[i])), key(aD[i])); let day = out.get(dk); if (!day) out.set(dk, day = { step, doors: {}, meals: {}, totals: {} }); const n = aN[i], nm = doors[aO[i]]; total += n;
            if (aT[i] < 0) { const m = aM[i] >= 0 ? meals[aM[i]] : 'All day', q = day.totals[m] = day.totals[m] || {}; q[nm] = (q[nm] || 0) + n; continue; }
            let b = Object.prototype.hasOwnProperty.call(day.doors, nm) ? day.doors[nm] : null; if (!b) Object.defineProperty(day.doors, nm, { value: b = new Float64Array(SLOTS), enumerable: true, configurable: true, writable: true }); const t = aT[i], e = aE[i] > t ? Math.min(aE[i], t + 240) : t + step; if (t < first) first = t; if (e > last) last = e; if (e - t > wide) wide = e - t; spread(b, t, e, n);
            if (aM[i] >= 0) { let c = cuts.get(dk); if (!c) cuts.set(dk, c = {}); const m = meals[aM[i]]; const h = c[m] || (c[m] = new Float64Array(SLOTS)); h[slot(t)] += Math.max(0, n); }
        }
        if (wide > step) step = wide; for (const [dk, day] of out) { day.step = hasT ? Math.min(120, step) : 0; for (const o of Object.keys(day.doors)) { const b = day.doors[o]; let neg = 0; for (let i = 0; i < SLOTS; i++) { b[i] += neg; neg = 0; if (b[i] < 0) { neg = b[i]; b[i] = 0; } } if (!b.some(v => v > 0)) delete day.doors[o]; } if (cuts.has(dk)) day.meals = windows(cuts.get(dk)); if (T.hint.sample) day.sample = true; }
        for (const [dk, day] of out) if (!Object.keys(day.doors).length && !Object.keys(day.totals).length) out.delete(dk); if (carry) notes.push('Counts after midnight go with the evening before.');
        const eg = []; for (let i = 0; i < k && eg.length < 4; i += Math.max(1, i && i < 3 ? 1 : 1)) eg.push({ day: key(aD[i]), t: aT[i], door: doors[aO[i]], meal: aM[i] >= 0 ? meals[aM[i]] : '', n: aN[i] });
        return { kind: 'attendance', shape: !hasT ? 'totals' : mode === 'rows' ? 'swipes' : mode === 'grid' || mode === 'doors' ? 'grid' : step ? 'slots' : 'swipes', days: out, total: Math.round(total), first, last, step, rows: rows.length - T.body, skip, notes, doors: doors.filter(Boolean), hasDoor: doors.some(Boolean), private: T.private, hidden: T.hidden,
            order: D.ctx.order, unsure: D.unsure, seen: D.seen, loose, undated, asked: asked == null ? '' : isoDay(asked), clock: clockHow, zone, sample: T.hint.sample, eg, cols: { ...options(), across: grid.length > 0, wide: nums.length > 1 }, used: { time: tc, date: dc, count: mode, door: oc, meal: mc } };
    }
    const slot = m => Math.max(0, Math.min(SLOTS - 1, Math.floor((m - DAWN) / SLOT)));
    // Share n over the slots between two times in whole students, keeping the total exact.
    function spread(b, from, to, n) {
        const a = (from - DAWN) / SLOT, z = Math.min(SLOTS, (to - DAWN) / SLOT); if (z - a <= 1.001) { b[slot(from)] += n; return; }
        let put = 0; for (let i = Math.floor(a); i < z; i++) { const upTo = i + 1 >= z ? n : Math.round(n * (Math.min(z, i + 1) - a) / (z - a)); b[Math.max(0, i)] += upTo - put; put = upTo; }
    }
    // Where each meal starts and ends, so that every student falls in exactly one meal.
    function windows(hist) {
        const q = (h, p) => { let s = 0; for (const v of h) s += v; let a = 0; for (let i = 0; i < SLOTS; i++) { a += h[i]; if (a >= s * p && a > 0) return i; } return SLOTS - 1; }, L = Object.entries(hist).map(([m, h]) => ({ m, a: q(h, 0.02), mid: q(h, 0.5), z: q(h, 0.98), lo: h.findIndex(v => v > 0), hi: SLOTS - 1 - [...h].reverse().findIndex(v => v > 0) })).sort((x, y) => x.mid - y.mid), o = {};
        L.forEach((e, i) => { const p = L[i - 1], n = L[i + 1], cut = (x, y) => x.z < y.a ? Math.max(x.z + 1, Math.min(y.a, y.lo > x.z ? y.lo : y.a)) : Math.round((x.z + y.a) / 2); o[e.m] = [p ? cut(p, e) : Math.min(e.lo, e.a), n ? cut(e, n) : Math.max(e.hi, e.z) + 1]; if (o[e.m][1] <= o[e.m][0]) o[e.m][1] = o[e.m][0] + 1; }); return o;
    }

    // =================================================================
    // Menus
    // =================================================================
    const SKIP_ITEM = /^(closed|n\/?a|none|tbd|no service|not available|menu varies|see above|same|-+|\.+|x|\d+)$/i;
    const MEATY = /\b(beef|steak|brisket|burgers?|hamburgers?|cheeseburgers?|pork|bacon|ham|sausages?|pepperoni|salami|prosciutto|chorizo|andouille|chicken|turkey|duck|lamb|gyro|veal|meats?|meatballs?|meatloaf|wings?|ribs?|hot ?dogs?|bratwurst|carnitas|barbacoa|pastrami|fish|salmon|tuna|cod|tilapia|catfish|trout|shrimp|crab|crawfish|lobster|oysters?|clams?|mussels?|seafood|anchov(y|ies)|gumbo|jambalaya|bolognese|carbonara|gelatin|lard|bone broth|(chicken|beef) (stock|broth)|blt|reuben)\b/, FAKE = /\b(plant[- ]based|meatless|meat free|beyond|impossible|veggie|vegan|vegetarian|black bean|garden|tofu|mock|faux|soy)\b/;
    const DAIRY = /\b(milk|dairy|cheese|cheddar|mozzarella|parmesan|feta|butter|cream|creamy|yogurt|whey|casein|eggs?|honey|mayo|mayonnaise|custard|alfredo|ranch|caprese|quesadillas?|omelets?|frittata)\b/;
    const PLAIN = /\b(fruit|salad bar|garden salad|side salad|rice|quinoa|broccoli|carrots?|green beans|beans|lentils?|hummus|falafel|tofu|tempeh|edamame|potato(es)?|fries|corn|peas|asparagus|spinach|kale|zucchini|squash|cauliflower|mushrooms?|vegetables?|veggies|veggie|roasted veg|avocado|oatmeal|granola|bagels?|toast|cereal|pancakes?|waffles?|muffins?|cookies?|brownies?|cake|pie|sorbet|ice cream|soft serve|yogurt|cheese pizza|mac and cheese|macaroni and cheese|grilled cheese|marinara|pesto|caprese|margherita|omelets?|eggs?|juice|soda|coffee|tea|lemonade|water|fountain drinks?|bread|rolls?|biscuits?|tortilla chips|guacamole|salsa)\b/;
    // Only what the file says. veg/gf/halal stay null when it does not say.
    function dietOf(o, codes) {
        const name = norm(o.name), tags = squash(o.tags), low = ' ' + norm(tags).replace(/\bnon (vegan|vegetarian|veg|halal|gf|gluten)\b/g, 'not$1') + ' ', caps = new Set((tags.match(/\b[A-Za-z]{1,3}\b/g) || []).map(s => s.toUpperCase())), al = norm(o.allergens), ing = norm(o.ingredients); let veg = null, gf = null, halal = null, clash = false;
        const contains = (/\bcontains?\b(.*)$/.exec(low) || [])[1] || '', labels = low.replace(/\bcontains?\b.*$/, ' ');
        if (/\bvegan\b/.test(labels) || caps.has('VGN') || caps.has('VN') || caps.has('VE') || (caps.has('VG') && codes.VG !== 'vegetarian') || (caps.has('V') && codes.V === 'vegan')) veg = 'vegan';
        else if (/\b(vegetarian|veggie|veg)\b/.test(labels) || caps.has('VGT') || caps.has('VEG') || (caps.has('VG') && codes.VG === 'vegetarian') || caps.has('V')) veg = 'vegetarian'; else if (/\b(meat|beef|pork|chicken|poultry|fish|seafood|notvegetarian|notveg)\b/.test(labels)) veg = 'meat';
        if (/\b(gluten free|free of gluten|no gluten|without gluten|avoiding gluten|gluten friendly|gluten sensitive|gluten conscious|glutenfree|wheat free)\b/.test(labels) || caps.has('GF') || caps.has('AG')) gf = true; else if (/\bnot(gf|gluten)\b/.test(low) || /\b(gluten|wheat|barley|rye)\b/.test(contains)) gf = false; if (/\bhalal\b/.test(labels)) halal = true; else if (/\bnothalal\b/.test(low)) halal = false;
        const not = w => new RegExp(`\\b(not|non|no)[ -]*${w}\\b`).test(name); if (!veg && !not('vegan') && /\bvegan\b/.test(name)) veg = 'vegan'; else if (!veg && !not('vegetarian') && /\bvegetarian\b/.test(name)) veg = 'vegetarian'; if (gf == null && !not('(gf|gluten free)') && /\b(gf|gluten free|avoiding gluten)\b/.test(name)) gf = true; if (halal == null && /\bhalal\b/.test(name) && !/\bhalal style\b/.test(name)) halal = !not('halal');
        const f = o.flags || {}; if (f.vegan != null && isYes(f.vegan)) veg = 'vegan'; else if (veg !== 'vegan' && f.vegetarian != null && isYes(f.vegetarian)) veg = 'vegetarian'; else if (!veg && f.vegetarian != null && /^(n|no|false|0)$/i.test(f.vegetarian)) veg = 'meat'; if (f.gf) gf = isYes(f.gf) ? true : isNo(f.gf) ? false : gf; if (f.hasgluten) gf = isYes(f.hasgluten) ? false : gf; if (f.halal) halal = isYes(f.halal) ? true : isNo(f.halal) ? false : halal;
        const all = `${al} ${contains} ${ing}`.trim(); if (all) { // allergens and ingredients can rule things out, never in
            const inside = all.replace(/\b(coconut|almond|oat|soy|rice|cashew) (milk|cream|yogurt|butter)\b|\b(peanut|cocoa|almond|cashew|shea) butter\b|\beggplant\b|\b(vegan|vegetable|plant based) \w+\b|\bmay contain\b.*$|\bcream of tartar\b/g, ' '); if (/\b(gluten|wheat|barley|rye|malt|semolina)\b/.test(inside) || (/\bflour\b/.test(inside) && !/\b(rice|corn|almond|chickpea|tapioca) flour\b/.test(inside))) { if (gf) clash = true; gf = false; }
            if (MEATY.test(inside) || /\b(fish|shellfish|crustacean|mollus[ck]s?)\b/.test(inside)) { if (veg && veg !== 'meat') clash = true; veg = 'meat'; } else if (DAIRY.test(inside) && veg === 'vegan') { clash = true; veg = 'vegetarian'; }
        } return { veg, gf, halal, clash };
    }
    // A careful guess for the items the file says nothing about. When in doubt, it is not offered to vegetarians.
    const guessVeg = name => { const n = norm(name); if (/\b(veggie|meatless|plant based|vegetarian)\b/.test(n) && !/\b(with|and) (chicken|beef|turkey|bacon|ham|sausage|shrimp)\b/.test(n)) return 'vegetarian'; if (MEATY.test(n) && !FAKE.test(n)) return 'meat'; return PLAIN.test(n) && !MEATY.test(n) && !/\b(soup|stew|stuffing|dirty rice|gravy|casserole|special)\b/.test(n) ? 'vegetarian' : 'meat'; };

    // pick: {date, meal, station, item, served, tags} column numbers, order, day, V, VG, split
    function* menu(T, pick, env) {
        pick = pick || {}; env = env || {}; const C = T.cols, open = C.filter(c => !c.priv), brief = c => ({ i: c.i, name: c.name }), wordy = c => c.p.fill && c.p.num < 0.5 && c.p.time < 0.5, fail = error => ({ kind: 'menu', error, items: [], cols: opts(), used: {}, private: T.private, hidden: T.hidden }), role = r => open.find(c => c.role === r), choose = (k, auto) => pick[k] != null ? pick[k] : auto ? auto.i : -1;
        const opts = () => ({ date: open.filter(dateable).map(brief), text: open.filter(wordy).map(brief), num: open.filter(c => c.p.num > 0.5).map(brief), meal: open.filter(c => c.p.meal > 0.4 || c.role === 'meal').map(brief) }); if (T.rows.length <= T.body) return fail('There are no rows under the headings.');
        const dated = open.filter(dateable), dc = choose('date', dated.find(c => c.p.date > 0.5 && c.role === 'date') || dated.find(c => c.p.date > 0.5 || c.p.num > 0.5) || dated[0]), D = dates(T, pick, dc), mc = choose('meal', open.find(c => c.role === 'meal') || open.find(c => !D.heads[c.i] && c.p.meal > 0.6 && !['item', 'station'].includes(c.role)));
        const across = open.filter(c => c.i !== dc && c.i !== mc && D.heads[c.i] && !D.heads[c.i].total && !c.role && (wordy(c) || !c.p.fill)), items = open.filter(c => c.role === 'item' && c.i !== dc && c.i !== mc), bare = T.h0 < 0, extra = ['tags', 'allergens', 'ingredients', 'vegan', 'vegetarian', 'gf', 'hasgluten', 'halal'], X = {}; for (const r of extra) { const c = open.filter(q => q.role === r); if (c.length) X[r] = c.map(q => q.i); }
        let grid = pick.item == null && across.length > 1 && !items.length ? 'days' : null; const free = open.filter(c => wordy(c) && c.i !== dc && c.i !== mc && !extra.includes(c.role) && !across.includes(c) && c.role !== 'status');
        let sc = choose('station', role('station') || role('section') || role('door') || (grid ? free.find(c => c.i < across[0].i) : bare ? free[0] : null)); if (!grid && pick.item == null && !items.length && !bare) { const f = free.filter(c => c.i !== sc); if (sc < 0 && f.length > 1 && (dc >= 0 || mc >= 0)) grid = 'stations'; }
        let ic = grid ? [] : pick.item != null ? [pick.item] : items.length ? items.map(c => c.i) : free.filter(c => c.i !== sc).slice(0, 1).map(c => c.i); if (items.length > 1 && pick.item == null) { const exact = items.filter(c => !/\d$/.test(norm(c.name))); if (exact.length) ic = [(exact.find(c => /item|dish|recipe|food/.test(norm(c.name))) || exact[0]).i]; } if (bare && !grid && open.length > 2 && !X.tags) { const t = free.filter(c => c.i !== sc && !ic.includes(c.i))[0]; if (t) X.tags = [t.i]; }
        const servedCols = open.filter(c => c.role === 'served' || (c.role === 'count' && c.p.num > 0.5)), rank = c => ['served', 'sold', 'consumed', 'actual', 'portion', 'count', 'qty', 'quantity', 'produced', 'prepared'].findIndex(w => norm(c.name).includes(w)), vc = grid ? -1 : choose('served', servedCols.filter(c => c.p.num > 0.5 && !/planned|forecast/.test(norm(c.name))).sort((a, b) => (rank(a) + 100) % 100 - (rank(b) + 100) % 100)[0]), pc = grid ? -1 : (role('pop') || (bare && open.find(c => c.p.num > 0.5 && c.i !== dc)) || { i: -1 }).i;
        const V = grid === 'days' ? across.map(c => ({ i: c.i, a: D.heads[c.i], st: squash(c.heads.find(t => !headOf(t, D.ctx)) || '') })) : grid ? free.map(c => ({ i: c.i, a: null, st: squash(c.name) })) : ic.map(i => ({ i, a: null, st: '' })); if (!V.length) return fail('No column with menu items was found. Pick it below, or use columns for the station and the item.');

        // several items in one cell?
        const inside = []; for (let r = T.body; r < T.rows.length && inside.length < 400; r++) for (const v of V) { const c = T.rows[r][v.i]; if (c) inside.push(c.replace(/\([^)]*\)/g, '')); } const share = re => inside.filter(c => re.test(c)).length / Math.max(1, inside.length);
        const split = pick.split || (share(/\n/) > 0.02 ? 'lines' : share(/[;\u2022|]/) > 0.1 ? 'marks' : grid && share(/,/) > 0.4 ? 'commas' : 'none'), cut = c => (split === 'lines' ? c.split(/\n|\u2022|;/) : split === 'marks' ? c.split(/[;\u2022|\n]/) : split === 'commas' ? c.split(/[,\n;](?![^(]*\))/) : [c.replace(/\n/g, ' ')]);
        const mealName = v => { v = squash(v); const m = mealOf(v); return m || (v && v.length <= 30 && number(v) == null ? v[0].toUpperCase() + v.slice(1) : ''); }, readD = dc >= 0 ? reader(C[dc], D.ctx) : null, codes = { V: pick.V || 'vegetarian', VG: pick.VG || 'vegan' }, seen = { V: false, VG: false }, skip = { totals: 0, unread: 0, lines: [] }, out = []; let sd = null, sw = -1, sMeal = '', sSt = '', heading = ''; const headRow = T.main >= 0 ? T.rows[T.main].join('\u0001') : null, GENERIC = /^(entrees?|sides?|starch|vegetables?|veg|soups?|desserts?|options?|choices?|items?|mains?|protein|special|feature)( \d+)?$/i;
        for (let r = T.body; r < T.rows.length; r++) {
            if ((r & 511) === 0) yield r / T.rows.length; const row = T.rows[r], uniq = [...new Set(row.filter(Boolean))]; if (!uniq.length || (headRow && row.join('\u0001') === headRow)) continue; if (uniq.some(c => TOTAL.test(norm(c)) && c.length < 30)) { skip.totals++; continue; }
            if (uniq.length === 1 && T.width > 1) { const a = headOf(uniq[0], D.ctx); if (a && a.t == null && !a.total) { if (a.d != null) sd = a.d; if (a.w >= 0) sw = a.w; if (a.meal) { sMeal = a.meal; sSt = heading = ''; } continue; } const at = row.findIndex(Boolean); if (!V.some(v => v.i === at) || row.filter(Boolean).length > 1 || (!grid && sc < 0)) { if (uniq[0].length < 60 && (sc < 0 || at === sc || at === 0)) { heading = sSt = squash(uniq[0]); } continue; } }
            if (readD) { const q = readD(row[dc] || ''); if (q.d != null || q.w >= 0) { if (q.d !== sd || q.w !== sw) sSt = heading; sd = q.d; sw = q.w; } } const mv = mc >= 0 ? mealName(row[mc] || '') : ''; if (mv) { if (mv !== sMeal) sSt = heading; sMeal = mv; } if (sc >= 0 && row[sc]) sSt = heading && GENERIC.test(row[sc]) ? heading : squash(row[sc]).slice(0, 80); let any = false;
            for (const v of V) {
                const c = row[v.i]; if (!c) continue; any = true; for (let name of cut(c)) {
                    name = squash(name).replace(/^[\u2022*\u00b7-]+\s*|^\d+[.)]\s+/g, '').replace(/\(?\b\d+ ?(k?cals?|calories)\b\.?\)?/i, '').trim(); if (!name || SKIP_ITEM.test(name)) continue; const own = []; name = name.replace(/\s*[([{]([^)\]}]*)[)\]}]/g, (m, t) => { if (/^\s*((v|vg|vgn|ve|gf|ag|h|n|df|vegan|vegetarian|halal|gluten[- ]free|avoiding gluten|dairy[- ]free|contains [^)]*)[\s,;/&+|]*)+$/i.test(t)) { own.push(t); return ''; } return m; }).replace(/(?:[\s,;/-]+(V|VG|VGN|GF|VE))+$/, m => { own.push(m); return ''; }).trim(); if (!name) continue;
                    const get = k => (X[k] || []).map(i => row[i]).filter(Boolean).join(', '), tags = [get('tags'), ...own].filter(Boolean).join(', '); for (const w of ['V', 'VG']) if (new RegExp(`(^|[^A-Za-z])${w}([^A-Za-z]|$)`).test(tags)) seen[w] = true;
                    const flags = {}; for (const k of ['vegan', 'vegetarian', 'gf', 'hasgluten', 'halal']) if (X[k]) flags[k] = get(k) || null; const a = v.a, d = a && a.d != null ? a.d : a && a.w >= 0 ? null : sd, w = a && a.w >= 0 ? a.w : sw, st = (v.st && sSt && v.st !== sSt ? (grid === 'days' ? sSt : v.st) : v.st || sSt);
                    out.push({ d, w, meal: (a && a.meal) || sMeal || T.hint.meal || '', station: st, name: name.slice(0, 80), ...dietOf({ name, tags: tags.replace(/(^|[^A-Za-z])H([^A-Za-z]|$)/, '$1halal$2'), allergens: get('allergens'), ingredients: get('ingredients'), flags }, codes), served: vc >= 0 ? number(row[vc] || '') : null, pop: pc >= 0 ? popWord(row[pc]) : null });
                }
            } if (!any) { skip.unread++; if (skip.lines.length < 3) skip.lines.push(row.line); }
        } if (!out.length) return fail('No menu items were found. Check the columns below.');
        let undated = '', asked = null; const base = pick.day ? dayOf(pick.day) : pick.day === '' ? null : T.hint.d; for (const o of out) { if (o.d != null) o.day = isoDay(o.d); else if (o.w >= 0) { undated = 'week'; o.day = base != null ? isoDay(base + ((o.w - dow(base)) % 7 + 7) % 7) : 'dow:' + o.w; if (base != null) asked = base; } else { undated = undated || 'day'; o.day = base != null ? isoDay(base) : 'any'; if (base != null) asked = base; } delete o.d; delete o.w; }
        const top = Math.max(0, ...out.map(o => o.pop || 0)); if (top > 5) for (const o of out) if (o.pop != null) o.pop = Math.max(1, Math.round(o.pop / top * 5)); // a 0-100 or 1-10 scale
        return { kind: 'menu', shape: grid ? 'grid' : 'list', items: out, days: new Set(out.map(o => o.day)), meals: [...new Set(out.map(o => o.meal))], stations: [...new Set(out.map(o => o.station))], skip, order: D.ctx.order, unsure: D.unsure, seen: D.seen, undated, asked: asked == null ? '' : isoDay(asked), codes: seen, V: codes.V, VG: codes.VG, split, private: T.private, hidden: T.hidden, sample: T.hint.sample, cols: { ...opts(), across: across.length > 1 }, used: { date: dc, meal: mc, station: sc, item: grid ? 'grid' : ic[0], served: vc } };
    }
    const popWord = v => { v = squash(v); if (!v) return null; if (/^(very )?(high|popular)/i.test(v)) return 5; if (/^(med|average|normal)/i.test(v)) return 3; if (/^low|^unpopular/i.test(v)) return 1; const n = number(v.replace(/%$/, '')); return n == null || n < 0 ? null : n; };
    const analyse = (T, pick, env) => { if (!T.ready) prepare(T, env); return (pick && pick.kind || T.kind) === 'menu' ? menu(T, pick, env) : attendance(T, pick, env); };
    const read = (T, pick, env) => finish(analyse(T, pick, env));

    // Station names: the simple matcher first, then by shared words. -> list of station ids (all of a kind, such as "Ice Cream" at both ends)
    function matchStation(name, stations) {
        const one = csv().match(name, stations); if (one) return [one.id]; const words = s => norm(s.replace(/\(.*?\)/g, ' ')).replace(/\b(station|counter|the|bar|line|and|section|concept|area)\b/g, ' ').split(/\s+/).filter(Boolean).map(w => w.replace(/(ed|ing|es|s)$/, '')), a = words(name); if (!a.length) return [];
        const syn = { beverage: 'drink', bev: 'drink', wok: 'stirfry', stir: 'stirfry', fry: 'stirfry', deli: 'craft', sandwich: 'craft', soup: 'simmer', pizza: 'hearth', oven: 'hearth', allergen: 'truebalance', simpl: 'truebalance', true: 'truebalance', balance: 'truebalance', italian: 'pasta', rotisserie: 'carv' }, map = L => new Set(L.map(w => syn[w] || w)), A = map(a);
        const S = stations.map(s => { const full = norm(s.name).split(' ').map(w => w.replace(/(ed|ing|es|s)$/, '')), B = map(words(s.name)), E = map(full); let hit = 0; for (const w of A) if (B.has(w)) hit += 1; else if (E.has(w)) hit += 0.6; return { s, v: hit / Math.max(A.size, 1) }; }).filter(e => e.v >= 0.5).sort((x, y) => y.v - x.v); if (!S.length) return []; const best = S.filter(e => e.v > S[0].v - 0.05); if (best.length === 1) return [best[0].s.id];
        const root = s => norm(s.name).replace(/\b(north|south|east|west|left|right|\d+|first floor|second floor)\b/g, ' ').replace(/\s+/g, ' ').trim(); return new Set(best.map(e => root(e.s))).size === 1 ? best.map(e => e.s.id) : [];
    }

    // =================================================================
    // The library: what has been imported, kept in the browser
    // =================================================================
    const pack = b => { let a = 0, z = SLOTS; while (a < z && !b[a]) a++; while (z > a && !b[z - 1]) z--; return a.toString(36) + ':' + Array.from(b.subarray ? b.subarray(a, z) : b.slice(a, z), v => { v = Math.round(v); return v ? v.toString(36) : ''; }).join(); };
    const unpack = s => { const b = new Float64Array(SLOTS), [a, l] = String(s).split(':'), at = parseInt(a, 36) || 0; if (l) l.split(',').forEach((v, i) => { if (v && at + i < SLOTS) { const n = parseInt(v, 36); if (n > 0) b[at + i] = Math.min(n, 1e5); } }); return b; };
    const plain = () => Object.create(null), sum = b => { let s = 0; for (let i = 0; i < b.length; i++) s += b[i]; return s; }, goodDay = k => k === 'any' || /^dow:[0-6]$/.test(k) || dayOf(k) != null;
    const SLASH = '\u001f', itemKey = o => [o.name, o.veg || '', o.gf == null ? '' : +o.gf, o.halal == null ? '' : +o.halal, o.clash ? 1 : ''].join(SLASH), itemOf = k => { const p = k.split(SLASH); return { name: p[0], veg: p[1] || null, gf: p[2] === '' ? null : p[2] === '1', halal: p[3] === '' ? null : p[3] === '1', clash: p[4] === '1' }; };
    const doorTotals = d => Object.fromEntries(Object.entries(d.doors).map(([k, b]) => [k, sum(b)])), dayTotal = d => Object.values(d.doors).reduce((a, b) => a + sum(b), 0) || Object.values(d.totals).reduce((a, t) => a + Object.values(t).reduce((x, y) => x + y, 0), 0);
    const all = d => { const b = new Float64Array(SLOTS); for (const o of Object.values(d.doors)) for (let i = 0; i < SLOTS; i++) b[i] += o[i]; return b; }, range = b => { let a = 0, z = SLOTS; while (a < z && !b[a]) a++; while (z > a && !b[z - 1]) z--; return [a, z]; };
    const copyDay = d => ({ step: d.step, doors: Object.assign(plain(), Object.fromEntries(Object.entries(d.doors).map(([k, b]) => [k, b.slice()]))), meals: { ...d.meals }, totals: JSON.parse(JSON.stringify(d.totals)), ...(d.sample ? { sample: true } : {}) });
    // How a newly read day relates to one that is already there: 'apart', 'same' or 'differ'.
    function compare(e, n) {
        const t = JSON.stringify(e.totals) === JSON.stringify(n.totals); if (!Object.keys(e.doors).length || !Object.keys(n.doors).length) return Object.keys(e.totals).length && Object.keys(n.totals).length ? (t ? 'same' : Object.keys(n.totals).some(m => e.totals[m]) ? 'differ' : 'apart') : 'apart';
        const rel = (x, y) => { const [a, b] = range(x), [c, d] = range(y), lo = Math.max(a, c), hi = Math.min(b, d); if (lo >= hi) return 'apart'; let both = 0, off = 0; for (let i = lo; i < hi; i++) { if (x[i] || y[i]) both++; if (Math.abs(x[i] - y[i]) > 0.5) off++; } if (off <= 1 && both - off >= Math.min(6, both) - (off ? 1 : 0) && (both > 2 || (b - a <= hi - lo || d - c <= hi - lo)) && (!off || both > 12)) return 'same'; return hi - lo <= 1 && b - a > 6 && d - c > 6 ? 'apart' : 'differ'; };
        const E = Object.keys(e.doors), N = Object.keys(n.doors), shared = N.filter(k => e.doors[k]); if (shared.length) { const r = shared.map(k => rel(e.doors[k], n.doors[k])); return r.includes('differ') ? 'differ' : r.includes('same') ? 'same' : 'apart'; }
        const r = rel(all(e), all(n)); return r === 'differ' && !E.includes('') && !N.includes('') ? 'doors' : r; // other doors of the same day: they add up
    }
    function mergeDay(e, n, how) { // how: 'add', 'same' or 'replace'
        const o = copyDay(e); o.step = Math.max(e.step || 0, n.step || 0); if (n.sample && !e.sample) delete o.sample;
        if (how === 'same') { if (!Object.keys(n.doors).some(k => o.doors[k])) return Object.keys(n.doors).length > Object.keys(o.doors).length ? copyDay(n) : o; for (const k in n.doors) { const b = o.doors[k]; if (!b) o.doors[k] = n.doors[k].slice(); else for (let i = 0; i < SLOTS; i++) b[i] = Math.max(b[i], n.doors[k][i]); } Object.assign(o.totals, JSON.parse(JSON.stringify(n.totals))); }
        else { if (how === 'replace') { const [a, z] = range(all(n)); for (const k in o.doors) { o.doors[k].fill(0, a, z); if (!sum(o.doors[k])) delete o.doors[k]; } }
            for (const k in n.doors) { const b = o.doors[k]; if (!b) o.doors[k] = n.doors[k].slice(); else for (let i = 0; i < SLOTS; i++) b[i] += n.doors[k][i]; } for (const m in n.totals) { if (how === 'replace' || !o.totals[m]) o.totals[m] = { ...n.totals[m] }; else for (const k in n.totals[m]) o.totals[m][k] = (o.totals[m][k] || 0) + n.totals[m][k]; } }
        for (const m in n.meals) o.meals[m] = o.meals[m] && how !== 'replace' ? [Math.min(o.meals[m][0], n.meals[m][0]), Math.max(o.meals[m][1], n.meals[m][1])] : n.meals[m].slice(); return o;
    }
    // Several files picked together. -> {days, notes, clash: days where two files give different numbers}
    function together(list, how) {
        const days = new Map(), notes = []; let clash = 0; const same = new Set(), withDay = L => { const m = new Map(); for (const q of L) for (const k of q.res.days.keys()) m.set(k, [...(m.get(k) || []), q]); return m; };
        const rename = new Set(); for (const [k, L] of withDay(list)) for (let i = 1; i < L.length; i++) for (let j = 0; j < i; j++) if (!L[i].res.hasDoor && !L[j].res.hasDoor && compare(L[j].res.days.get(k), L[i].res.days.get(k)) === 'differ') { rename.add(L[i]); rename.add(L[j]); } // one file per door, most likely
        for (const q of list) for (const [k, d0] of q.res.days) { let d = d0; if (rename.has(q) && how !== 'replace') { d = copyDay(d0); if (d.doors['']) { d.doors[q.name] = d.doors['']; delete d.doors['']; } } const e = days.get(k); if (!e) { days.set(k, copyDay(d)); continue; } const c = compare(e, d); if (c === 'same') same.add(q.name); if (c === 'differ' || rename.has(q)) clash++; days.set(k, mergeDay(e, d, c === 'same' ? 'same' : c === 'differ' && how === 'replace' ? 'replace' : 'add')); }
        return { days, same: [...same], renamed: [...rename].map(q => q.name), clash, notes };
    }

    class Library {
        constructor(store) { this.store = store; this.clear(); this.trouble = ''; }
        clear() { this.days = new Map(); this.menus = new Map(); this.doors = plain(); this.stations = plain(); this.fixes = plain(); }
        get empty() { return !this.days.size && !this.menus.size; }
        toJSON() { // short keys: a year of days has to fit in the browser's small store
            const items = [], at = new Map(), days = {}, menus = {}; for (const [k, d] of this.days) days[k] = { s: d.step, d: Object.fromEntries(Object.entries(d.doors).map(([o, b]) => [o, pack(b)])), ...(Object.keys(d.meals).length ? { m: d.meals } : {}), ...(Object.keys(d.totals).length ? { t: d.totals } : {}), ...(d.sample ? { x: 1 } : {}) };
            for (const [k, M] of this.menus) { const o = menus[k] = { x: M.sample ? 1 : 0, m: {} }; for (const m in M.meals) { o.m[m] = {}; for (const s in M.meals[m]) o.m[m][s] = M.meals[m][s].map(i => { const key = itemKey(i); let n = at.get(key); if (n == null) { at.set(key, n = items.length); items.push(key); } return i.served != null ? [n, i.served] : i.pop != null ? [n, null, i.pop] : [n]; }); } }
            return { v: 1, days, items, menus, doors: this.doors, stations: this.stations, fixes: this.fixes };
        }
        fromJSON(o) { // anything odd in the store is left out rather than trusted
            this.clear(); if (!o || typeof o !== 'object' || o.v !== 1) return this; const O = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {}, num = v => typeof v === 'number' && isFinite(v) && v >= 0;
            for (const [k, d] of Object.entries(O(o.days))) if (goodDay(k)) { const day = { step: num(d.s) ? d.s : 0, doors: plain(), meals: {}, totals: {} }; for (const [n, s] of Object.entries(O(d.d))) if (typeof s === 'string') day.doors[n] = unpack(s); for (const [m, w] of Object.entries(O(d.m))) if (Array.isArray(w) && num(w[0]) && num(w[1])) day.meals[m] = [w[0], w[1]]; for (const [m, t] of Object.entries(O(d.t))) { const q = {}; for (const n in O(t)) if (num(t[n])) q[n] = t[n]; day.totals[m] = q; } if (d.x) day.sample = true; this.days.set(k, day); }
            const items = Array.isArray(o.items) ? o.items.map(s => itemOf(String(s))) : []; for (const [k, M] of Object.entries(O(o.menus))) if (goodDay(k)) { const e = { meals: plain() }; if (M.x) e.sample = true; for (const [m, S] of Object.entries(O(M.m))) { e.meals[m] = plain(); for (const [s, L] of Object.entries(O(S))) if (Array.isArray(L)) e.meals[m][s] = L.filter(q => Array.isArray(q) && items[q[0]]).map(q => ({ ...items[q[0]], served: num(q[1]) ? q[1] : null, pop: num(q[2]) ? q[2] : null })); } this.menus.set(k, e); }
            for (const [k, v] of Object.entries(O(o.doors))) if (v === 0 || typeof v === 'string') this.doors[k] = v; for (const [k, v] of Object.entries(O(o.stations))) if (Array.isArray(v)) this.stations[k] = v.filter(x => typeof x === 'string'); for (const [k, v] of Object.entries(O(o.fixes))) if (v && ['vegan', 'vegetarian', 'meat'].includes(v.veg)) this.fixes[k] = { veg: v.veg, gf: !!v.gf, halal: !!v.halal }; return this;
        }
        load() { try { this.fromJSON(JSON.parse(this.store.getItem(Library.KEY) || 'null')); } catch (e) { this.clear(); } return this; }
        save() { // -> true, or false with this.trouble set. What was read stays usable for this visit either way.
            this.trouble = ''; try { if (this.empty && !Object.keys(this.doors).length && !Object.keys(this.stations).length && !Object.keys(this.fixes).length) { this.store.removeItem(Library.KEY); return true; } const t = JSON.stringify(this.toJSON()); if (t.length > 2.2e6) throw Object.assign(new Error('big'), { name: 'QuotaExceededError' }); this.store.setItem(Library.KEY, t); return true; }
            catch (e) { this.trouble = /quota/i.test(e && e.name || '') ? 'The browser has no room to keep all of this. You can use it now, but it will be gone when you close the page. Remove some days, or download the data to keep it.' : 'This browser does not let the page keep your data. You can use it now, but it will be gone when you close the page.'; return false; }
        }
        // days: Map from together(). how: 'replace' | 'add' for days that are already saved with other numbers
        plan(days) { const o = { fresh: 0, same: 0, differ: 0, more: 0, old: 0, now: 0, sum: 0, usual: 'replace' }; for (const [k, d] of days) { const e = this.days.get(k); if (!e || (e.sample && !d.sample)) { o.fresh++; continue; } const c = compare(e, d); if (c === 'same') o.same++; else if (c === 'apart') o.more++; else { o.differ++; if (c === 'doors') o.usual = 'add'; o.old += dayTotal(e); o.now += dayTotal(mergeDay(e, d, 'replace')); o.sum += dayTotal(mergeDay(e, d, 'add')); } } return o; }
        dropSamples() { let n = 0; for (const M of [this.days, this.menus]) for (const [k, d] of M) if (d.sample) { M.delete(k); n++; } return n; }
        addDays(days, how) { let gone = 0; if ([...days.values()].some(d => !d.sample)) gone = this.dropSamples(); for (const [k, d] of days) { const e = this.days.get(k); if (!e) { this.days.set(k, copyDay(d)); continue; } const c = compare(e, d); this.days.set(k, mergeDay(e, d, c === 'same' ? 'same' : c === 'apart' ? 'add' : how || 'replace')); } return gone; }
        addMenus(items, sample) { // a station's menu for a day and meal is replaced, so the same file twice changes nothing
            let gone = 0; if (!sample) gone = this.dropSamples(); const groups = new Map(); for (const i of items) { const g = [i.day, i.meal, i.station].join(SLASH); let L = groups.get(g); if (!L) groups.set(g, L = new Map()); const e = L.get(norm(i.name)); if (e) { if (i.served) e.served = (e.served || 0) + (e.served === i.served && e.dup !== false ? 0 : i.served); } else L.set(norm(i.name), { name: i.name, veg: i.veg, gf: i.gf, halal: i.halal, clash: i.clash, served: i.served, pop: i.pop }); }
            for (const [g, L] of groups) { const [day, meal, st] = g.split(SLASH); let e = this.menus.get(day); if (!e) this.menus.set(day, e = { meals: plain() }); if (sample) e.sample = true; (e.meals[meal] = e.meals[meal] || plain())[st] = [...L.values()]; } return gone;
        }
        remove(k) { this.days.delete(k); this.menus.delete(k); }
        // ---------- questions about what is saved ----------
        dates() { return [...this.days.keys()].filter(k => !this.tail(k)).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); }
        tail(k) { const d = this.days.get(k); return Object.keys(d.doors).length > 0 && !Object.keys(d.totals).length && range(all(d))[0] >= 240; } // only the hours after midnight, spilled over from the first day of a file
        doorNames() { return [...new Set([...this.days.values()].flatMap(d => [...Object.keys(d.doors), ...Object.values(d.totals).flatMap(t => Object.keys(t))]))].filter(Boolean).sort(); }
        stationNames() { return [...new Set([...this.menus.values()].flatMap(m => Object.values(m.meals).flatMap(s => Object.keys(s))))]; }
        // door -> entrance id, 0 = leave these students out, '' = count them but not at a known door
        doorTo(name, entrances) { const v = this.doors[norm(name)]; if (v === 0) return 0; if (v && entrances.some(e => e.id === v)) return v; if (v === '') return ''; const m = name && csv().match(name, entrances); return m ? m.id : entrances.length === 1 ? entrances[0].id : ''; }
        stationTo(name, stations) { const v = this.stations[norm(name)]; if (v) { const ok = v.filter(id => stations.some(s => s.id === id)); if (ok.length || !v.length) return ok; } return name ? matchStation(name, stations) : []; }
        diet(i) { // -> {name, veg, gf, halal, guess: true when the file did not say}
            const f = this.fixes[norm(i.name)]; if (f) return { name: i.name, ...f, guess: false, fixed: true, unsaid: false }; return { name: i.name, veg: i.veg || guessVeg(i.name), gf: i.gf === true, halal: i.halal === true, guess: !i.veg || !!i.clash, clash: !!i.clash, unsaid: i.gf == null || i.halal == null };
        }
    }
    Library.KEY = 'diningSim.data';

    // =================================================================
    // Using a day
    // =================================================================
    const USUAL = [['Breakfast', 240, 630], ['Lunch', 630, 960], ['Dinner', 960, 1260], ['Late night', 1260, 1680]], ORDER = ['Breakfast', 'Brunch', 'Lunch', 'Dinner', 'Late night'], byMeal = (a, b) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99;
    // Meals are not in the file: cut the day at its quietest moments near the usual times.
    function usualMeals(days) {
        const b = new Float64Array(SLOTS); for (const d of days) { const a = all(d); for (let i = 0; i < SLOTS; i++) b[i] += a[i]; } const total = sum(b), cut = (lo, hi, at) => { let best = slot(at), low = Infinity; for (let i = slot(lo); i <= slot(hi); i += 1) { let v = 0; for (let j = i - 3; j < i + 3; j++) v += b[j] || 0; const c = v + Math.abs(i - slot(at)) * total * 1e-5; if (c < low) { low = c; best = i; } } return best; };
        const c1 = cut(570, 675, 630), c2 = cut(870, 1020, 960), c3 = cut(1215, 1320, 1260), o = {}; [['Breakfast', 0, c1], ['Lunch', c1, c2], ['Dinner', c2, c3], ['Late night', c3, SLOTS]].forEach(([m, a, z]) => { let n = 0; for (let i = a; i < z; i++) n += b[i]; if (n > total * 0.01) o[m] = [a, z]; }); return o;
    }
    const inSet = (k, set) => { if (set === 'all') return true; const w = k.startsWith('dow:') ? +k.slice(4) : k === 'any' ? -1 : dow(dayOf(k)); return set === 'week' ? w > 0 && w < 6 : set === 'weekend' ? w === 0 || w === 6 : w === +set; };
    // when: a day key, 'avg:all' | 'avg:week' | 'avg:weekend' | 'avg:0'..'avg:6', or 'busy'
    const daysFor = (lib, when) => { const L = lib.dates(); return when.startsWith('avg:') ? L.filter(k => inSet(k, when.slice(4))) : when === 'busy' ? L : lib.days.has(when) ? [when] : []; };
    function mealsFor(lib, when) { // what can be picked for those days
        const keys = daysFor(lib, when), own = new Set(keys.flatMap(k => [...Object.keys(lib.days.get(k).meals), ...Object.keys(lib.days.get(k).totals)])); if (!own.size || keys.some(k => { const d = lib.days.get(k); return !Object.keys(d.meals).length && !Object.keys(d.totals).length; })) for (const m of Object.keys(usualMeals(keys.map(k => lib.days.get(k))))) own.add(m); if (!when.startsWith('avg:') && when !== 'busy') for (const m of Object.keys((lib.menus.get(when) || { meals: {} }).meals)) if (m && !keys.length) own.add(m);
        own.delete('All day'); return [...[...own].sort(byMeal), ...(keys.length ? ['All day'] : [])];
    }
    // The numbers for a day (or an average) and a meal. from/to (minutes) override the meal's hours.
    function view(lib, q, entrances) {
        let keys = daysFor(lib, q.when); const days = keys.map(k => lib.days.get(k)), fall = usualMeals(days), one = k => {
            const d = lib.days.get(k), out = { doors: plain(), total: 0, flat: false, k }, w = q.from != null ? [slot(q.from), Math.ceil((q.to - DAWN) / SLOT)] : q.meal === 'All day' ? [0, SLOTS] : d.meals[q.meal] || (Object.keys(d.meals).length ? null : fall[q.meal]);
            for (const [n, b] of Object.entries(d.doors)) { const to = lib.doorTo(n, entrances); if (to === 0 || !w) continue; const c = new Float64Array(SLOTS); for (let i = Math.max(0, w[0]); i < w[1] && i < SLOTS; i++) { c[i] = b[i]; out.total += b[i]; } out.doors[n] = c; }
            if (!Object.keys(d.doors).length) { const T = q.meal === 'All day' ? Object.values(d.totals) : d.totals[q.meal] ? [d.totals[q.meal]] : []; out.flat = T.length > 0; out.sums = plain(); for (const t of T) for (const n in t) if (lib.doorTo(n, entrances) !== 0) { out.sums[n] = (out.sums[n] || 0) + t[n]; out.total += t[n]; } } return out;
        }; let L = keys.map(one).filter(d => d.total > 0); if (q.when === 'busy' && L.length) L = [L.reduce((a, b) => b.total > a.total ? b : a)]; if (L.some(d => !d.flat)) L = L.filter(d => !d.flat); // days with only a total say nothing about when
        const n = Math.max(1, L.length), bins = new Float64Array(SLOTS), doors = plain(); let total = 0; for (const d of L) { total += d.total / n; for (const o in d.doors) { let s = 0; for (let i = 0; i < SLOTS; i++) { bins[i] += d.doors[o][i] / n; s += d.doors[o][i]; } if (s) doors[o] = (doors[o] || 0) + s / n; } for (const o in d.sums || {}) doors[o] = (doors[o] || 0) + d.sums[o] / n; }
        const step = Math.max(0, ...L.map(d => lib.days.get(d.k).step || 0)); return { days: L.map(d => d.k), bins, doors, total, flat: L.length > 0 && L[0].flat, step, low: Math.min(...L.map(d => d.total)), high: Math.max(...L.map(d => d.total)) };
    }
    // The current settings as 5-minute numbers, on the same 4 AM to 4 AM day.
    function current(S) { const b = new Float64Array(SLOTS), [h, m] = String(S.openTime).split(':').map(Number); let o = h * 60 + m; if (o < DAWN) o += 1440; for (let i = 0; i < Math.ceil(S.durationMin / S.binMin); i++) { const w = Math.min(S.durationMin, (i + 1) * S.binMin) - i * S.binMin, n = (S.arrivalRates[i] || 0) * w, a = o + i * S.binMin; for (let t = 0; t < w; t++) { const k = Math.floor((a + t - DAWN) / SLOT); if (k >= 0 && k < SLOTS) b[k] += n / w; } } return b; }
    // -> settings to use. Total-only days keep the shape of the current day.
    function arrivals(v, S) {
        if (!(v.total > 0)) return null; if (v.flat) { const t = sum(current(S)); if (!(t > 0)) return { openTime: S.openTime, durationMin: S.durationMin, binMin: S.binMin, arrivalRates: Array.from({ length: Math.ceil(S.durationMin / S.binMin) }, () => Math.min(200, v.total / S.durationMin)), out: 0, capped: false }; return { openTime: S.openTime, durationMin: S.durationMin, binMin: S.binMin, arrivalRates: S.arrivalRates.map(r => Math.min(200, r * v.total / t)), out: 0, capped: false }; }
        const size = v.step > 30 ? 60 : v.step > 20 ? 30 : v.step > 15 ? 20 : 15, b = v.bins.slice(); let [a, z] = range(b), out = 0; // a lone swipe hours before opening would stretch the day: leave it out and say so
        for (;;) { let moved = false; const trim = dir => { let s = 0, gap = 0, i = dir > 0 ? a : z - 1; for (; dir > 0 ? i < z : i >= a; i += dir) { if (b[i]) { if (gap >= 9) { if (s > 0 && s + out <= v.total * 0.01) { out += s; if (dir > 0) a = i; else z = i + 1; moved = true; } return; } s += b[i]; gap = 0; } else gap++; if (s + out > v.total * 0.01) return; } }; trim(1); trim(-1); if (!moved) break; }
        const lo = Math.floor((DAWN + a * SLOT) / size) * size, hi = Math.max(lo + size, Math.ceil((DAWN + z * SLOT) / size) * size), dur = Math.min(1440, hi - lo), n = Math.ceil(dur / size), rates = new Array(n).fill(0); for (let i = a; i < z; i++) { const k = Math.floor((DAWN + i * SLOT - lo) / size); if (k < n) rates[k] += b[i] / size; }
        const capped = rates.some(r => r > 200), t = lo % 1440; return { openTime: `${pad(Math.floor(t / 60))}:${pad(t % 60)}`, durationMin: dur, binMin: size, arrivalRates: rates.map(r => Math.min(200, r)), out, capped };
    }
    // Shares per entrance. Only changed when the data covers at least two of them; the rest keep their share.
    function entranceWeights(lib, v, entrances) {
        const by = plain(); let unknown = 0; for (const o in v.doors) { const to = lib.doorTo(o, entrances); if (to) by[to] = (by[to] || 0) + v.doors[o]; else if (to === '') unknown += v.doors[o]; } const ids = Object.keys(by), known = ids.reduce((a, k) => a + by[k], 0); if (ids.length < 2 || !known) return { weights: null, by, unknown, kept: [] };
        const old = entrances.reduce((a, e) => a + (e.weight || 0), 0) || 1, rest = entrances.filter(e => !by[e.id]), kept = rest.reduce((a, e) => a + (e.weight || 0), 0) / old, W = {}; for (const e of entrances) W[e.id] = by[e.id] ? Math.max(0.1, Math.round(by[e.id] / known * (1 - kept) * 1000) / 10) : Math.round((e.weight || 0) / old * 1000) / 10; return { weights: W, by, unknown, kept: rest.filter(e => e.weight > 0).map(e => e.name) };
    }
    // The menu that goes with a day and meal. -> {day, meal, stations: {name in file: items}} or null
    function menuDays(lib, meal) { const out = []; for (const [k, M] of lib.menus) for (const m of Object.keys(M.meals)) if (!meal || meal === 'All day' || !m || m === meal || (meal === 'Lunch' && m === 'Brunch') || (meal === 'Brunch' && m === 'Lunch')) out.push({ day: k, meal: m }); return out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : byMeal(a.meal, b.meal))); }
    function menuFor(lib, when, meal, days) { const L = menuDays(lib, meal), k = (days || [])[0] || when, exact = L.filter(e => e.day === (when.startsWith('avg:') ? '' : k)), pickMeal = E => E.find(e => e.meal === meal) || E.find(e => e.meal === 'Lunch') || E[0]; if (exact.length) return pickMeal(exact); const w = when.startsWith('avg:') ? +when.slice(4) : dayOf(k) != null ? dow(dayOf(k)) : k.startsWith('dow:') ? +k.slice(4) : NaN; const same = L.filter(e => e.day === 'dow:' + w); if (same.length) return pickMeal(same); const loose = L.filter(e => e.day === 'any'); if (loose.length) return pickMeal(loose); if (!when.startsWith('avg:')) return null; const like = isNaN(w) ? L : L.filter(e => dayOf(e.day) != null && dow(dayOf(e.day)) === w); return like.length ? pickMeal(like.filter(e => e.day === like[0].day)) : null; }
    // Real portions become 1 to 5: the best seller at a station is 5 and the rest follow in proportion.
    function popularity(items) { const top = Math.max(0, ...items.map(i => i.served || 0)), known = items.filter(i => i.served != null), mid = known.length ? known.reduce((a, i) => a + i.served, 0) / known.length : 0; return items.map(i => top > 0 ? Math.max(1, Math.min(5, Math.round((i.served != null ? i.served : mid) / top * 5))) : i.pop != null ? Math.max(1, Math.min(5, Math.round(i.pop))) : 3); }
    function menusFor(lib, at, stations) { // -> Map station id -> items ready for the layout
        const out = new Map(), left = [], M = at && lib.menus.get(at.day), S = M && M.meals[at.meal]; if (!S) return { menus: out, left, guesses: [] }; const group = new Map(), guesses = new Map(); for (const [name, items] of Object.entries(S)) { const ids = lib.stationTo(name, stations); if (!ids.length) { left.push(name); continue; } for (const id of ids) group.set(id, [...(group.get(id) || []), ...items]); for (const i of items) { const d = lib.diet(i); if (d.guess) guesses.set(norm(i.name), d); } }
        for (const [id, items] of group) { const uniq = [...new Map(items.map(i => [norm(i.name), i])).values()], pops = popularity(uniq); if (uniq.length) out.set(id, uniq.map((i, k) => { const d = lib.diet(i); return { name: d.name, veg: d.veg, gf: d.gf, halal: d.halal, pop: pops[k] }; })); } return { menus: out, left, guesses: [...guesses.values()] };
    }
    // Everything at once onto a layout. plan: {settings, weights, menus}. The caller records one undo step.
    function apply(layout, settings, plan) {
        if (plan.settings) for (const k of ['openTime', 'durationMin', 'binMin', 'arrivalRates']) settings[k] = Array.isArray(plan.settings[k]) ? plan.settings[k].slice() : plan.settings[k];
        for (const f of layout.floors) { if (plan.weights) for (const e of f.entrances) if (plan.weights[e.id] != null) e.weight = plan.weights[e.id]; if (plan.menus) for (const s of f.stations) if (plan.menus.has(s.id)) s.menu = plan.menus.get(s.id).map(m => ({ ...m })); }
    }

    // ---------- downloads: both read back in cleanly ----------
    const cell = v => { v = String(v == null ? '' : v); if (/^[=+@]|^-\D/.test(v)) v = "'" + v; return /[",\n;\t]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }, lines = L => L.map(r => r.map(cell).join()).join('\r\n') + '\r\n';
    const dayCell = k => k === 'any' ? '' : k.startsWith('dow:') ? DAYS[+k.slice(4)] : k;
    function exportCounts(lib) { const L = [['Date', 'Start time', 'Door', 'Students']], T = []; for (const k of [...lib.days.keys()].sort()) { const d = lib.days.get(k); for (const [o, b] of Object.entries(d.doors)) b.forEach((n, i) => { if (!n) return; const t = DAWN + i * SLOT, late = t >= 1440; L.push([late && dayOf(k) != null ? isoDay(dayOf(k) + 1) : late && k.startsWith('dow:') ? DAYS[(+k.slice(4) + 1) % 7] : dayCell(k), `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`, o, Math.round(n)]); }); for (const [m, t] of Object.entries(d.totals)) for (const o in t) T.push([dayCell(k), m, o, t[o]]); } return { counts: L.length > 1 ? lines(L) : '', totals: T.length ? lines([['Date', 'Meal', 'Door', 'Students'], ...T]) : '' }; }
    function exportMenus(lib) { const L = [['Date', 'Meal', 'Station', 'Item', 'Vegan', 'Vegetarian', 'Gluten free', 'Halal', 'Portions served', 'Popularity']], yn = v => v == null ? '' : v ? 'Yes' : 'No'; for (const k of [...lib.menus.keys()].sort()) for (const [m, S] of Object.entries(lib.menus.get(k).meals)) for (const [s, I] of Object.entries(S)) for (const i of I) { const f = lib.fixes[norm(i.name)] || i; L.push([dayCell(k), m, s, i.name, f.veg ? yn(f.veg === 'vegan') : '', f.veg ? yn(f.veg !== 'meat') : '', yn(f.gf), yn(f.halal), i.served, i.pop]); } return lines(L); }

    // ---------- samples, with made-up numbers ----------
    const MADE_UP = 'SAMPLE FILE. Every number here is made up.';
    function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
    const curve = (t, w) => { const g = (c, s, h) => h * Math.exp(-(((t - c) / s) ** 2) / 2), wk = w === 0 || w === 6; return wk ? g(690, 60, 24) + g(1100, 55, 26) : g(500, 40, 13) + g(730, 38, 44) + g(815, 30, 20) + g(1095, 50, 36); };
    const names = E => (E && E.length ? E.map(e => e.name || e) : ['Main Entrance', 'Side Entrance']).slice(0, 4);
    function sampleCounts(entrances) { const R = rng(7), E = names(entrances), L = [[MADE_UP], ['Date', 'Time', ...E, 'Total']], d0 = dayNum(2025, 11, 3); for (let d = 0; d < 14; d++) { const w = dow(d0 + d), S = E.map(() => 0); for (let t = 420; t < 1260; t += 15) { const n = E.map((_, i) => Math.round(curve(t, w) * (0.85 + R() * 0.3) * (i ? 0.45 : 1))); n.forEach((v, i) => { S[i] += v; }); L.push([`${new Date((d0 + d) * 864e5).getUTCMonth() + 1}/${new Date((d0 + d) * 864e5).getUTCDate()}/2025`, clock(t), ...n, n.reduce((a, b) => a + b, 0)]); } L.push(['Total', '', ...S, S.reduce((a, b) => a + b, 0)]); } return lines(L); }
    function sampleSwipes(entrances) { const R = rng(11), E = names(entrances), L = [[MADE_UP], ['Swipe Time', 'Location', 'Meal Period', 'Status']], d0 = dayNum(2025, 11, 4), rows = []; for (let d = 0; d < 2; d++) for (let t = 420; t < 1260; t++) { const n = curve(t, dow(d0 + d)) / 15; for (let i = 0; i < Math.floor(n) + (R() < n % 1 ? 1 : 0); i++) rows.push([d, t, Math.floor(R() * 60)]); } rows.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]); for (const [d, t, s] of rows) L.push([`11/${4 + d}/2025 ${clock(t).replace(' ', `:${pad(s)} `)}`, E[R() < 0.65 ? 0 : 1 % E.length], t < 630 ? 'Breakfast' : t < 960 ? 'Lunch' : 'Dinner', R() < 0.015 ? 'Denied' : 'Approved']); return lines(L); }
    function sampleMenu(stations) { // the stations of the layout, with what they serve now
        const S = (stations && stations.length ? stations.filter(s => s.kind !== 'dish' && (s.menu || []).length) : []), use = S.length ? S : [{ name: 'Grill', menu: [{ name: 'Hamburger', veg: 'meat', pop: 3 }, { name: 'Black Bean Burger', veg: 'vegan', pop: 1 }] }, { name: 'Salad Bar', menu: [{ name: 'Garden Salad', veg: 'vegan', gf: true, pop: 3 }] }], R = rng(5), L = [[MADE_UP], ['Date', 'Meal', 'Station', 'Item', 'Diet tags', 'Portions served']];
        for (let d = 3; d < 8; d++) for (const m of ['Lunch', 'Dinner']) for (const s of use) for (const i of s.menu) L.push([`11/${d}/2025`, m, s.name, i.name, [i.veg === 'vegan' ? 'VG' : i.veg === 'vegetarian' ? 'V' : '', i.gf ? 'GF' : '', i.halal ? 'Halal' : ''].filter(Boolean).join(', '), Math.round((i.pop || 1) * (45 + R() * 30))]); return lines(L);
    }

    return { Trouble, Library, open, paste, cells, prepare, analyse, read, finish, gently, shapeKey, together, compare, mergeDay, dayTotal, when, dateOrder, dayNum, isoDay, dayOf, dayText, clock, norm, squash, mealOf, dietOf, guessVeg, matchStation, popularity, view, mealsFor, daysFor, current, arrivals, entranceWeights, menuDays, menuFor, menusFor, apply, exportCounts, exportMenus, sampleCounts, sampleSwipes, sampleMenu, sum, all, slot, pack, unpack, serial, SLOT, SLOTS, DAWN, DAYS };
})();
if (typeof module !== 'undefined') module.exports = HallData;
