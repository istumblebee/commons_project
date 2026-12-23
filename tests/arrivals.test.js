// The arrivals chart is a head count.
const test = require('node:test'), assert = require('node:assert');
const { E, smallRoom, DefaultLayouts } = require('./helpers.js');
// students who came in, per stretch of the chart (a group belongs to the stretch its first member came in)
function count(settings, seed, dt, layout, during) {
    const s = new E.Sim(layout || smallRoom(), { eatMinMin: 1, eatMaxMin: 2, ...settings }, { seed }), seen = new Set(), start = new Map(), at = [], bins = []; s.sizes = {};
    while (!s.done && s.time < s.settings.durationMin * 60 + 30) { s.step(dt || 0.2); if (during) during(s); for (const a of s.agents) if (!seen.has(a.id)) { seen.add(a.id); if (!start.has(a.party)) { start.set(a.party, a.inT); s.sizes[a.party.size] = (s.sizes[a.party.size] || 0) + 1; } at.push(a.inT); const k = Math.floor((start.get(a.party) + 1e-6) / 60 / s.settings.binMin); bins[k] = (bins[k] || 0) + 1; } }
    return { s, at, bins: Array.from({ length: Math.ceil(s.settings.durationMin / s.settings.binMin) }, (_, i) => bins[i] || 0) };
}
const sum = a => a.reduce((x, y) => x + y, 0);

test('as many students as the chart says, in total and in every stretch, groups included', () => {
    const real = [3, 11, 26, 44, 71, 38, 0, 19, 5, 1]; // counts per 10 minutes
    for (const pGroup of [0, 0.45, 1]) for (const seed of [1, 2, 3]) {
        const { s, bins } = count({ durationMin: 100, binMin: 10, arrivalRates: real.map(n => n / 10), pGroup }, seed);
        assert.equal(s.stats.entered, sum(real), `groups ${pGroup}, seed ${seed}`);
        real.forEach((n, i) => assert.ok(Math.abs(bins[i] - n) <= 4, `groups ${pGroup}, seed ${seed}, stretch ${i}: ${bins[i]} of ${n}`));
        assert.equal(bins[6], 0);
        if (pGroup === 0) assert.deepEqual(bins, real);
    }
    for (const [o, n] of [[{ durationMin: 25, binMin: 10, arrivalRates: [2, 2, 2] }, 50], [{ durationMin: 20, binMin: 1, arrivalRates: Array(20).fill(0.35) }, 7], [{ durationMin: 30, binMin: 30, arrivalRates: [0.1] }, 3], [{ durationMin: 30, arrivalRates: [0, 0] }, 0], [{ durationMin: 45, arrivalRates: [2] }, 30]]) assert.equal(count(o, 4).s.stats.entered, n);
});

test('the moments and the groups differ from day to day, but not with the step size', () => {
    const S = { durationMin: 60, arrivalRates: [4, 6, 5, 2] }, a = count(S, 1), b = count(S, 2), c = count(S, 1, 0.1);
    assert.equal(a.s.stats.entered, b.s.stats.entered); assert.notDeepEqual(a.s.sizes, b.s.sizes);
    assert.ok(a.at.filter((t, i) => Math.abs(t - b.at[i]) > 5).length > a.at.length * 0.5); assert.deepEqual(a.s.sizes, c.s.sizes);
    // like people, not like a clock: some quiet minutes, some busy ones
    const m = Array(60).fill(0); for (const t of a.at) m[Math.min(59, Math.floor(t / 60))]++; assert.ok(Math.max(...m) >= 8 && Math.min(...m) <= 1);
    assert.ok(Math.abs((a.s.sizes[1] || 0) / sum(Object.values(a.s.sizes)) - 0.55) < 0.15);
});

test('waits still vary from day to day, so the lab can tell luck from improvement', () => {
    const w = [1, 2, 3, 4].map(seed => E.run(DefaultLayouts.commons(), { durationMin: 45, arrivalRates: [8, 16, 10] }, { seed, dt: 0.25 }).report().avgWaitTotal), m = sum(w) / 4;
    assert.ok(Math.max(...w) - Math.min(...w) > m * 0.03, w.map(v => v.toFixed(0)).join(' '));
});

test('changing the chart while it runs: from then on the new numbers count', () => {
    const { s } = count({ durationMin: 40, binMin: 20, arrivalRates: [3, 3] }, 5, 0.2, null, q => { if (q.time > 600 && !q.did) { q.did = 1; q.settings.arrivalRates = [6, 1]; } });
    assert.ok(Math.abs(s.stats.entered - (30 + 60 + 20)) <= 8, s.stats.entered + ' students');
});
