'use strict';
/*
 * DefaultLayouts - the dining hall traced from assets/floorplan.png (3125 x 2600 px),
 * as version 3 layouts (schema: docs/ARCHITECTURE.md). No dependencies.
 *
 *   DefaultLayouts.commons()   one floor, exactly what the plan shows
 *   DefaultLayouts.twoFloor()  the same hall plus an INVENTED upstairs
 *
 * Every call builds a new object, so callers may modify the result.
 *
 * HOW IT WAS TRACED
 * Counters, tables and walls were measured from the pixels by colour, not placed by
 * eye. Table angles are the measured ones. The table size is the outer edge of the
 * drawn outline.
 *
 * SCALE: 50 px = 1 m
 * The plan has no scale bar. Chairs along the long tables are drawn 29-32 px apart.
 * At 50 px/m that is 0.58-0.64 m per chair, the normal spacing for dining chairs.
 * It also makes the long tables 1.0 m wide, the two-tops 0.7 m square and the
 * stairs 2.6 m wide, all believable. If a real measurement turns up, change PX_PER_M.
 *
 * THINGS THE PLAN LEAVES OPEN
 * - The thin light-grey lines around the lounges and long tables on the left
 *   (x = 957 above y = 767; x = 808 and y = 1440 lower down) have no gap in them.
 *   Taken as walls they would seal that seating off, so they are treated as a change
 *   of floor finish and are not walls.
 * - The dark-grey lines around the centre room are treated as walls, except where
 *   the thick black wall beside them has a gap: those three gaps are the doorways.
 */
