// sim.js - agent-based simulation engine.
// Each Student is a small state machine:
//   ARRIVE -> (BROWSE?) -> TO_QUEUE -> IN_QUEUE -> TO_SEAT -> EATING
//   -> TO_DISH_RETURN(queue) -> [dessert | seconds | exit] -> EXITING
'use strict';

const DIETS = ['omnivore', 'vegetarian', 'vegan', 'halal', 'glutenfree'];
const DIET_COLORS = {
    omnivore: '#f2f2f2', vegetarian: '#7ce87c', vegan: '#2ecc40',
    halal: '#66c7ff', glutenfree: '#ffd166'
};

function canEat(diet, item) {
    switch (diet) {
        case 'vegan': return item.veg === 'vegan';
        case 'vegetarian': return item.veg !== 'meat';
        case 'halal': return item.veg !== 'meat' || item.halal;
        case 'glutenfree': return !!item.gf;
        default: return true;
    }
}

const Sim = {
    running: false,
    speed: 5,           // sim seconds per real second multiplier tiers set by UI
    t: 0,               // sim seconds since opening
    students: [],
    seats: [],          // {x,y,tableId,taken}
    rt: new Map(),      // stationId -> runtime {queue:[], served, waitSum, waitN, maxQ, reneged}
    stats: null,
    series: [],         // sampled time series for charts
    heat: null,         // Float32Array dwell-time heatmap
    heatCols: 0, heatRows: 0, heatCell: 50,
    spawnCarry: 0,
    hash: new Map(),    // spatial hash for neighbor lookups
    HASH_CELL: 60,

    reset() {
        this.t = 0;
        this.students = [];
        this.spawnCarry = 0;
        this.series = [];
        this.rt = new Map();
        for (const s of Layout.data.stations)
            this.rt.set(s.id, { queue: [], served: 0, waitSum: 0, waitN: 0, maxQ: 0, reneged: 0 });
        this.buildSeats();
        const d = Layout.data;
        this.heatCell = Math.max(30, Math.round(d.world.pxPerMeter));
        this.heatCols = Math.ceil(d.world.width / this.heatCell);
        this.heatRows = Math.ceil(d.world.height / this.heatCell);
        this.heat = new Float32Array(this.heatCols * this.heatRows);
        this.stats = { entered: 0, exited: 0, noSeatEvents: 0, visitSum: 0, visitN: 0 };
    },

    buildSeats() {
        this.seats = [];
        for (const t of Layout.data.tables) {
            for (const p of Layout.seatsForTable(t)) {
                // drop seats that generate inside an obstacle (wall-adjacent table edges)
                if (Nav.ready && Nav.isHardBlockedXY(p.x, p.y)) continue;
                this.seats.push({ x: p.x, y: p.y, tableId: t.id, taken: false });
            }
        }
    },

    // ---- arrivals ----
    arrivalRate(tSec) { // students per minute at sim time
        const s = Layout.settings;
        const bin = Math.floor(tSec / 60 / s.binMin);
        return s.arrivalRates[bin] || 0;
    },

    spawn() {
        const d = Layout.data;
        if (!d.entrances.length) return;
        const e = U.weightedChoice(d.entrances, en => en.weight || 1);
        const st = new Student(e.x + U.rand(-15, 15), e.y + U.rand(-15, 15));
        this.students.push(st);
        this.stats.entered++;
    },

    // ---- main step ----
    step(dt) {
        const s = Layout.settings;
        if (this.t >= s.durationMin * 60 && this.students.length === 0) {
            this.running = false;
            return;
        }
        // Poisson-ish arrivals
        if (this.t < s.durationMin * 60) {
            this.spawnCarry += this.arrivalRate(this.t) / 60 * dt;
            while (this.spawnCarry >= 1) { this.spawn(); this.spawnCarry -= 1; }
            if (this.spawnCarry > 0 && Math.random() < this.spawnCarry * 0.05) { /* keep fractional */ }
        }
        this.rebuildHash();
        for (const st of this.students) st.update(dt);
        this.serveStations(dt);
        // remove exited
        for (let i = this.students.length - 1; i >= 0; i--) {
            if (this.students[i].state === 'GONE') {
                this.stats.exited++;
                this.stats.visitSum += this.t - this.students[i].enterT;
                this.stats.visitN++;
                this.students.splice(i, 1);
            }
        }
        // heatmap dwell accumulation
        for (const st of this.students) {
            const c = U.clamp(Math.floor(st.x / this.heatCell), 0, this.heatCols - 1);
            const r = U.clamp(Math.floor(st.y / this.heatCell), 0, this.heatRows - 1);
            this.heat[r * this.heatCols + c] += dt;
        }
        this.t += dt;
        // time series sample every 10 sim-seconds
        if (!this._lastSample || this.t - this._lastSample >= 10) {
            this._lastSample = this.t;
            const qs = {};
            for (const stn of Layout.data.stations) qs[stn.id] = this.rt.get(stn.id).queue.length;
            this.series.push({
                t: this.t, inside: this.students.length,
                seated: this.students.filter(x => x.state === 'EATING').length, queues: qs
            });
            if (this.series.length > 4000) this.series.splice(0, 1000);
        }
    },

    // ---- station service ----
    serveStations(dt) {
        for (const stn of Layout.data.stations) {
            const rt = this.rt.get(stn.id);
            if (!rt) continue;
            rt.maxQ = Math.max(rt.maxQ, rt.queue.length);
            for (let i = 0; i < Math.min(stn.servers || 1, rt.queue.length); i++) {
                const a = rt.queue[i];
                if (!a.atSlot) continue;   // must physically reach the counter
                if (a.serviceT == null)
                    a.serviceT = Math.max(3, U.gauss(stn.serviceMean, stn.serviceSd));
                a.serviceT -= dt;
                if (a.serviceT <= 0) {
                    rt.served++;
                    rt.waitSum += this.t - a.queueEnterT;
                    rt.waitN++;
                    rt.queue.splice(i, 1);
                    this.reindexQueue(rt);
                    a.onServed(stn);
                    i--;
                }
            }
        }
    },
    reindexQueue(rt) {
        for (let i = 0; i < rt.queue.length; i++) {
            const a = rt.queue[i];
            if (a.qIndex !== i) { a.qIndex = i; a.atSlot = false; }
        }
    },
    queueSlot(stn, i) {
        return U.pointAlong(stn.queue, i * Layout.queueSpacing());
    },
    joinQueue(student, stn) {
        const rt = this.rt.get(stn.id);
        student.qStation = stn;
        student.qIndex = rt.queue.length;
        student.queueEnterT = this.t;
        student.serviceT = null;
        student.atSlot = false;
        rt.queue.push(student);
    },
    leaveQueue(student) {
        const stn = student.qStation;
        if (!stn) return;
        const rt = this.rt.get(stn.id);
        const i = rt.queue.indexOf(student);
        if (i >= 0) { rt.queue.splice(i, 1); this.reindexQueue(rt); }
        student.qStation = null;
    },

    // ---- station choice ----
    compatibleStations(diet, opts) {
        const out = [];
        for (const s of Layout.data.stations) {
            if (s.isDishReturn) continue;
            if (opts && opts.dessertOnly && !s.isDessert) continue;
            if (opts && opts.mealsOnly && (s.isDessert || this.isDrinks(s))) continue;
            if (s.menu.some(it => canEat(diet, it))) out.push(s);
        }
        return out;
    },
    isDrinks(s) { return /drink/i.test(s.name); },
    pickItem(diet, stn) {
        const ok = stn.menu.filter(it => canEat(diet, it));
        return U.weightedChoice(ok, it => it.pop || 1);
    },
    stationScore(student, stn) {
        const rt = this.rt.get(stn.id);
        const q = rt ? rt.queue.length : 0;
        const d = U.dist(student.x, student.y, stn.x + stn.w / 2, stn.y + stn.h / 2);
        const taste = student.taste[stn.id] || 1;
        const best = this.pickItem(student.diet, stn);
        return taste * 2 + (best ? (best.pop || 1) * 0.5 : 0) - q * 0.45 - d * 0.0008;
    },
    chooseStation(student, opts) {
        const cands = this.compatibleStations(student.diet, opts);
        if (!cands.length) return null;
        let best = null, bestScore = -Infinity;
        for (const s of cands) {
            const sc = this.stationScore(student, s) + U.rand(0, 0.6);
            if (sc > bestScore) { bestScore = sc; best = s; }
        }
        return best;
    },

    // ---- seats ----
    findSeat(student) {
        const free = [];
        for (const s of this.seats) if (!s.taken) free.push(s);
        if (!free.length) return null;
        // sample: prefer nearby seats with some noise (friends/preference)
        let best = null, bestScore = Infinity;
        const n = Math.min(40, free.length);
        for (let i = 0; i < n; i++) {
            const s = free[(Math.random() * free.length) | 0];
            const sc = U.dist(student.x, student.y, s.x, s.y) + U.rand(0, 500);
            if (sc < bestScore) { bestScore = sc; best = s; }
        }
        return best;
    },

    dishReturns() { return Layout.data.stations.filter(s => s.isDishReturn); },
    nearestExit(x, y) {
        let best = null, bd = Infinity;
        for (const e of Layout.data.exits) {
            const d = U.dist2(x, y, e.x, e.y);
            if (d < bd) { bd = d; best = e; }
        }
        return best || Layout.data.entrances[0];
    },

    // ---- spatial hash for separation steering ----
    rebuildHash() {
        this.hash.clear();
        for (const s of this.students) {
            const k = ((s.x / this.HASH_CELL) | 0) + ',' + ((s.y / this.HASH_CELL) | 0);
            let arr = this.hash.get(k);
            if (!arr) this.hash.set(k, arr = []);
            arr.push(s);
        }
    },
    neighbors(x, y) {
        const cx = (x / this.HASH_CELL) | 0, cy = (y / this.HASH_CELL) | 0;
        const out = [];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            const arr = this.hash.get((cx + dx) + ',' + (cy + dy));
            if (arr) out.push(...arr);
        }
        return out;
    },

    avgWait(stnId) {
        const rt = this.rt.get(stnId);
        return rt && rt.waitN ? rt.waitSum / rt.waitN : 0;
    },
    clockLabel() {
        const open = U.parseClock(Layout.settings.openTime) ?? 660;
        return U.fmtClock(open + this.t / 60);
    }
};

