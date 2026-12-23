// Far more people than the hall is meant for: slow is fine, gridlock is not.
const test = require('node:test'), assert = require('node:assert');
const { DefaultLayouts, audit } = require('./helpers.js');
const { solidGround, everyoneHome } = require('./checks.js');

test('four times the usual crowd', () => {
    const A = audit(DefaultLayouts.secondFloorOnly(), { durationMin: 18, arrivalRates: [30, 40] }, { seed: 1, dt: 0.2 }), r = A.result;
    solidGround(A); everyoneHome(A);
    assert.ok(r.people > 500);
    assert.ok(r.stuckPct < 8, `stuck ${r.stuckPct}%`);
    assert.ok(r.longestStuck < 120, `stuck for ${r.longestStuck} s: ${A.longest}`);
});
