// A lunch rush in the traced hall, checked on every step.
const test = require('node:test'), assert = require('node:assert');
const { DefaultLayouts, audit } = require('./helpers.js');
const { solidGround, everyoneHome, smooth } = require('./checks.js');

const RUSH = { durationMin: 45, arrivalRates: [6, 11, 8] };

test('traced hall, lunch rush', () => {
    const A = audit(DefaultLayouts.secondFloorOnly(), RUSH, { seed: 1 });
    solidGround(A); everyoneHome(A); smooth(A);
    assert.ok(A.result.idlePct < 12, `counters idle ${A.result.idlePct}% of the time while people wait`);
    assert.ok(A.result.together > 0.95, `friends sit together: ${A.result.together}`);
    assert.ok(A.result.detour < 1.1 && A.result.detour95 < 1.35, `detours ${A.result.detour} / ${A.result.detour95}`);
});