// ================= Student agent =================
class Student {
    constructor(x, y) {
        const set = Layout.settings;
        this.id = U.uid();
        this.x = x; this.y = y;
        this.vx = 0; this.vy = 0;
        this.enterT = Sim.t;
        this.diet = this.rollDiet();
        this.decisive = Math.random() < set.pDecisive;
        this.speed = U.gaussClamped(set.walkSpeed, 0.15, 0.7, 2.0) * Layout.data.world.pxPerMeter; // px/s
        this.patience = U.gaussClamped(set.patienceMin, set.patienceMin * 0.4, 2, 60) * 60; // sec
        this.eatTime = U.rand(set.eatMinMin, set.eatMaxMin) * 60;
        this.taste = {};   // per-station personal preference weight
        for (const s of Layout.data.stations) this.taste[s.id] = U.rand(0.3, 1.5);
        this.hasEatenMeal = false;
        this.item = null;
        this.seat = null;
        this.path = null; this.pathGoal = null;
        this.wait = 0;
        this.stuckT = 0;
        this.browseList = null;
        this.state = 'ARRIVE';
        this.qStation = null; this.qIndex = 0; this.atSlot = false; this.serviceT = null;
        this.dwell = 0;
    }

    rollDiet() {
        const mix = Layout.settings.dietMix;
        const entries = DIETS.map(d => ({ d, w: mix[d] || 0 }));
        return (U.weightedChoice(entries, e => e.w) || { d: 'omnivore' }).d;
    }

