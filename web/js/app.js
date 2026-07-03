// app.js - bootstrap, main loop, UI wiring, arrivals editor, charts
'use strict';

const App = {
    mode: 'sim',        // 'sim' | 'edit'
    speedTiers: [1, 5, 15, 60],
    speedIdx: 1,
    lastFrame: 0,
    navDirty: false,
    navTimer: null,

    init() {
        Layout.init();
        Nav.build();
        Sim.reset();

        const canvas = document.getElementById('view');
        Render.init(canvas);
        this.resize();
        window.addEventListener('resize', () => this.resize());

        // rebuild nav grid (debounced) whenever the layout changes
        Layout.onChange.push(() => {
            clearTimeout(this.navTimer);
            this.navTimer = setTimeout(() => {
                Nav.build();
                if (!Sim.running) Sim.buildSeats();
            }, 250);
        });

        this.bindCanvas(canvas);
        this.bindUI();
        this.renderArrivalEditor();
        this.updateToolButtons();
        this.setMode('sim');
        requestAnimationFrame(t => this.frame(t));
    },

    resize() {
        const canvas = Render.canvas;
        const holder = canvas.parentElement;
        canvas.width = holder.clientWidth;
        canvas.height = holder.clientHeight;
        Render.fit();
    },

    // ---------- main loop ----------
    frame(t) {
        const dtReal = Math.min(0.1, (t - this.lastFrame) / 1000 || 0.016);
        this.lastFrame = t;
        if (Sim.running) {
            const simDt = dtReal * this.speedTiers[this.speedIdx];
            const STEP = 0.1; // fixed sim step (s)
            let acc = (this._acc || 0) + simDt;
            let guard = 0;
            while (acc >= STEP && guard < 600) { Sim.step(STEP); acc -= STEP; guard++; }
            this._acc = acc;
        }
        Render.draw();
        this.updateHUD();
        if ((this._statTick = (this._statTick || 0) + 1) % 15 === 0) this.renderStats();
        requestAnimationFrame(tt => this.frame(tt));
    },

    // ---------- canvas input ----------
    bindCanvas(canvas) {
        let panning = false, panStart = null, spaceDown = false;

        window.addEventListener('keydown', e => {
            if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
                spaceDown = true; e.preventDefault();
            }
            if (this.mode === 'edit' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement))
                Editor.onKey(e);
        });
        window.addEventListener('keyup', e => { if (e.code === 'Space') spaceDown = false; });

        canvas.addEventListener('contextmenu', e => e.preventDefault());
        canvas.addEventListener('mousedown', e => {
            const w = Render.toWorld(e.offsetX, e.offsetY);
            const panButton = e.button === 1 || (e.button === 0 && (spaceDown || this.mode === 'sim'));
            if (panButton) {
                panning = true;
                panStart = { x: e.offsetX, y: e.offsetY, vx: Render.view.x, vy: Render.view.y };
            } else if (this.mode === 'edit') {
                Editor.onDown(w, e);
            }
        });
        canvas.addEventListener('mousemove', e => {
            if (panning) {
                Render.view.x = panStart.vx - (e.offsetX - panStart.x) / Render.view.scale;
                Render.view.y = panStart.vy - (e.offsetY - panStart.y) / Render.view.scale;
                return;
            }
            if (this.mode === 'edit') Editor.onMove(Render.toWorld(e.offsetX, e.offsetY));
        });
        window.addEventListener('mouseup', e => {
            if (panning) { panning = false; return; }
            if (this.mode === 'edit') {
                const rect = canvas.getBoundingClientRect();
                Editor.onUp(Render.toWorld(e.clientX - rect.left, e.clientY - rect.top));
            }
        });
        canvas.addEventListener('dblclick', () => { if (this.mode === 'edit') Editor.onDblClick(); });
        canvas.addEventListener('wheel', e => {
            e.preventDefault();
            const w = Render.toWorld(e.offsetX, e.offsetY);
            const f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
            const v = Render.view;
            v.scale = U.clamp(v.scale * f, 0.05, 4);
            v.x = w.x - e.offsetX / v.scale;
            v.y = w.y - e.offsetY / v.scale;
        }, { passive: false });
    },

    // ---------- UI ----------
    bindUI() {
        const $ = id => document.getElementById(id);

        $('btn-mode-sim').addEventListener('click', () => this.setMode('sim'));
        $('btn-mode-edit').addEventListener('click', () => this.setMode('edit'));

        $('btn-play').addEventListener('click', () => {
            Sim.running = !Sim.running;
            $('btn-play').textContent = Sim.running ? '⏸ Pause' : '▶ Run';
        });
        $('btn-restart').addEventListener('click', () => {
            Sim.reset();
            Sim.running = true;
            $('btn-play').textContent = '⏸ Pause';
        });
        $('btn-speed').addEventListener('click', () => {
            this.speedIdx = (this.speedIdx + 1) % this.speedTiers.length;
            $('btn-speed').textContent = '×' + this.speedTiers[this.speedIdx];
        });
        $('btn-fit').addEventListener('click', () => Render.fit());

        // overlays
        $('chk-heat').addEventListener('change', e => Render.showHeat = e.target.checked);
        $('chk-seats').addEventListener('change', e => Render.showSeats = e.target.checked);
        $('chk-labels').addEventListener('change', e => Render.showLabels = e.target.checked);
        $('chk-grid').addEventListener('change', e => Render.showGrid = e.target.checked);
        $('rng-opacity').addEventListener('input', e => {
            Layout.data.image.opacity = +e.target.value;
            Layout.save();
        });
        $('rng-opacity').value = Layout.data.image.opacity;

        // editor tools
        document.querySelectorAll('[data-tool]').forEach(btn =>
            btn.addEventListener('click', () => Editor.setTool(btn.dataset.tool)));

        // layout I/O
        $('btn-export').addEventListener('click', () =>
            U.downloadText('dining-hall-layout.json', Layout.exportJSON()));
        $('file-import').addEventListener('change', e => {
            const f = e.target.files[0];
            if (!f) return;
            f.text().then(txt => {
                try { Layout.importJSON(txt); Render.loadImage(); Sim.reset(); this.renderArrivalEditor(); }
                catch (err) { alert('Import failed: ' + err.message); }
            });
            e.target.value = '';
        });
        $('file-image').addEventListener('change', e => {
            const f = e.target.files[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = () => {
                const img = new Image();
                img.onload = () => {
                    Layout.data.image.src = reader.result;
                    Layout.data.world.width = img.naturalWidth;
                    Layout.data.world.height = img.naturalHeight;
                    Layout.changed();
                    Render.loadImage();
                    Render.fit();
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(f);
            e.target.value = '';
        });
        $('btn-reset-layout').addEventListener('click', () => {
            if (confirm('Reset layout and settings to the built-in default? Your edits will be lost.')) {
                Layout.resetToDefault();
                Render.loadImage();
                Sim.reset();
                this.renderArrivalEditor();
            }
        });

        // settings inputs
        const set = Layout.settings;
        const bindNum = (id, key) => {
            const el = $(id);
            el.value = set[key];
            el.addEventListener('input', () => { set[key] = +el.value; Layout.save(); });
        };
        $('inp-open').value = set.openTime;
        $('inp-open').addEventListener('input', () => {
            if (U.parseClock($('inp-open').value) != null) { set.openTime = $('inp-open').value; Layout.save(); }
        });
        bindNum('inp-duration', 'durationMin');
        $('inp-duration').addEventListener('change', () => this.renderArrivalEditor());
        const ppm = $('inp-ppm');
        ppm.value = Layout.data.world.pxPerMeter;
        ppm.addEventListener('input', () => {
            Layout.data.world.pxPerMeter = U.clamp(+ppm.value || 50, 5, 500);
            Layout.changed();
        });
        bindNum('inp-eatmin', 'eatMinMin');
        bindNum('inp-eatmax', 'eatMaxMin');
        bindNum('inp-patience', 'patienceMin');
        const bindPct = (id, key) => {
            const el = $(id);
            el.value = Math.round(set[key] * 100);
            el.addEventListener('input', () => { set[key] = U.clamp(+el.value, 0, 100) / 100; Layout.save(); });
        };
        bindPct('inp-decisive', 'pDecisive');
        bindPct('inp-dessert', 'pDessert');
        bindPct('inp-seconds', 'pSeconds');

        // diet mix
        for (const d of DIETS) {
            const el = $('diet-' + d);
            if (!el) continue;
            el.value = set.dietMix[d] || 0;
            el.addEventListener('input', () => { set.dietMix[d] = +el.value; Layout.save(); });
        }

        // arrivals CSV
        $('file-csv').addEventListener('change', e => {
            const f = e.target.files[0];
            if (!f) return;
            f.text().then(txt => this.importArrivalCSV(txt));
            e.target.value = '';
        });

        window.addEventListener('beforeunload', () => Layout.save());
    },

    setMode(m) {
        this.mode = m;
        document.getElementById('btn-mode-sim').classList.toggle('active', m === 'sim');
        document.getElementById('btn-mode-edit').classList.toggle('active', m === 'edit');
        document.getElementById('edit-panel').style.display = m === 'edit' ? '' : 'none';
        document.getElementById('sim-panel').style.display = m === 'sim' ? '' : 'none';
        if (m === 'edit') { Sim.running = false; document.getElementById('btn-play').textContent = '▶ Run'; }
        this.setHint(m === 'edit' ? Editor.toolHint() : 'Drag to pan, scroll to zoom. Hit ▶ Run to start the service.');
    },

    updateToolButtons() {
        document.querySelectorAll('[data-tool]').forEach(btn =>
            btn.classList.toggle('active', btn.dataset.tool === Editor.tool));
    },

    setHint(text) { document.getElementById('hint').textContent = text; },

    updateHUD() {
        const $ = id => document.getElementById(id);
        $('hud-clock').textContent = Sim.clockLabel();
        $('hud-inside').textContent = Sim.students.length;
        $('hud-entered').textContent = Sim.stats ? Sim.stats.entered : 0;
    },

    // ---------- stats panel ----------
    renderStats() {
        if (this.mode !== 'sim') return;
        const el = document.getElementById('stats');
        if (!el) return;
        const s = Sim.stats;
        const seatsTotal = Sim.seats.length;
        const seatsUsed = Sim.seats.filter(x => x.taken).length;
        const eating = Sim.students.filter(x => x.state === 'EATING').length;
        const queueing = Sim.students.filter(x => x.state === 'IN_QUEUE' || x.state === 'TO_QUEUE').length;

        let rows = '';
        const stns = Layout.data.stations.slice().sort((a, b) =>
            (Sim.rt.get(b.id)?.queue.length || 0) - (Sim.rt.get(a.id)?.queue.length || 0));
        let worst = null, worstWait = 0;
        for (const stn of stns) {
            const rt = Sim.rt.get(stn.id);
            if (!rt) continue;
            const avg = Sim.avgWait(stn.id);
            if (avg > worstWait && !stn.isDishReturn) { worstWait = avg; worst = stn; }
            rows += `<tr>
                <td><span class="dot" style="background:${stn.color}"></span>${U.escapeHtml(stn.name)}</td>
                <td>${rt.queue.length}</td>
                <td>${rt.maxQ}</td>
                <td>${rt.waitN ? U.fmtDur(avg) : '-'}</td>
                <td>${rt.served}</td>
                <td>${rt.reneged || 0}</td>
            </tr>`;
        }
        el.innerHTML = `
            <div class="stat-grid">
                <div class="stat"><b>${s.entered}</b><span>entered</span></div>
                <div class="stat"><b>${s.exited}</b><span>exited</span></div>
                <div class="stat"><b>${queueing}</b><span>in line</span></div>
                <div class="stat"><b>${eating}</b><span>eating</span></div>
                <div class="stat"><b>${seatsUsed}/${seatsTotal}</b><span>seats used</span></div>
                <div class="stat"><b>${s.visitN ? U.fmtDur(s.visitSum / s.visitN) : '-'}</b><span>avg visit</span></div>
                <div class="stat"><b>${s.noSeatEvents}</b><span>seat-search fails</span></div>
                <div class="stat"><b>${worst ? U.escapeHtml(worst.name) : '-'}</b><span>worst wait ${worst ? '(' + U.fmtDur(worstWait) + ')' : ''}</span></div>
            </div>
            <table class="stat-table">
                <tr><th>Station</th><th>Q</th><th>peak</th><th>avg wait</th><th>served</th><th>bailed</th></tr>
                ${rows}
            </table>`;
        this.drawChart();
    },

    drawChart() {
        const cv = document.getElementById('chart');
        if (!cv) return;
        const ctx = cv.getContext('2d');
        const W = cv.width = cv.clientWidth, H = cv.height = 150;
        ctx.clearRect(0, 0, W, H);
        const series = Sim.series;
        if (series.length < 2) return;
        const tMax = Math.max(series[series.length - 1].t, 60);
        // top 5 stations by peak queue + total inside
        const stns = Layout.data.stations.slice()
            .sort((a, b) => (Sim.rt.get(b.id)?.maxQ || 0) - (Sim.rt.get(a.id)?.maxQ || 0))
            .slice(0, 5);
        let yMax = 10;
        for (const p of series) {
            if (p.inside > yMax) yMax = p.inside;
        }
        const px = t => t / tMax * (W - 8) + 4;
        const py = v => H - 6 - v / yMax * (H - 14);

        const line = (getV, color, width) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = width || 1.5;
            ctx.beginPath();
            let first = true;
            for (const p of series) {
                const x = px(p.t), y = py(getV(p));
                if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
            }
            ctx.stroke();
        };
        line(p => p.inside, 'rgba(255,255,255,0.9)', 2);
        line(p => p.seated, 'rgba(255,255,255,0.35)', 1);
        for (const stn of stns) line(p => (p.queues[stn.id] || 0), stn.color, 1.5);

        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillText(`inside (white) / seated (grey) / station queues - y max ${yMax}`, 8, 12);
    },

    // ---------- arrivals ----------
    renderArrivalEditor() {
        const set = Layout.settings;
        const nBins = Math.max(1, Math.ceil(set.durationMin / set.binMin));
        while (set.arrivalRates.length < nBins) set.arrivalRates.push(0);
        set.arrivalRates.length = nBins;

        const cv = document.getElementById('arrivals');
        const draw = () => {
            const ctx = cv.getContext('2d');
            const W = cv.width = cv.clientWidth, H = cv.height = 110;
            ctx.clearRect(0, 0, W, H);
            const maxRate = Math.max(12, ...set.arrivalRates);
            const bw = W / nBins;
            const open = U.parseClock(set.openTime) ?? 660;
            for (let i = 0; i < nBins; i++) {
                const h = set.arrivalRates[i] / maxRate * (H - 26);
                ctx.fillStyle = '#e94560';
                ctx.fillRect(i * bw + 1, H - 16 - h, bw - 2, h);
            }
            ctx.fillStyle = 'rgba(255,255,255,0.65)';
            ctx.font = '10px system-ui, sans-serif';
            for (let i = 0; i <= nBins; i += Math.max(1, Math.round(60 / set.binMin))) {
                ctx.fillText(U.fmtClock(open + i * set.binMin), i * bw + 2, H - 4);
            }
            const total = Math.round(set.arrivalRates.reduce((a, r) => a + r * set.binMin, 0));
            ctx.textAlign = 'right';
            ctx.fillText(`~${total} students total - drag bars to edit (students/min)`, W - 4, 10);
            ctx.textAlign = 'left';
        };
        draw();
        this._drawArrivals = draw;

        if (!cv._bound) {
            cv._bound = true;
            let dragging = false;
            const apply = e => {
                const rect = cv.getBoundingClientRect();
                const x = e.clientX - rect.left, y = e.clientY - rect.top;
                const nb = Math.max(1, Math.ceil(Layout.settings.durationMin / Layout.settings.binMin));
                const i = U.clamp(Math.floor(x / (rect.width / nb)), 0, nb - 1);
                const maxRate = 20;
                const v = U.clamp((1 - (y - 8) / (rect.height - 26)) * maxRate, 0, maxRate);
                Layout.settings.arrivalRates[i] = Math.round(v * 2) / 2;
                Layout.save();
                this._drawArrivals();
            };
            cv.addEventListener('mousedown', e => { dragging = true; apply(e); });
            window.addEventListener('mousemove', e => { if (dragging) apply(e); });
            window.addEventListener('mouseup', () => dragging = false);
        }
    },

    // CSV: "HH:MM,count" per line - count = students arriving in that period
    // (period inferred from consecutive timestamps; falls back to the bin size).
    importArrivalCSV(text) {
        const set = Layout.settings;
        const open = U.parseClock(set.openTime) ?? 660;
        const rows = [];
        for (const line of text.split(/\r?\n/)) {
            const m = /^\s*(\d{1,2}:\d{2})\s*[,;\t]\s*([\d.]+)/.exec(line);
            if (m) rows.push({ min: U.parseClock(m[1]), count: +m[2] });
        }
        if (rows.length < 1) { alert('No rows recognized. Expected lines like "11:15, 42" (time, students in that interval).'); return; }
        rows.sort((a, b) => a.min - b.min);
        const period = rows.length > 1 ? Math.max(1, rows[1].min - rows[0].min) : set.binMin;
        const nBins = Math.max(1, Math.ceil(set.durationMin / set.binMin));
        const rates = new Array(nBins).fill(0);
        for (const r of rows) {
            const t = r.min - open;
            if (t < 0 || t >= set.durationMin) continue;
            const rate = r.count / period; // students per minute
            const b0 = Math.floor(t / set.binMin), b1 = Math.min(nBins - 1, Math.floor((t + period - 1) / set.binMin));
            for (let b = b0; b <= b1; b++) rates[b] = rate;
        }
        set.arrivalRates = rates;
        Layout.save();
        this.renderArrivalEditor();
        alert(`Imported ${rows.length} rows (detected ${period}-minute intervals).`);
    }
};

window.addEventListener('DOMContentLoaded', () => App.init());