const DefaultLayouts = (() => {
    const W = 3125, H = 2600, PX_PER_M = 50;

    const P = (...xy) => {
        const pts = [];
        for (let i = 0; i < xy.length; i += 2) pts.push({ x: xy[i], y: xy[i + 1] });
        return pts;
    };

    // ---- small builders; `list` is the floor array being filled ----
    const rectWall = (list, id, x, y, w, h, extra) =>
        list.push(Object.assign({ id: 'wl-' + id, kind: 'rect', x, y, w, h, rot: 0 }, extra));
    const lineWall = (list, id, thick, pts, extra) =>
        list.push(Object.assign({ id: 'wl-' + id, kind: 'line', pts, thick }, extra));

    // Tables are given by their CENTRE, because that is what was measured.
    const tableMaker = (list, prefix) => (cx, cy, w, h, rot, seats, sides, shape) =>
        list.push({
            id: prefix + (list.length + 1), x: cx - w / 2, y: cy - h / 2, w, h,
            rot, shape: shape || 'rect', seats, sides: sides || 'nesw'
        });

    const station = (id, name, color, kind, box, servers, serviceMean, serviceSd, queue, menu) => ({
        id: 'st-' + id, name, color, kind,
        x: box[0], y: box[1], w: box[2], h: box[3], rot: 0,
        servers, serviceMean, serviceSd, closed: false, queue, menu
    });

    const dish = (name, veg, gf, halal, pop) => ({ name, veg, gf, halal, pop });
    const drinksMenu = () => [dish('Fountain Drink', 'vegan', true, true, 2)];
    const iceCreamMenu = () => [
        dish('Soft Serve Cone', 'vegetarian', true, true, 3),
        dish('Vegan Sorbet', 'vegan', true, true, 1)
    ];

    // Stairwells on the plan (px). The two halves of each flight meet at the
    // landing marked with a dark green strip.
    const LEFT = { x: 817, w: 131, top: 785, landing: 989, bottom: 1187 };
    const RIGHT = { x: 2388, w: 141, top: 765, landing: 967, bottom: 1178 };
    const ELEVATOR = { x: 2488, y: 1260, w: 70, h: 80 };

    const lowerFlight = f => ({ x: f.x, y: f.landing, w: f.w, h: f.bottom - f.landing });
    const upperFlight = f => ({ x: f.x, y: f.top, w: f.w, h: f.landing - f.top });

    // ------------------------------------------------------------------ main floor
    function mainFloor() {
        const walls = [], tables = [];
        const R = (...a) => rectWall(walls, ...a);
        const L = (...a) => lineWall(walls, ...a);

        // --- outside of the building: west side, then the north-east side ---
        L('outer-west', 10, P(967, 141, 967, 153, 104, 82, 285, 762, 262, 762, 589, 2018, 562, 2411, 771, 2411));
        L('outer-north', 8, P(967, 138, 1150, 151, 1677, 190));
        L('outer-northeast', 8, P(1700, 412, 1168, 413, 1168, 568, 2383, 733));

        // --- two small rooms at the top. The right-hand door is drawn only 0.56 m
        //     wide; it is opened to 0.84 m here so that a person fits through. ---
        R('rooms-west', 1150, 151, 19, 150);
        R('rooms-front-1', 1140, 301, 137, 20);
        R('rooms-middle', 1380, 168, 20, 157);
        R('rooms-front-2', 1400, 301, 111, 20);
        R('rooms-front-3', 1553, 309, 125, 20);
        R('rooms-east', 1655, 189, 20, 120);

        // --- round column ---
        R('column-a', 1068, 703, 74, 74);
        R('column-b', 1068, 703, 74, 74, { rot: 45 });

        // --- stairwells: side walls, and the flights themselves (blocked) ---
        R('stairs-left-n', 794, 767, 172, 18);
        R('stairs-left-w', 799, 785, 18, 408);
        R('stairs-left-e', 948, 785, 18, 406);
        R('stairs-left-flight', LEFT.x, LEFT.top, LEFT.w, LEFT.bottom - LEFT.top, { stairwell: 'left' });
        L('stairs-right-w', 8, P(2384, 733, 2384, 1174));
        L('stairs-right-e', 8, P(2533, 754, 2533, 1178, 2563, 1178));
        R('stairs-right-flight', RIGHT.x, RIGHT.top, RIGHT.w, RIGHT.bottom - RIGHT.top, { stairwell: 'right' });
        R('stairs-top-flight', 1659, 329, 40, 83, { stairwell: 'top' });

        // --- centre room; doorways at x 1381-1441, x 1911-1969 and y 1276-1344 ---
        L('room-north', 8, P(1071, 821, 2254, 821));
        R('room-west-1', 1053, 814, 26, 462);
        R('room-west-2', 1054, 1344, 25, 110);
        R('room-south-1', 1054, 1435, 327, 19);
        R('room-south-2', 1441, 1435, 470, 19);
        R('room-south-3', 1969, 1435, 293, 19);
        L('room-east', 8, P(2250, 821, 2250, 1343));
        R('room-east-2', 2246, 1343, 16, 110);

        // --- kitchens and the backs of counters ---
        R('kitchen-west', 1153, 1626, 171, 446);
        R('kitchen-centre', 1512, 1592, 324, 308);
        R('kitchen-east', 2019, 1624, 164, 448);
        R('stirfry-leg', 1326, 1623, 45, 188);          // short leg of the Stir Fry "L"
        R('pasta-leg', 1973, 1621, 45, 164);            // short leg of the Pasta "L"
        R('grill-side-w', 1475, 1638, 37, 174);
        R('grill-side-e', 1836, 1638, 31, 174);
        R('salad-back', 1428, 2006, 527, 58);
        R('drinks-n-back', 902, 303, 36, 389);
        R('drinks-n-end', 938, 303, 23, 34);
        R('ice-s-back', 767, 1571, 60, 56);
        R('cabinet', 722, 1627, 45, 114);

        // --- closes off restrooms, service rooms and the right-hand building ---
        L('service-west', 8, P(771, 2411, 771, 1631, 1153, 1631));
        L('service-south', 8, P(1324, 2067, 2019, 2067));
        L('service-east', 8, P(2183, 1631, 2563, 1631));
        L('outer-east', 8, P(2563, 1631, 2563, 1178));  // the entrance doors are in this wall

        // ------------------------------------------------------------ tables
        const T = tableMaker(tables, 'tb-');
        const SMALL = 35;   // side of a two-top

        // Two-tops along the slanted window walls, top left.
        for (const [x, y] of [[255.8, 132.7], [333.6, 137.7], [411, 142.5], [487.6, 147.4], [566.6, 152.3],
            [644.2, 157.2], [722.8, 162.2], [801.5, 167], [877.9, 172.1]]) T(x, y, SMALL, SMALL, 3.6, 2, 'ew');
        for (const [x, y] of [[155.9, 170.3], [176.3, 246.8], [197.2, 325], [218, 403.3], [238.9, 481.2],
            [260.2, 561.6], [281.8, 642.1], [303.2, 722.2]]) T(x, y, SMALL, SMALL, -15, 2, 'ns');

        // Four carpeted lounges.
        T(382.5, 270.5, 61, 61, 0, 3, 'nw', 'round');
        T(496, 289.5, 48, 87, 0, 3, 'ne');
        T(385.5, 418, 48, 87, 0, 3, 'sw');
        T(501.5, 427.5, 61, 61, 0, 3, 'es', 'round');
        T(700.5, 466.5, 61, 61, 0, 3, 'nw', 'round');
        T(814, 485.5, 48, 87, 0, 3, 'ne');
        T(703.5, 613.5, 48, 87, 0, 3, 'sw');
        T(819.5, 622.5, 61, 61, 0, 3, 'es', 'round');
        T(664, 313.5, 45, 81, 0, 4, 'ew');              // sofa on the left, chairs on the right
        T(426, 603.5, 45, 81, 0, 4, 'ew');
        T(802, 318.5, 92, 46, 0, 4, 'ns');              // benches above and below
        T(564, 608.5, 92, 46, 0, 4, 'ns');

        // Long tables on the left: 12, 12, 12, 11, 9 and 9 chairs a side.
        for (const [x, y, w, perSide] of [[554, 779, 376, 12], [555, 896.5, 374, 12], [569, 1014.5, 346, 12],
            [569, 1139.5, 346, 11], [598, 1259.5, 288, 9], [598.5, 1387, 287, 9]]) T(x, y, w, 50, 0, perSide * 2, 'ns');

        // Small rooms at the top. In the first one the three two-tops are drawn wall
        // to wall, which leaves no way in to the bench behind them; they are moved
        // together (up to 0.3 m) to open a gap at the top.
        for (const y of [210, 242.5, 275]) T(1236, y, SMALL, 32, 0, 2, 'ew');
        T(1335, 221, 48, 48, 45, 4, 'nesw', 'round');       // drawn 0.15 m further right, chairs touching the wall
        T(1473.5, 226.5, SMALL, 34, 0, 2, 'ew');
        T(1473.5, 269, SMALL, 34, 0, 2, 'ew');
        T(1576.5, 240, 48, 48, 45, 4, 'nesw', 'round');

        // Double row of two-tops along the slanted wall north of the centre room.
        for (const [x, y] of [[1205.4, 604.5], [1318.5, 621.2], [1429.4, 638.1], [1540.2, 651.1], [1649.5, 666],
            [1761.5, 683.8], [1873.7, 698.5], [1985.4, 711.7], [2101.1, 729.9],
            [1198.3, 660.3], [1311.3, 677.2], [1422.3, 693.9], [1533, 707.1], [1642.2, 722],
            [1754, 739.8], [1866.6, 754.3], [1978.3, 767.7], [2095.7, 782],
            [2305.7, 763.5]]) T(x, y, SMALL, SMALL, 7.7, 2, 'ew');

        // Centre room: booths down the left wall and along the bottom wall.
        for (const y of [869, 961, 1053, 1145, 1237]) T(1117, y, 66, 25, 0, 4, 'ns');
        for (const [x, y] of [[1123.5, 1391], [1224.5, 1391], [1321.5, 1391], [1488, 1394], [1583.5, 1394],
            [1678, 1394], [1770.5, 1394], [1865.5, 1394], [2006.5, 1394], [2105, 1394], [2202, 1394]])
            T(x, y, 25, 78, 0, 4, 'ew');

        // Centre room: 14-a-side table. Drawn from y = 847; its top edge is 9 px lower
        // here so that the chairs behind it do not stand inside the wall.
        T(1430.5, 870.5, 420, 29, 0, 28, 'ns');

        // Centre room: round tables for six, slanted tables (7 a side), round tables
        // for four (rot 45: their chairs are drawn on the diagonals).
        for (const y of [982.5, 1109.5, 1231.5]) for (const x of [1256.5, 1383.5, 1507.5, 1634.5])
            T(x, y, 61, 61, 0, 6, 'nesw', 'round');
        for (const [x, y] of [[1810.5, 951.4], [1929.1, 955.3], [2053.4, 948.3], [2170.1, 951.4]])
            T(x, y, 50, 202, 11, 14, 'ew');
        for (const [x, y] of [[1932.5, 1151.5], [2055, 1151.5], [2183.5, 1151.5],
            [1810, 1257.5], [1932.5, 1257.5], [2055, 1257.5], [2183.5, 1257.5]])
            T(x, y, 48, 48, 45, 4, 'nesw', 'round');

        // Two-tops along the slanted wall, bottom left.
        for (const [x, y] of [[579.3, 1577.2], [520.7, 1592.6], [608.5, 1685.4], [550.1, 1700.7],
            [640.2, 1793.5], [581.6, 1808.9], [669.2, 1898.4], [610.9, 1913.8]]) T(x, y, SMALL, SMALL, -14.7, 2, 'ns');
        for (const [x, y] of [[625.1, 2083.7], [682.6, 2083.8], [610.6, 2193.5], [668.1, 2193.5],
            [598, 2308.2], [655.5, 2308.2]]) T(x, y, SMALL, SMALL, 4, 2, 'ns');

        // ------------------------------------------------------------ stations
        // The corridor south of the centre room is only 1.8-2.5 m wide, so lines run
        // along the counters or down the side aisles, never across it.
        const stations = [
            // Grill: the line turns the corner and runs down the west aisle.
            station('grill', 'Grill (Featured)', '#3ddc55', 'food', [1495, 1546, 342, 46], 2, 55, 18,
                P(1530, 1492, 1465, 1506, 1448, 1550, 1448, 1810), [
                    dish('Cheeseburger', 'meat', false, false, 3),
                    dish('Grilled Chicken Sandwich', 'meat', false, true, 2),
                    dish('Veggie Burger', 'vegan', false, true, 1),
                    dish('Fries', 'vegan', true, true, 2)
                ]),
            station('stirfry', 'Stir Fry', '#ff5ad5', 'food', [1160, 1578, 211, 45], 1, 80, 25,
                P(1348, 1524, 1090, 1524), [
                    dish('Chicken Stir Fry', 'meat', true, true, 3),
                    dish('Tofu Stir Fry', 'vegan', true, true, 2)
                ]),
            station('pasta', 'Pasta', '#3b6cf0', 'food', [1973, 1575, 231, 46], 1, 70, 20,
                P(1985, 1522, 2250, 1522), [
                    dish('Chicken Alfredo', 'meat', false, false, 3),
                    dish('Marinara Penne', 'vegan', false, true, 2),
                    dish('GF Pasta Marinara', 'vegan', true, true, 1)
                ]),
            // Salad: the line runs up the east aisle beside the grill kitchen.
            station('salad', 'Salad Bar', '#39d5e8', 'food', [1428, 1959, 525, 47], 4, 60, 25,
                P(1893, 1903, 1893, 1595), [
                    dish('Build-Your-Own Salad', 'vegan', true, true, 3),
                    dish('Grilled Chicken Topper', 'meat', true, true, 1)
                ]),
            // True Balance: the line turns into the dead-end corner beside the salad bar.
            station('truebalance', 'True Balance', '#9b59f0', 'food', [1326, 1880, 47, 58], 1, 50, 15,
                P(1424, 1908, 1400, 1960, 1400, 2030, 1350, 2030), [
                    dish('Allergen-Free Plate', 'vegan', true, true, 2)
                ]),
            station('drinks-south', 'Drinks South', '#f4e93c', 'drinks', [830, 1575, 278, 55], 3, 18, 6,
                P(1040, 1521, 850, 1521), drinksMenu()),
            station('drinks-north', 'Drinks North', '#f4e93c', 'drinks', [938, 337, 60, 296], 2, 18, 6,
                P(1052, 440, 1052, 230), drinksMenu()),
            station('ice-north', 'Ice Cream North', '#f05050', 'dessert', [938, 633, 64, 59], 1, 35, 10,
                P(1055, 660, 1055, 495), iceCreamMenu()),
            station('ice-south', 'Ice Cream South', '#f05050', 'dessert', [766, 1513, 63, 58], 1, 35, 10,
                P(797, 1460, 580, 1460), iceCreamMenu()),
            station('dish', 'Dish Return', '#ff9d2e', 'dish', [2260, 1578, 187, 60], 3, 8, 3,
                P(2425, 1525, 2290, 1525), [])
        ];

        return {
            id: 'fl-main', name: 'Main floor', width: W, height: H, pxPerMeter: PX_PER_M,
            image: { src: '../assets/floorplan.png', opacity: 0.85, visible: true },
            walls, stations, tables,
            // Just inside the pink doors, 1.6 m apart so that the two streams separate.
            entrances: [{ id: 'en-main', name: 'Main Entrance', x: 2505, y: 1456, weight: 1 }],
            exits: [{ id: 'ex-main', name: 'Main Exit', x: 2505, y: 1536 }]
        };
    }

    // ------------------------------------------------------------------ upstairs
    // INVENTED. Nobody has given us a plan of the real second floor. The stairs and the
    // elevator are directly above their ground-floor positions; the rest is made up.
    function sampleUpstairs() {
        const walls = [], tables = [];
        const R = (id, ...a) => rectWall(walls, 'up-' + id, ...a);
        const L = (id, ...a) => lineWall(walls, 'up-' + id, ...a);

        L('outer', 12, P(700, 560, 2640, 560, 2640, 1656, 700, 1656, 700, 560));

        // People come up the lower flight, cross the landing and step off at the north
        // end of the upper flight. The lower flight is an opening in this floor.
        R('stairs-left-w', LEFT.x - 10, LEFT.top, 10, LEFT.bottom - LEFT.top);
        R('stairs-left-e', LEFT.x + LEFT.w, LEFT.top, 10, LEFT.bottom - LEFT.top);
        const l = lowerFlight(LEFT), r = lowerFlight(RIGHT);
        R('stairs-left-opening', l.x, l.y, l.w, l.h, { stairwell: 'left' });
        R('stairs-right-w', RIGHT.x - 10, RIGHT.top, 10, RIGHT.bottom - RIGHT.top);
        R('stairs-right-e', RIGHT.x + RIGHT.w, RIGHT.top, 10, RIGHT.bottom - RIGHT.top);
        R('stairs-right-opening', r.x, r.y, r.w, r.h, { stairwell: 'right' });
        R('elevator-shaft', ELEVATOR.x + ELEVATOR.w, ELEVATOR.y, 76, ELEVATOR.h);

        const T = tableMaker(tables, 'up-tb-');
        for (const x of [1200, 1550, 1900]) T(x, 720, 250, 50, 0, 16, 'ns');                        // 48 seats
        for (const y of [920, 1090]) for (const x of [1150, 1330, 1510]) T(x, y, 62, 62, 0, 6, 'nesw', 'round'); // 36
        for (const y of [920, 1090]) for (const x of [1760, 1950]) T(x, y, 60, 60, 0, 4, 'nesw');   // 16
        for (let i = 0; i < 10; i++) T(1070 + i * 125, 1290, 36, 36, 0, 2, 'ew');                    // 20

        const stations = [
            station('up-cafe', 'Coffee & Dessert', '#b9774a', 'dessert', [1100, 1600, 300, 48], 2, 40, 12,
                P(1130, 1545, 1420, 1545), [
                    dish('Drip Coffee', 'vegan', true, true, 3),
                    dish('Latte', 'vegetarian', true, true, 2),
                    dish('Chocolate Brownie', 'vegetarian', false, true, 2),
                    dish('Fruit Cup', 'vegan', true, true, 1)
                ]),
            station('up-sandwich', 'Sandwiches', '#8bc34a', 'food', [1680, 1600, 300, 48], 2, 60, 18,
                P(1710, 1545, 2050, 1545), [
                    dish('Turkey Club', 'meat', false, false, 3),
                    dish('Halal Chicken Wrap', 'meat', false, true, 2),
                    dish('Caprese Panini', 'vegetarian', false, true, 2),
                    dish('Hummus Veggie Wrap', 'vegan', false, true, 1),
                    dish('GF Roast Veggie Sandwich', 'vegan', true, true, 1)
                ]),
            station('up-dish', 'Dish Return (upstairs)', '#ff9d2e', 'dish', [2280, 1600, 180, 48], 2, 8, 3,
                P(2440, 1545, 2300, 1545), [])
        ];

        return {
            id: 'fl-upper', name: 'Upstairs (sample)', width: W, height: H, pxPerMeter: PX_PER_M,
            image: { src: '', opacity: 0.85, visible: true },
            walls, stations, tables, entrances: [], exits: []
        };
    }

    function commons() {
        // The stairs are drawn on the plan, but there is no floor for them to lead to
        // yet, so the flights are walls (tagged `stairwell`) and there are no connectors.
        return { version: 3, floors: [mainFloor()], connectors: [] };
    }

    function twoFloor() {
        const main = mainFloor(), upper = sampleUpstairs();

        // Open the lower flight of both stairwells; the upper flight stays blocked,
        // because on this floor it is overhead.
        for (const [side, flight] of [['left', LEFT], ['right', RIGHT]]) {
            const wall = main.walls.find(w => w.stairwell === side);
            Object.assign(wall, upperFlight(flight));
        }
        rectWall(main.walls, 'elevator-shaft', ELEVATOR.x + ELEVATOR.w, ELEVATOR.y, 5, ELEVATOR.h);

        const stairs = (id, name, flight) => ({
            id, kind: 'stairs', name, dir: 'both', travelSec: 0, capacity: 0,
            ends: [
                Object.assign({ floor: main.id }, lowerFlight(flight), { side: 's' }),
                Object.assign({ floor: upper.id }, upperFlight(flight), { side: 'n' })
            ]
        });
        return {
            version: 3,
            floors: [main, upper],
            connectors: [
                stairs('cn-stairs-left', 'Left stairs', LEFT),
                stairs('cn-stairs-right', 'Right stairs', RIGHT),
                {
                    // Sample position: the plan's own elevators are in staff-only areas.
                    id: 'cn-elevator', kind: 'elevator', name: 'Elevator', dir: 'both', travelSec: 0, capacity: 8,
                    ends: [
                        Object.assign({ floor: main.id }, ELEVATOR, { side: 'w' }),
                        Object.assign({ floor: upper.id }, ELEVATOR, { side: 'w' })
                    ]
                }
            ]
        };
    }

    return { commons, twoFloor };
})();

if (typeof module !== 'undefined') module.exports = { DefaultLayouts };
