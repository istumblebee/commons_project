// What must hold for any audited run. Kept apart from the numbers in the auditor.
const assert = require('node:assert');
const why = (A, k) => `${k}:\n  ${(A.examples[k] || []).join('\n  ')}`;

// bodies stay out of walls, nobody jumps, nothing is leaked or double-booked
function solidGround(A) {
    const r = A.result;
    assert.equal(r.insideSolid, 0, why(A, 'inside'));
    assert.equal(r.crossedSolid, 0, why(A, 'crossed'));
    assert.ok(r.minClear > 0.13, `someone got within ${r.minClear} m of ${A.worst}`);
    assert.equal(r.teleports, 0, why(A, 'teleports'));
    assert.equal(r.floorJump, 0, why(A, 'floorJump'));
    assert.ok(r.tooFast <= 5, why(A, 'fast'));
    assert.equal(r.leaks, 0, why(A, 'leaks'));
    assert.equal(r.lineSwaps, 0, why(A, 'lineSwap'));
    assert.equal(r.liftOver, 0, why(A, 'liftOver'));
}
function everyoneHome(A) {
    const s = A.sim, r = s.report();
    assert.ok(s.done && r.forced === 0, `${r.forced} people never got out`);
    assert.equal(r.left, r.entered); assert.equal(r.fed + r.hungry, r.entered);
    for (const q of s.seats) assert.equal(q.who, null);
    for (const q of s.stations) { assert.equal(q.line.members.length, 0); for (const p of q.spots) assert.equal(p.who, null); }
}
// how it looks: nobody dithers, freezes, or stands inside someone else
function smooth(A) {
    const r = A.result;
    assert.equal(r.frozen, 0, why(A, 'frozen'));
    assert.ok(r.stuckPct < 2.5, `stuck ${r.stuckPct}% of walking time, worst ${A.longest}`);
    assert.ok(r.reversalsPerMin < 1.2, `${r.reversalsPerMin} about-turns a minute`);
    assert.ok(r.overlapSecPerHour < 90, `${r.overlapSecPerHour} s of overlap per hour walked`);
    assert.ok(r.deepSecPerHour < 8, r.deepSecPerHour + " s/h " + why(A, 'deep'));
}
module.exports = { solidGround, everyoneHome, smooth };
