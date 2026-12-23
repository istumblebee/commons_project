'use strict';
/*
 * DefaultLayouts - Malkin Sacks Commons as version 3 layouts (schema:
 * docs/ARCHITECTURE.md). No dependencies.
 *
 *   DefaultLayouts.commons()          both dining floors
 *   DefaultLayouts.secondFloorOnly()  just the floor traced from assets/floorplan.png
 *
 * Every call builds a new object, so callers may modify the result.
 *
 * The SECOND floor is measured from the plan. The FIRST floor is a reconstruction; see
 * the comment on firstFloor() for which parts are known and which are guesses.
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

    const station = (id, name, color, kind, box, servers, serviceMean, serviceSd, queue, menu, extra) => Object.assign({
        id: 'st-' + id, name, color, kind,
        x: box[0], y: box[1], w: box[2], h: box[3], rot: 0,
        servers, serviceMean, serviceSd, closed: false, queue, menu
    }, extra);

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
    const ELEVATOR = { x: 1145, y: 2120, w: 92, h: 94 };   // the one drawn at the end of the back corridor

    // The wide staircase in the atrium: top step at x = 1560, foot at x = 1998.
    const GRAND = { high: { x: 1560, y: 329, w: 139, h: 83 }, low: { x: 1847, y: 329, w: 151, h: 83 } };

    const lowerFlight = f => ({ x: f.x, y: f.landing, w: f.w, h: f.bottom - f.landing });
    const upperFlight = f => ({ x: f.x, y: f.top, w: f.w, h: f.landing - f.top });

    // ------------------------------------------------------------------ second floor
    function secondFloor() {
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

        // --- back corridor: opens onto the seating at x = 769 between y = 1972 and 2066,
        //     passes both restroom doors and ends in the elevator lobby. The two small
        //     alcoves are on the plan (probably drinking fountains). ---
        L('service-north', 8, P(1153, 1631, 771, 1631, 771, 1968, 1141, 1968, 1141, 2116));
        L('service-south-west', 8, P(771, 2411, 771, 2070, 803, 2070, 803, 2092, 887, 2092, 887, 2070, 912, 2070,
            912, 2092, 947, 2092, 947, 2070, 967, 2070, 967, 2230, 1141, 2230, 1141, 2218));

        // --- closes off the service rooms and the right-hand building ---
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
            // Salad: the line comes down the east aisle to the east end of the bar. People
            // serve themselves along it and leave at the west end.
            station('salad', 'Salad Bar', '#39d5e8', 'food', [1428, 1959, 525, 47], 1, 120, 35,
                P(1935, 1890, 1897, 1850, 1893, 1595), [
                    dish('Build-Your-Own Salad', 'vegan', true, true, 3),
                    dish('Grilled Chicken Topper', 'meat', true, true, 1)
                ], { style: 'walkalong', startEnd: 'left' }),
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
            id: 'fl-main', name: 'Second floor', width: W, height: H, pxPerMeter: PX_PER_M,
            image: { src: '../assets/floorplan.png', opacity: 0.85, visible: true },
            walls, stations, tables,
            // Doors are where each room's entry lobby meets the back corridor.
            restrooms: [
                { id: 'wc-men', name: "Men's restroom", kind: 'men', x: 780, y: 1664, w: 188, h: 304, rot: 0, side: 's', doorAt: 0.3, stalls: 6, meanSec: 120 },
                { id: 'wc-women', name: "Women's restroom", kind: 'women', x: 978, y: 1664, w: 140, h: 304, rot: 0, side: 's', doorAt: 0.17, stalls: 5, meanSec: 170 }
            ],
            // Just inside the pink doors, 1.6 m apart so that the two streams separate.
            entrances: [{ id: 'en-main', name: 'Student Center Entrance', x: 2505, y: 1456, weight: 2 }],
            exits: [{ id: 'ex-main', name: 'Student Center Exit', x: 2505, y: 1536 }]
        };
    }

    // ------------------------------------------------------------------ first floor
    // We have no complete plan of this floor. It is put together from three things:
    //
    // DRAWN   The published kitchen drawing of the first floor covers y > 1540. The
    //         matching second-floor drawing lines up with our plan to a few pixels, so
    //         counters, kitchens, the dish window and the drinks wall are placed from it.
    // PHOTOS  The courtyard doors in the east glass wall, the big staircase, the tall
    //         counter tables beside it, planters, white four-tops, and the rows of long
    //         tables in the double-height west side. Also that Garden is the centre
    //         island, Grilled faces it from the east and Simmered is on the back wall.
    // GUESSED Which counters are Hearth, Crafted and Carved; restrooms; how you reach the
    //         elevator; exact table positions and count (about 1,050 published seats less
    //         the 536 upstairs); serving times; how many people use each entrance.
    //
    // Station names are the ones used when the building opened in 2019.
    function firstFloor() {
        const walls = [], tables = [];
        const R = (id, ...a) => rectWall(walls, '1-' + id, ...a);
        const L = (id, ...a) => lineWall(walls, '1-' + id, ...a);
        const glass = y => 240 - (y - 770) * 0.0891;     // x of the west window wall

        L('outer', 10, P(2565, 1624, 2565, 245, 1677, 190, 967, 141, 104, 82, 240, 770, 86, 2505, 786, 2505));
        L('outer-south', 10, P(1142, 2505, 1245, 2505, 1245, 2400));

        // --- stairs. The flight people step onto is a connector; the rest is solid. ---
        for (const [side, f] of [['left', LEFT], ['right', RIGHT]]) {
            const under = lowerFlight(f);
            R('stairs-' + side + '-w', f.x - 10, f.top, 10, f.bottom - f.top);
            R('stairs-' + side + '-e', f.x + f.w, f.top, 10, f.bottom - f.top);
            R('stairs-' + side + '-under', under.x, under.y, under.w, under.h, { stairwell: side });
        }
        R('stairs-big-under', 1675, 329, GRAND.low.x - 1675, 83, { stairwell: 'top' });
        R('stairs-big-terrace', 1675, 205, 323, 124);     // raised landings with their own tables
        R('column-a', 1068, 703, 74, 74);
        R('column-b', 1068, 703, 74, 74, { rot: 45 });

        // --- kitchens and service rooms, from the drawing ---
        R('service-west', 765, 1624, 180, 451);           // stairs down to the street level, a small room
        R('dish-side', 945, 1624, 45, 40);
        R('dish-room', 945, 1664, 163, 411);
        R('dish-room-south', 808, 2075, 337, 325);
        R('drinks-n', 765, 2075, 43, 30);
        R('drinks-s', 765, 2395, 43, 5);
        R('west-kitchen-nw', 1094, 1624, 71, 50);
        R('west-kitchen', 1108, 1674, 227, 401);
        R('west-kitchen-ne', 1330, 1624, 55, 8);
        R('west-kitchen-se', 1335, 1980, 50, 95);
        R('garden-core', 1578, 1680, 237, 280);
        R('garden-sw', 1528, 1830, 50, 130);
        R('grilled-north', 1955, 1624, 438, 50);
        R('grilled-kitchen', 2010, 1674, 383, 401);
        R('grilled-sw', 1955, 1980, 55, 95);
        R('lift-north', 1145, 2075, 100, 45);
        R('lift-side', ELEVATOR.x + ELEVATOR.w, 2120, 8, 280);
        R('back-w', 1245, 2072, 143, 50);
        R('back-mid', 1628, 2072, 87, 50);
        R('back-e', 1955, 2072, 438, 50);
        R('prep-kitchen', 1245, 2122, 1148, 278);
        R('service-east', 2393, 1624, 172, 776);

        // --- planters beside the seating under the second floor ---
        R('planter-1', 930, 458, 250, 24);
        R('planter-2', 1262, 458, 230, 24);

        const T = tableMaker(tables, '1-tb-');
        // Double-height west side: rows of long tables, 10 a side.
        for (let y = 1010; y <= 2090; y += 120) T(Math.round(glass(y) + 198), y, 300, 50, 0, 20, 'ns');
        // North-west corner and the area behind the big staircase: four-tops.
        for (const y of [260, 380, 500, 620]) for (const x of [330, 450, 570, 690]) T(x, y, 48, 48, 0, 4, 'nesw');
        for (const y of [250, 370, 570]) for (const x of [960, 1080, 1200, 1320, 1440]) T(x, y, 48, 60, 0, 4, 'ew');
        // Atrium: two tall counter tables, white four-tops, small rounds at the glass.
        T(1760, 490, 260, 46, 0, 16, 'ns');
        T(1690, 610, 260, 46, 0, 16, 'ns');
        for (const y of [500, 620, 740]) for (const x of [1960, 2080, 2200]) T(x, y, 48, 48, 0, 4, 'nesw');
        for (const x of [2130, 2230, 2330]) T(x, 295, 44, 44, 0, 3, 'esw', 'round');
        // Under the second floor's centre room: four-tops, then rounds for six.
        for (const y of [900, 1040]) for (let x = 1080; x <= 2200; x += 140) T(x, y, 48, 48, 0, 4, 'nesw');
        for (let x = 1150; x <= 2110; x += 160) T(x, 1200, 61, 61, 0, 6, 'nesw', 'round');

        const stations = [
            // Garden is an island people walk along: salad on the hall side, fruit on the west.
            station('garden', 'Garden (salad)', '#39d5e8', 'food', [1528, 1624, 287, 56], 1, 90, 25,
                P(1500, 1570, 1500, 1500, 1660, 1500), [
                    dish('Build-Your-Own Salad', 'vegan', true, true, 3),
                    dish('Avocado Toast', 'vegan', false, true, 2)
                ], { style: 'walkalong', startEnd: 'right' }),
            station('fruit', 'Garden (fruit & yogurt)', '#7fe0a0', 'dessert', [1528, 1680, 50, 150], 2, 25, 8,
                P(1482, 1790, 1482, 1690), [
                    dish('Fresh Fruit', 'vegan', true, true, 3),
                    dish('Yogurt & Berries', 'vegetarian', true, true, 1)
                ]),
            station('grilled', 'Grilled', '#3ddc55', 'food', [1955, 1632, 55, 348], 2, 55, 18,
                P(1900, 1890, 1900, 1640), [
                    dish('Hamburger', 'meat', false, false, 3),
                    dish('Grilled Chicken', 'meat', true, true, 2),
                    dish('Black Bean Burger', 'vegan', false, true, 1)
                ]),
            station('simmered', 'Simmered (soup)', '#ff8a5c', 'food', [1715, 2072, 240, 50], 2, 30, 10,
                P(1740, 2016, 1925, 2016), [
                    dish('Gumbo', 'meat', false, false, 2),
                    dish('Vegetable Soup', 'vegan', true, true, 1)
                ]),
            station('carved', 'Carved', '#c08457', 'food', [1388, 2072, 240, 50], 2, 45, 14,
                P(1605, 2016, 1420, 2016), [
                    dish('Roast Turkey Plate', 'meat', true, false, 2),
                    dish('Halal Roast Chicken', 'meat', true, true, 2)
                ]),
            station('crafted', 'Crafted (sandwiches)', '#9ccc3c', 'food', [1335, 1632, 50, 348], 2, 60, 18,
                P(1440, 1890, 1440, 1640), [
                    dish('Turkey Club', 'meat', false, false, 3),
                    dish('Caprese Sandwich', 'vegetarian', false, true, 1),
                    dish('Hummus Wrap', 'vegan', false, true, 1)
                ]),
            station('hearth', 'Hearth', '#ff5ad5', 'food', [1165, 1624, 165, 50], 2, 50, 15,
                P(1190, 1568, 1350, 1568, 1350, 1488, 1120, 1488), [
                    dish('Red Beans & Rice', 'vegan', true, true, 2),
                    dish('Fried Chicken', 'meat', false, false, 3)
                ]),
            station('drinks-1', 'Drinks', '#f4e93c', 'drinks', [765, 2105, 43, 290], 4, 18, 6,
                P(710, 2130, 710, 1900), drinksMenu()),
            station('dish-1', 'Dish Return (first floor)', '#ff9d2e', 'dish', [990, 1624, 104, 40], 2, 8, 3,
                P(1010, 1568, 850, 1568), [])
        ];

        return {
            id: 'fl-first', name: 'First floor (estimate)', width: W, height: H, pxPerMeter: PX_PER_M,
            image: { src: '', opacity: 0.85, visible: true },
            walls, stations, tables,
            restrooms: [
                { id: 'wc-men-1', name: "Men's restroom (guess)", kind: 'men', x: 791, y: 2506, w: 168, h: 88, rot: 0, side: 'n', doorAt: 0.5, stalls: 5, meanSec: 120 },
                { id: 'wc-women-1', name: "Women's restroom (guess)", kind: 'women', x: 969, y: 2506, w: 168, h: 88, rot: 0, side: 'n', doorAt: 0.5, stalls: 5, meanSec: 170 }
            ],
            entrances: [{ id: 'en-court', name: 'Courtyard Entrance', x: 2505, y: 500, weight: 3 }],
            exits: [{ id: 'ex-court', name: 'Courtyard Exit', x: 2505, y: 590 }]
        };
    }

    function secondFloorOnly() {
        // On its own the floor has nowhere to go, so stairs and elevator stay solid.
        const floor = secondFloor();
        rectWall(floor.walls, 'elevator', ELEVATOR.x, ELEVATOR.y, ELEVATOR.w, ELEVATOR.h);
        return { version: 3, floors: [floor], connectors: [] };
    }

    function commons() {
        const lower = firstFloor(), upper = secondFloor();
        // Upstairs, people step off the south half of the left and right stairs. The north
        // half is an opening in the floor.
        for (const [side, flight] of [['left', LEFT], ['right', RIGHT]])
            Object.assign(upper.walls.find(w => w.stairwell === side), upperFlight(flight));
        upper.walls = upper.walls.filter(w => w.stairwell !== 'top');

        const link = (id, kind, name, capacity, low, lowSide, high, highSide) => ({
            id, kind, name, dir: 'both', travelSec: 0, capacity,
            ends: [
                Object.assign({ floor: lower.id }, low, { side: lowSide }),
                Object.assign({ floor: upper.id }, high, { side: highSide })
            ]
        });
        const flight = (id, name, f) => link(id, 'stairs', name, 0, upperFlight(f), 'n', lowerFlight(f), 's');
        return {
            version: 3,
            floors: [lower, upper],
            connectors: [
                Object.assign(link('cn-stairs-big', 'stairs', 'Big staircase', 0, GRAND.low, 'e', GRAND.high, 'w'), { appeal: 1.25 }),
                flight('cn-stairs-left', 'Left stairs', LEFT),
                flight('cn-stairs-right', 'Right stairs', RIGHT),
                link('cn-elevator', 'elevator', 'Elevator', 8, ELEVATOR, 's', ELEVATOR, 'w')
            ]
        };
    }

    return { commons, secondFloorOnly };
})();

if (typeof module !== 'undefined') module.exports = { DefaultLayouts };