    color() { return DIET_COLORS[this.diet] || '#fff'; }

    // ---------- movement ----------
    setGoal(x, y) {
        this.pathGoal = { x, y };
        this.path = Nav.findPath(this.x, this.y, x, y);
        if (!this.path) this.path = [{ x, y }]; // unreachable: beeline (better than freezing)
        this.stuckT = 0;
    }

    followPath(dt, speedMul) {
        if (!this.path || !this.path.length) return true;
        const wp = this.path[0];
        const d = U.dist(this.x, this.y, wp.x, wp.y);
        const arriveR = this.path.length > 1 ? Nav.cell * 0.9 : 6;
        if (d < arriveR) {
            this.path.shift();
            if (!this.path.length) return true;
            return false;
        }
        // final approach may enter the wall-safety margin (seats and serve
        // points sit right next to furniture) but never a real obstacle
        this.steerTo(wp.x, wp.y, dt, speedMul || 1, this.path.length === 1);
        // stuck detection -> repath
        if (Math.hypot(this.vx, this.vy) < this.speed * 0.15) {
            this.stuckT += dt;
            if (this.stuckT > 2.5 && this.pathGoal) {
                this.setGoal(this.pathGoal.x, this.pathGoal.y);
            }
        } else this.stuckT = 0;
        return false;
    }

