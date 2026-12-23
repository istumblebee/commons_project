// lab.js - run many simulated days in the background, compare changes, and say
// in plain words what is holding things up.
'use strict';

const Lab = {
    DT: 0.2,
    _active: new Set(),     // runs in progress

    // ---------- job runner ----------
    // jobs: [{layout, settings, seed}] -> Promise<[report]>. onProgress(done, total)
    // Uses background workers, and the page itself if workers are missing, blocked or die.
    async run(jobs, onProgress) {
        const t0 = Date.now(), me = { off: false, stop: null }, out = new Array(jobs.length); let done = 0, next = 0;
        const tick = (i, r) => { out[i] = r; done++; if (onProgress) onProgress(done, jobs.length); };
        const copies = new Map(), copy = o => copies.get(o) || copies.set(o, JSON.parse(JSON.stringify(o, (k, v) => k === 'src' ? '' : v))).get(o);
        const todo = jobs.map(j => ({ seed: j.seed, layout: copy(j.layout), settings: copy(j.settings) })), again = [];      // copied now, so that editing during a run changes nothing
        const take = () => again.length ? again.pop() : next < jobs.length ? next++ : -1;
        this._active.add(me);
        const pool = this._workers(Math.min(jobs.length, Math.max(1, Math.min(6, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1))));
        try {
            const stopped = new Promise(ok => { me.stop = ok; });
            await Promise.race([stopped, Promise.all(pool.map(w => new Promise((ok, no) => {
                let i = -1;
                const feed = () => { i = me.off ? -1 : take(); if (i < 0) ok(); else w.postMessage(todo[i]); };
                w.onmessage = e => { if (e.data.error) return no(new Error(e.data.error)); tick(i, e.data.report); feed(); };
                w.onerror = w.onmessageerror = e => { if (e.preventDefault) e.preventDefault(); if (i >= 0) again.push(i); ok(); };     // this worker is no use: leave its job to the others
                try { feed(); } catch (e) { w.onerror({}); }
            })))]);
            for (let i; !me.off && (i = take()) >= 0;) { const r = await this._local(todo[i], me); if (r) tick(i, r); }
        } finally { pool.forEach(w => w.terminate()); this._active.delete(me); }
        if (me.off) throw new Error('cancelled');
        this._pace = { ms: (Date.now() - t0) / Math.max(1, Math.ceil(jobs.length / Math.max(1, pool.length))), wide: Math.max(1, pool.length) };     // how long a day takes here, and how many run side by side
        return out;
    },
    _pace: null, _last: null,
    // Days with nothing changed. "Run a full day" and "Find the best fix" need the same ones, so the last set is kept.
    async _plain(layout, settings, seeds, onProgress) {
        const key = JSON.stringify([layout, settings, seeds], (k, v) => k === 'src' ? '' : v); if (this._last && this._last.key === key) return this._last.reports;
        const reports = await this.run(seeds.map(seed => ({ layout, settings, seed })), onProgress); this._last = { key, reports }; return reports;
    },
    cancel() { for (const me of this._active) { me.off = true; if (me.stop) me.stop(); } },
    _workers(n) {
        const list = []; if (typeof Worker === 'undefined') return list;
        try {
            const body = 'const E=' + DiningEngine.source + ';onmessage=e=>{try{const j=e.data;postMessage({report:E.run(j.layout,j.settings,{seed:j.seed,dt:' + this.DT + '}).report()})}catch(x){postMessage({error:String(x&&x.message||x)})}}';
            const url = URL.createObjectURL(new Blob([body], { type: 'text/javascript' }));
            for (let i = 0; i < n; i++) list.push(new Worker(url));
            setTimeout(() => URL.revokeObjectURL(url), 10000);
        } catch (e) { list.forEach(w => w.terminate()); return []; }
        return list;
    },
    async _local(j, me) { // no workers: run in slices so the page stays alive
        const sim = new DiningEngine.Sim(JSON.parse(JSON.stringify(j.layout)), JSON.parse(JSON.stringify(j.settings)), { seed: j.seed });
        while (!sim.done) {
            const t = performance.now();
            while (!sim.done && performance.now() - t < 25) sim.step(this.DT);
            await new Promise(r => setTimeout(r));
            if (me && me.off) return null;
        }
        return sim.report();
    },

    // ---------- comparing ----------
    seeds(n) { return Array.from({ length: n }, (_, i) => 101 + i * 17); },
    // One number for "how bad was it": minutes lost per student. That is the time in lines and
    // the time hunting for a seat, plus a price for the worst outcomes: 45 minutes for a student
    // who leaves without food (or got stuck), 15 for one who has to take the food away.
    // Without a price that high, turning students away would look like a way to shorten the lines.
    HUNGRY_MIN: 45, TOGO_MIN: 15,
    pain(r) {
        const unfed = Math.min(r.entered, Math.max(r.hungry, r.entered - r.fed) + r.forced);
        return (r.avgWaitTotal * r.fed / 60 + this.HUNGRY_MIN * unfed + this.TOGO_MIN * (r.toGo || 0) + r.seatWaitT / 60) / Math.max(1, r.entered);
    },
    mean(reports) {
        const avg = f => reports.reduce((a, r) => a + f(r), 0) / reports.length, by = (f, n) => { const t = reports.reduce((a, r) => a + n(r), 0); return t ? reports.reduce((a, r) => a + f(r) * n(r), 0) / t : 0; }, first = reports[0], out = { runs: reports.length };
        for (const k of ['entered', 'fed', 'hungry', 'forced', 'avgVisit', 'avgWaitTotal', 'avgWalk', 'foodWait', 'foodWaitP90', 'peakInside', 'peakAt', 'peakSeated', 'seatWaiters', 'seatWaitT', 'toGo', 'time']) out[k] = avg(r => r[k] || 0);
        out.peakSeatedMax = Math.max(...reports.map(r => r.peakSeated)); out.floors = (first.floors || []).map((f, i) => ({ ...f, peak: avg(r => r.floors[i].peak), sat: avg(r => r.floors[i].sat) }));
        out.seats = first.seats; out.pain = avg(r => this.pain(r)); out.thoughts = first.thoughts;
        out.hungryWhy = {}; for (const r of reports) for (const k in r.hungryWhy) out.hungryWhy[k] = (out.hungryWhy[k] || 0) + r.hungryWhy[k] / reports.length;
        out.stations = first.stations.map((s, i) => {
            const o = { ...s };
            for (const k of ['served', 'wait', 'waitP90', 'waitMax', 'maxLine', 'avgLine', 'util', 'balked', 'gaveUp']) o[k] = avg(r => r.stations[i][k]);
            for (const k of ['wait', 'waitP90']) o[k] = by(r => r.stations[i][k], r => r.stations[i].served);     // a day when nobody came says nothing about the wait
            const bins = Math.max(...reports.map(r => r.stations[i].bins.length));
            o.bins = Array.from({ length: bins }, (_, b) => { const have = reports.map(r => r.stations[i].bins[b]).filter(Boolean), m = k => have.reduce((a, x) => a + x[k], 0) / Math.max(1, have.length); return { util: m('util'), line: m('line'), served: m('served') }; });
            return o;
        });
        const wc = (r, id) => (r.restrooms || []).find(q => q.id === id) || { used: 0, wait: 0, waitMax: 0, maxLine: 0 };
        out.restrooms = (first.restrooms || []).map(q => ({ ...q, used: avg(r => wc(r, q.id).used), maxLine: avg(r => wc(r, q.id).maxLine), gaveUp: avg(r => wc(r, q.id).gaveUp || 0), wait: by(r => wc(r, q.id).wait, r => wc(r, q.id).used), waitMax: Math.max(...reports.map(r => wc(r, q.id).waitMax)) }));
        out.connectors = first.connectors.map((c, i) => { const o = { ...c }; for (const k of ['up', 'down']) o[k] = avg(r => r.connectors[i][k]); o.wait = by(r => r.connectors[i].wait, r => r.connectors[i].up + r.connectors[i].down); o.waitMax = Math.max(...reports.map(r => r.connectors[i].waitMax)); return o; });
        out.diets = first.diets.map((d, i) => { const o = { ...d }; for (const k of ['served', 'hungry']) o[k] = avg(r => r.diets[i][k]); o.wait = by(r => r.diets[i].wait, r => r.diets[i].served); return o; });
        return out;
    },
    async day(layout, settings, n, onProgress) { return this.mean(await this._plain(layout, settings, this.seeds(n || 3), onProgress)); },

    // Things worth trying, given how the day went.
    ideas(layout, base) {
        const list = [], clone = () => JSON.parse(JSON.stringify(layout, (k, v) => k === 'src' ? '' : v));
        const edit = fn => { const l = clone(); fn(l); return l; };
        const find = (l, id) => { for (const f of l.floors) for (const s of f.stations) if (s.id === id) return s; return null; };
        // The stations that can't keep up come first and always get a fix of their own; then the longest waits, up to five in all.
        const rank = this.worstFirst(base), all = base.stations.filter(s => s.open && s.served > 0).sort((a, b) => rank.get(a.id) - rank.get(b.id)), late = all.filter(s => this.swamped(s));
        const busy = [...late, ...all.filter(s => !late.includes(s) && s.wait * s.served >= 60).slice(0, Math.max(0, 5 - late.length))];
        const faster = s => { const walk = this.walks(s); return { id: 'fast:' + s.id, stationId: s.id, title: walk ? `Get people along ${this.named(base, s)} 25% faster` : `Speed up ${this.named(base, s)} by 25%`, note: walk ? 'fewer things to stop for, tongs at every dish' : { dish: 'more room to set trays down', drinks: 'quicker machines, cups within reach' }[s.kind] || 'prep ahead, simpler menu',
            layout: edit(l => { const o = find(l, s.id); o.serviceMean *= 0.75; if (walk) o.serviceSd *= 0.75; }) }; };
        const more = s => s.servers < 20 && find(layout, s.id).servers <= s.servers;     // false: some of the ones drawn already did not fit
        const added = busy.filter(s => !this.walks(s) && more(s)), trial = added.length ? edit(l => { for (const s of added) find(l, s.id).servers = s.servers + 1; }) : null;
        const full = new Set(trial ? DiningEngine.validate(trial).filter(q => q.code === 'servers-dont-fit').map(q => q.ref) : []);
        for (const s of busy) {
            if (this.walks(s)) { // more servers make no difference here
                const l = this.bothSides(clone(), s.id), must = late.includes(s); if (l) list.push({ must, id: 'side:' + s.id, stationId: s.id, title: `Serve ${this.named(base, s)} from both sides`, note: 'a second line along the other side of the same counter', layout: l });
                list.push({ ...faster(s), must: must && !l }); continue;
            }
            if (!added.includes(s) || full.has(s.id)) { list.push({ ...faster(s), must: late.includes(s) }); continue; }     // no room for one more along the counter
            list.push({ must: late.includes(s), id: 'srv:' + s.id, stationId: s.id, title: `One more server at ${this.named(base, s)}`, note: `${s.servers} → ${s.servers + 1} at a time`, layout: edit(l => { find(l, s.id).servers = s.servers + 1; }) });
        }
        const top = busy.filter(s => s.kind === 'food')[0];
        if (top && list.length < 5 && !list.some(i => i.id === 'fast:' + top.id)) list.push(faster(top));
        if (base.seatWaiters + base.toGo > base.fed * 0.02) list.push({ must: true, id: 'turn', title: 'Free tables sooner', note: 'everyone spends 20% less time at the table', settings: s => ({ ...s, eatMinMin: s.eatMinMin * 0.8, eatMaxMin: s.eatMaxMin * 0.8 }) });
        list.push({ must: true, id: 'flat', title: 'Spread out the rush', note: 'same students, flatter arrivals (staggered classes, off-peak deals)', settings: s => this.flatter(s, 0.35) });
        return list;
    },
    walks: s => s.style === 'walkalong',
    // Full, with a line, for at least a quarter of an hour. Even a counter that never rests is empty now and then while the next person steps up.
    full: b => b.util > 0.75 && b.line > 2,
    swamped(s) { return s.open && s.wait > 90 && s.bins.some(b => b && this.full(b)); },
    // Station id -> place in the order of problems, the same order as in findings(): 0 is the worst.
    worstFirst(r) {
        const level = s => this.swamped(s) ? s.waitP90 > 480 ? 2 : 1 : 0;
        return new Map(r.stations.slice().sort((a, b) => level(b) - level(a) || b.wait * b.served - a.wait * a.served).map((s, i) => [s.id, i]));
    },
    // The name of a station or restroom, with its floor when another floor has something similar.
    named(r, q) {
        const F = r.floors || [], f = F[q.floor]; if (F.length < 2 || !f) return q.name;
        const words = n => (String(n).toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !['floor', 'left', 'right', 'north', 'south', 'east', 'west', 'side', 'other', 'station'].includes(w)), mine = words(q.name);
        const floor = f.name.replace(/\s*\(.*\)\s*$/, '') || f.name; if (q.name.toLowerCase().includes(floor.toLowerCase())) return q.name;
        if (![...r.stations, ...(r.restrooms || [])].some(o => o.floor !== q.floor && words(o.name).some(w => mine.includes(w)))) return q.name;
        return `${q.name} on ${/^(ground|main|first|second|third|upper|lower|top) floor$/i.test(floor) ? 'the ' + floor.toLowerCase() : floor}`;
    },
    // The same counter again with its line on the other side. null when there is no room there.
    bothSides(layout, id) {
        const f = layout.floors.find(f => f.stations.some(s => s.id === id)), s = f.stations.find(q => q.id === id), w = Layout.walkOf(f, s), side = { n: 's', s: 'n', e: 'w', w: 'e' }[w.side], swap = { left: 'right', right: 'left' };
        const key = q => q.code + '|' + q.ref + '|' + q.msg, name = s.name + ' (other side)'; let was = null;
        if (f.stations.some(q => q.name === name)) return null;     // done already
        // a quick look before the slow check: is there floor where they would walk and line up?
        const m = f.pxPerMeter, boxes = [...f.walls.filter(w => !w.pts), ...f.stations, ...f.tables, ...(f.restrooms || []), ...(layout.connectors || []).flatMap(c => c.ends.filter(e => e.floor === f.id))].map(o => DiningEngine.boxOf(o, 1)), lines = f.walls.filter(w => w.pts);
        const near = (a, b, p) => { const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t); };
        const free = p => p.x > 0.2 * m && p.y > 0.2 * m && p.x < f.width - 0.2 * m && p.y < f.height - 0.2 * m && !boxes.some(b => DiningEngine.sdBox(b, p.x, p.y) < 0.2 * m) && !lines.some(w => w.pts.some((q, i) => i && near(w.pts[i - 1], q, p) < w.thick / 2 + 0.2 * m));
        const open = (a, b, share) => { const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (0.2 * m)) || 1; for (let i = 0; i <= n * share; i++) if (!free({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n })) return false; return true; };
        const two = { ...JSON.parse(JSON.stringify(s)), id: id + '-b', name }; f.stations.push(two);
        for (const end of [swap[w.end], w.end]) for (const how of [0, 1]) { // first choice: start at the same end of the room
            two.startEnd = end; two.queue = Layout.walkLine(f, s, side, end, how);
            const lane = Layout.walkOf(f, two); if (!open(lane.start, lane.stop, 1) || !open(two.queue[0], two.queue[1], 0.6)) continue;
            if (!was) { f.stations.pop(); was = new Set(DiningEngine.validate(layout).map(key)); f.stations.push(two); }
            if (!DiningEngine.validate(layout).some(q => q.level !== 'info' && !was.has(key(q)))) return layout;
        }
        return null;
    },
    // Move every bar of the arrivals chart part of the way to the average. The total stays the same.
    flatter(s, k) {
        const n = Math.ceil(s.durationMin / s.binMin), rate = i => +s.arrivalRates[i] || 0, width = i => Math.min(s.binMin, s.durationMin - i * s.binMin);
        let sum = 0; for (let i = 0; i < n; i++) sum += rate(i) * width(i);
        return { ...s, arrivalRates: Array.from({ length: n }, (_, i) => rate(i) + (sum / s.durationMin - rate(i)) * k) };
    },
    // On a slow computer the less pressing ideas are left out, so that the search ends in under a
    // minute or so. Ideas marked `must` always stay: there is one for every station that can't keep up.
    SEARCH_MS: 45000,
    _fitTime(ideas, days, pace) {
        const spare = Math.floor(this.SEARCH_MS / Math.max(1, pace.ms)) * pace.wide / days - ideas.filter(i => i.must).length; let n = 0;
        return ideas.filter(i => i.must || ++n <= spare);
    },
    // Try every idea on the same simulated students and rank by minutes saved.
    async findFixes(layout, settings, onProgress, n) {
        const seeds = this.seeds(n || 3);
        let total = seeds.length * 7, did = 0;
        const step = () => { did++; if (onProgress) onProgress(Math.min(did, total), total); };
        const base = await this._plain(layout, settings, seeds, step), b = this.mean(base), ideas = this._fitTime(this.ideas(layout, b), seeds.length, this._pace);
        total = did + seeds.length * ideas.length;
        const jobs = []; for (const i of ideas) for (const seed of seeds) jobs.push({ layout: i.layout || layout, settings: i.settings ? i.settings(settings) : settings, seed });
        const res = await this.run(jobs, step);
        const least = Math.max(0.15, Math.min(0.5, b.pain * 0.1));
        const fixes = ideas.map((idea, k) => {
            const rs = res.slice(k * seeds.length, (k + 1) * seeds.length), diffs = rs.map((r, i) => this.pain(base[i]) - this.pain(r));
            let m = diffs.reduce((a, x) => a + x, 0) / diffs.length; const result = this.mean(rs);
            // shorter lines do not count as a gain when they come from feeding or seating fewer students
            const worse = (b.fed - result.fed) + (result.toGo - b.toGo); if (worse > Math.max(2, b.entered * 0.01)) m = Math.min(m, 0);
            // Chance alone moves a day by 5 to 10% of the base number, so a gain has to beat that to count.
            // 'clear' = saves more than that, and is better than doing nothing on every simulated day (needs 3+ days)
            const sure = m <= least ? 'none' : diffs.length >= 3 && diffs.every(d => d > 0) ? 'clear' : 'maybe';
            return { ...idea, saved: m, sure, days: diffs, result };
        }).filter(f => !f.id.startsWith('srv:') || f.result.stations.find(s => s.id === f.stationId).servers > b.stations.find(s => s.id === f.stationId).servers);     // the extra server found no room at the counter
        // Gains that look the same on screen are equals: the one for the bigger problem goes first.
        const rank = this.worstFirst(b), shown = f => f.sure === 'none' ? 0 : Math.round(f.saved * 10), place = f => f.stationId ? rank.get(f.stationId) : Infinity;
        fixes.sort((x, y) => shown(y) - shown(x) || (place(x) === place(y) ? 0 : place(x) - place(y)) || y.saved - x.saved);
        // tied = the top idea did not beat this one on every day, so the order is not reliable
        fixes.forEach((f, i) => { f.tied = i > 0 && f.sure !== 'none' && !fixes[0].days.every((d, k) => d > f.days[k] + 0.05); });
        return { base: b, fixes };
    },

    // ---------- plain-language findings ----------
    mins(sec) { const n = Math.round(sec); return n === 1 ? '1 second' : sec < 50 ? `${n} seconds` : sec < 90 ? '1 minute' : `${(sec / 60).toFixed(sec < 597 ? 1 : 0).replace(/\.0$/, '')} minutes`; },
    clock(settings, sec) {
        const [h, m] = settings.openTime.split(':').map(Number), t = Math.round(h * 60 + m + sec / 60) % 1440;
        return `${(Math.floor(t / 60) + 11) % 12 + 1}:${String(t % 60).padStart(2, '0')} ${t < 720 ? 'AM' : 'PM'}`;
    },
    // r: a report or Lab.mean(). Returns [{tone:'bad'|'warn'|'good'|'info', title, detail, stationId?}],
    // red before amber before the rest, and the biggest first within each colour
    findings(r, settings) {
        const out = [], add = (score, tone, title, detail, stationId) => out.push({ score, tone, title, detail, stationId });
        const per = n => `${Math.round(n)} student${Math.round(n) === 1 ? '' : 's'}`, some = n => Math.round(n) >= 1, list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
        // how serious it is when this many students are hit: red from 3% (and at least 3 students), a side note under 0.5%
        const grade = n => n >= r.entered * 0.03 && Math.round(n) >= 3 ? 'bad' : n >= r.entered * 0.005 ? 'warn' : 'info';
        if (!r.entered) return [{ tone: 'info', title: 'Nobody came in', detail: 'Check the arrivals chart, and that there is an entrance students can use.' }];
        const slots = (s, on) => { // the times when on(quarter-hour) holds, as text: "12:00 PM and 1:15 PM, and again between ..."
            const runs = []; s.bins.forEach((b, i) => { if (!b || !on(b)) return; const l = runs[runs.length - 1]; if (l && l[1] === i) l[1]++; else runs.push([i, i + 1]); });
            const main = runs.sort((a, b) => b[1] - b[0] - a[1] + a[0]).slice(0, 2).sort((a, b) => a[0] - b[0]);
            return main.map(([a, b]) => `between ${this.clock(settings, a * 900)} and ${this.clock(settings, Math.min(b * 900, Math.max(r.time, a * 900 + 60)))}`).join(', and again ');
        };
        for (const s0 of r.stations) {
            const s = { ...s0, name: this.named(r, s0) };
            if (s.open && s.kind !== 'dish' && r.fed > 50 && s.served < Math.max(1, r.fed * 0.005)) {
                const why = s.kind === 'dessert' && settings.pDessert === 0 ? 'Setup says that no student gets dessert.' : s.kind === 'drinks' && settings.pDrink === 0 ? 'Setup says that no student gets a drink.' : 'It may be too far from where people walk, or its menu suits few students.';
                add(8, 'info', `${some(s.served) ? 'Almost nobody' : 'Nobody'} uses ${s.name}`, why, s.id); continue;
            }
            const when = this.swamped(s) ? slots(s, this.full) : '';
            if (when) add(s.wait * s.served / 60, s.waitP90 > 480 ? 'bad' : 'warn', `${s.name} can't keep up`, (this.walks(s) ? `It is full of people serving themselves ${when}.` : `Its ${s.servers === 1 ? 'one server is' : s.servers + ' serving spots are'} flat out ${when}.`) + ` Average wait ${this.mins(s.wait)}; one in ten waits over ${this.mins(s.waitP90)}. Longest line: ${Math.round(s.maxLine)} people.`, s.id);
            else if (s.waitP90 > 300) add(s.wait * s.served / 60, 'warn', `${s.name} gets a line in bursts`, `One in ten waits over ${this.mins(s.waitP90)}, but the average wait is ${this.mins(s.wait)}.`, s.id);
            const skips = Math.round(s.balked + s.gaveUp);
            if (skips >= Math.max(3, s.served * 0.05)) add(skips * 2, 'warn', `Students skipped ${s.name} ${skips} times`, 'They saw the line, or stood in it for a while, and decided against it.', s.id);
        }
        if (some(r.hungry)) {
            const w = r.hungryWhy || {}, none = r.diets.filter(d => some(d.hungry) && !d.choices).map(d => d.label);
            if (!r.stations.some(s => s.open && s.kind === 'food')) add(r.hungry * 25, grade(r.hungry), `${per(r.hungry)} left hungry`, 'No food station was open and reachable.');
            else {
                if (some(w.options || 0)) add(w.options * 25, grade(w.options), `${per(w.options)} found nothing they could eat`, none.length ? `${list(none)} students have no option on any menu.` : 'The stations with something for them were closed or out of reach.');
                const rest = r.hungry - (some(w.options || 0) ? w.options : 0);
                if (some(rest)) add(rest * 20, grade(rest), `${per(rest)} left hungry because of the lines`, 'Every line they could use was longer than they were willing to wait.');
            }
        }
        const single = r.diets.filter(d => d.choices === 1 && d.served + d.hungry > 5);
        if (single.length && r.stations.filter(s => s.open && s.kind === 'food').length > 1) add(30, 'warn', `${list(single.map(d => d.label))} students have only one place to eat`, `If that line backs up they have nowhere else to go. Average wait ${this.mins(single.reduce((a, d) => a + d.wait * d.served, 0) / Math.max(1, single.reduce((a, d) => a + d.served, 0)))}.`);
        const use = r.peakSeated / Math.max(1, r.seats), toGo = r.toGo || 0, away = some(toGo) ? ` ${per(toGo)} gave up and took the food to go.` : '';
        if (!r.seats) add(500, 'bad', 'There is nowhere to sit', 'Add tables that students can reach.' + away);
        else if (some(r.seatWaiters) || some(toGo)) add(40 + r.seatWaiters * 3 + toGo * 15, r.seatWaiters > r.fed * 0.05 ? 'bad' : grade(Math.max(r.seatWaiters, toGo)) === 'info' ? 'info' : grade(toGo) === 'bad' ? 'bad' : 'warn', `${per(Math.max(r.seatWaiters, toGo))} couldn't find a seat right away`, `Every seat they could reach was taken or saved. They looked for ${this.mins(r.seatWaitT / Math.max(1, r.seatWaiters))} on average.` + away);
        else if (use < 0.6 && r.fed >= 1) add(5, 'good', 'Seating is not the problem', `At the busiest moment ${Math.round(r.peakSeated)} of ${r.seats} seats were in use (${Math.round(use * 100)}%).`);
        const floors = r.floors || [], sat = floors.reduce((a, f) => a + f.sat, 0), pct = v => v > 0 && v < 0.01 ? 'under 1%' : Math.round(v * 100) + '%';
        floors.forEach((f, i) => {
            if (f.door || sat < 20 || f.sat > sat * 0.05 || f.seats < r.seats * 0.15) return;
            // say why only when it is certain: seats people hold but have not reached yet are not in peakSeated, hence the 80%
            const food = k => r.stations.some(s => s.open && s.kind === 'food' && s.floor === k), room = on => floors.reduce((a, g, k) => a + (k !== i && on(k) ? g.seats : 0), 0), top = r.peakSeatedMax || r.peakSeated;
            const free = some(r.seatWaiters) || some(toGo) ? '' : !food(i) && top < room(food) * 0.8 ? 'There were always free seats closer to the food' : top < room(() => true) * 0.8 ? 'There were always free seats on the other floors' : '';
            add(15, 'info', `${f.name}: ${some(f.sat) ? 'hardly anyone' : 'nobody'} sits there`, `It has ${pct(f.seats / r.seats)} of the seats, but ${some(f.sat) ? `only ${pct(f.sat / sat)} of the times a student sat down were there` : 'no student sat down there'}.` + (free ? ` ${free}: at the busiest moment ${Math.round(r.peakSeated)} of ${r.seats} seats in the whole hall were in use.` : ''));
        });
        for (const c of r.connectors) if (c.up + c.down >= 5 && c.wait > (c.kind === 'elevator' ? 60 : 4)) add(c.wait * (c.up + c.down) / 60 + 10, 'warn', `${c.name} is a pinch point`, `People wait ${this.mins(c.wait)} on average to use it, up to ${this.mins(c.waitMax)}.`);
        for (const q of r.restrooms || []) if (q.used >= 5 && (q.wait > 90 || q.maxLine >= 8)) add(q.wait * q.used / 60 + 5, 'warn', `${this.named(r, q)} gets a long line`, `${per(q.used)} went there and waited ${this.mins(q.wait)} on average, up to ${this.mins(q.waitMax)}. Longest line: ${Math.round(q.maxLine)} ${Math.round(q.maxLine) === 1 ? 'person' : 'people'}.` + (some(q.gaveUp || 0) ? ` ${per(q.gaveUp)} gave up waiting.` : ''));
        if (some(r.forced)) add(r.forced * 30, grade(r.forced), `${per(r.forced)} got stuck`, 'They could not find a way out, or were still inside an hour and a half after closing. Check the layout warnings.');
        if (!out.some(f => f.tone === 'bad' || f.tone === 'warn')) add(20, 'good', 'No real bottlenecks', `Average food line: ${this.mins(r.foodWait)}. ${r.hungry ? 'Hardly anybody' : 'Nobody'} left hungry.`);
        const rank = { bad: 0, warn: 1, good: 2, info: 3 };
        return out.sort((a, b) => rank[a.tone] - rank[b.tone] || b.score - a.score);
    }
};
if (typeof module !== 'undefined') module.exports = { Lab };