    steerTo(tx, ty, dt, speedMul, soft) {
        const blocked = soft ? (x, y) => Nav.isHardBlockedXY(x, y) : (x, y) => Nav.isBlockedXY(x, y);
        const R = Layout.agentRadius();
        let dx = tx - this.x, dy = ty - this.y;
        const d = Math.hypot(dx, dy) || 1;
        const sp = this.speed * (speedMul || 1);
        let sx = dx / d * sp, sy = dy / d * sp;

        // separation from neighbors
        let px = 0, py = 0;
        for (const o of Sim.neighbors(this.x, this.y)) {
            if (o === this) continue;
            const ox = this.x - o.x, oy = this.y - o.y;
            const od2 = ox * ox + oy * oy;
            const minD = R * 2.4;
            if (od2 < minD * minD && od2 > 0.01) {
                const od = Math.sqrt(od2);
                const push = (minD - od) / minD;
                px += ox / od * push * sp * 1.2;
                py += oy / od * push * sp * 1.2;
            }
        }
        sx += px; sy += py;

        // wall repulsion: don't step INTO obstacles. If we're already inside a
        // blocked cell (e.g. just stood up from a seat in the wall-safety
        // margin), movement stays free so we can walk back out.
        let nx = this.x + sx * dt, ny = this.y + sy * dt;
        if (!blocked(this.x, this.y) && blocked(nx, ny)) {
            if (!blocked(this.x + sx * dt, this.y)) ny = this.y;
            else if (!blocked(this.x, this.y + sy * dt)) nx = this.x;
            else { nx = this.x; ny = this.y; }
        }
        this.vx = (nx - this.x) / dt;
        this.vy = (ny - this.y) / dt;
        this.x = nx; this.y = ny;
    }

    // small drift while idle (looking around) that respects walls
    wander(dt) {
        if (!this._wanderT || this._wanderT <= 0) {
            this._wanderT = U.rand(0.6, 1.8);
            const a = U.rand(0, Math.PI * 2);
            this._wx = Math.cos(a); this._wy = Math.sin(a);
        }
        this._wanderT -= dt;
        const nx = this.x + this._wx * this.speed * 0.15 * dt;
        const ny = this.y + this._wy * this.speed * 0.15 * dt;
        if (!Nav.isBlockedXY(nx, ny)) { this.x = nx; this.y = ny; }
        else this._wanderT = 0;
    }

    // ---------- state machine ----------
    update(dt) {
        switch (this.state) {
            case 'ARRIVE': {
                if (this.decisive) {
                    const stn = Sim.chooseStation(this, { mealsOnly: true });
                    if (stn) this.goQueue(stn);
                    else this.goExit(); // nothing compatible at all
                } else {
                    // browsers survey a few stations before committing
                    const cands = Sim.compatibleStations(this.diet, { mealsOnly: true });
                    this.browseList = [];
                    const n = Math.min(cands.length, U.randInt(2, 3));
                    const shuffled = cands.slice().sort(() => Math.random() - 0.5);
                    this.browseList = shuffled.slice(0, n);
                    if (!this.browseList.length) { this.goExit(); break; }
                    this.nextBrowse();
                }
                break;
            }
            case 'BROWSE_WALK': {
                if (this.followPath(dt)) {
                    this.state = 'BROWSE_LOOK';
                    this.dwell = U.rand(2, 6);
                }
                break;
            }
            case 'BROWSE_LOOK': {
                this.dwell -= dt;
                this.wander(dt);
                if (this.dwell <= 0) {
                    if (this.browseList.length) this.nextBrowse();
                    else {
                        const stn = Sim.chooseStation(this, { mealsOnly: true });
                        if (stn) this.goQueue(stn); else this.goExit();
                    }
                }
                break;
            }
            case 'TO_QUEUE': {
                // walk to the current tail slot (it may move as the line advances)
                const stn = this.qStation;
                const slot = Sim.queueSlot(stn, this.qIndex);
                if (U.dist2(slot.x, slot.y, this.pathGoal.x, this.pathGoal.y) > 40 * 40)
                    this.setGoal(slot.x, slot.y);
                if (this.followPath(dt)) this.state = 'IN_QUEUE';
                break;
            }
            case 'IN_QUEUE': {
                const stn = this.qStation;
                const slot = Sim.queueSlot(stn, this.qIndex);
                const d = U.dist(this.x, this.y, slot.x, slot.y);
                if (d > 5) {
                    // shuffle along the queue path directly (path is queue-shaped already)
                    this.steerTo(slot.x, slot.y, dt, 0.5, true);
                    this.atSlot = d < Nav.cell;
                } else this.atSlot = true;
                // renege if waiting way too long and not currently being served
                if (this.qIndex >= (stn.servers || 1) &&
                    Sim.t - this.queueEnterT > this.patience) {
                    Sim.rt.get(stn.id).reneged++;
                    Sim.leaveQueue(this);
                    const other = Sim.chooseStation(this, this.hasEatenMeal ? {} : { mealsOnly: true });
                    if (other && other !== stn) this.goQueue(other);
                    else this.goExit();
                }
                break;
            }
            case 'TO_SEAT': {
                if (this.followPath(dt)) {
                    this.state = 'EATING';
                    this.dwell = this.purpose === 'dessert' ? U.rand(3, 7) * 60 : this.eatTime;
                }
                break;
            }
            case 'SEAT_SEARCH_WAIT': {
                this.dwell -= dt;
                this.wander(dt);
                if (this.dwell <= 0) this.trySeat();
                break;
            }
            case 'EATING': {
                this.dwell -= dt;
                if (this.dwell <= 0) {
                    if (this.seat) { this.seat.taken = false; this.seat = null; }
                    if (this.purpose === 'dessert') { this.goExit(); break; } // cone - no dishes
                    const drs = Sim.dishReturns();
                    if (drs.length) {
                        let best = drs[0], bd = Infinity;
                        for (const d of drs) {
                            const dd = U.dist2(this.x, this.y, d.x + d.w / 2, d.y + d.h / 2);
                            if (dd < bd) { bd = dd; best = d; }
                        }
                        this.goQueue(best);
                    } else this.afterDishes();
                }
                break;
            }
            case 'EXITING': {
                if (this.followPath(dt)) this.state = 'GONE';
                break;
            }
        }
    }

    nextBrowse() {
        const stn = this.browseList.shift();
        const rt = Sim.rt.get(stn.id);
        const vantage = U.pointAlong(stn.queue, (rt.queue.length + 2) * Layout.queueSpacing());
        this.setGoal(vantage.x, vantage.y);
        this.state = 'BROWSE_WALK';
    }

    goQueue(stn) {
        Sim.joinQueue(this, stn);
        const slot = Sim.queueSlot(stn, this.qIndex);
        this.setGoal(slot.x, slot.y);
        this.state = 'TO_QUEUE';
    }

    onServed(stn) {
        this.qStation = null;
        if (stn.isDishReturn) { this.afterDishes(); return; }
        this.item = Sim.pickItem(this.diet, stn);
        if (stn.isDessert) {
            this.purpose = 'dessert';
            // some eat the cone on the way out, some sit back down briefly
            if (Math.random() < 0.5) { this.goExit(); return; }
            this.trySeat();
            return;
        }
        if (Sim.isDrinks(stn) && this.purpose === 'meal-drink') {
            // already had food; drink grabbed on the way to a seat
            this.trySeat(); return;
        }
        this.purpose = 'meal';
        this.hasEatenMeal = true;
        // 35% swing by a drinks station before sitting
        const drinks = Layout.data.stations.filter(s => Sim.isDrinks(s) && !s.isDishReturn);
        if (drinks.length && Math.random() < 0.35) {
            this.purpose = 'meal-drink';
            let best = drinks[0], bd = Infinity;
            for (const d of drinks) {
                const dd = U.dist2(this.x, this.y, d.x + d.w / 2, d.y + d.h / 2);
                if (dd < bd) { bd = dd; best = d; }
            }
            this.goQueue(best);
            return;
        }
        this.trySeat();
    }

    trySeat() {
        const seat = Sim.findSeat(this);
        if (!seat) {
            Sim.stats.noSeatEvents++;
            this.state = 'SEAT_SEARCH_WAIT';
            this.dwell = U.rand(6, 15);
            return;
        }
        seat.taken = true;
        this.seat = seat;
        this.setGoal(seat.x, seat.y);
        this.state = 'TO_SEAT';
    }

    afterDishes() {
        const set = Layout.settings;
        const r = Math.random();
        if (r < set.pDessert) {
            const stn = Sim.chooseStation(this, { dessertOnly: true });
            if (stn) { this.goQueue(stn); return; }
        } else if (r < set.pDessert + set.pSeconds) {
            const stn = Sim.chooseStation(this, { mealsOnly: true });
            if (stn) { this.purpose = 'seconds'; this.goQueue(stn); return; }
        }
        this.goExit();
    }

    goExit() {
        if (this.seat) { this.seat.taken = false; this.seat = null; }
        const e = Sim.nearestExit(this.x, this.y);
        this.setGoal(e.x, e.y);
        this.state = 'EXITING';
    }
}
