// Floor plan data - CAREFULLY traced pixel-by-pixel from actual image
// Canvas: 1200x900

const FloorPlanData = {
    width: 1200,
    height: 900,

    // Entrance/Exit - Low-opacity red on RIGHT side, mid-height
    entrance: { x: 1000, y: 580 },
    exit: { x: 1000, y: 580 },

    // Teleport zones (dark green) - TWO of them
    teleportZones: [
        { x: 640, y: 120, width: 30, height: 30 },  // Top center dark green
        { x: 360, y: 120, width: 25, height: 25 }   // Top left dark green
    ],

    // Food stations - SMALLER boxes, accurately positioned
    stations: [
        // Yellow - Drinks station 1 (top left)
        {
            type: 'Drinks',
            x: 370,
            y: 130,
            width: 50,
            height: 30,
            color: '#FFFF00',
            serviceTime: 5
        },

        // Red - Ice Cream 1 (near drinks, top left)
        {
            type: 'Ice Cream',
            x: 340,
            y: 260,
            width: 30,
            height: 25,
            color: '#FF6B6B',
            serviceTime: 10
        },

        // Red - Ice Cream 2 (second one)
        {
            type: 'Ice Cream 2',
            x: 310,
            y: 590,
            width: 25,
            height: 25,
            color: '#FF6B6B',
            serviceTime: 10
        },

        // Yellow - Drinks station 2 (bottom left)
        {
            type: 'Drinks 2',
            x: 375,
            y: 610,
            width: 50,
            height: 25,
            color: '#FFFF00',
            serviceTime: 5
        },

        // Pink - Stir Fry Station (bottom, flows left to right)
        {
            type: 'Stir Fry',
            x: 485,
            y: 640,
            width: 60,
            height: 35,
            color: '#FFB6D9',
            serviceTime: 30
        },

        // Purple - True Balance (small purple box)
        {
            type: 'True Balance',
            x: 525,
            y: 735,
            width: 35,
            height: 25,
            color: '#B19CD9',
            serviceTime: 20
        },

        // Light Blue/Cyan - Salad Bar (bottom center)
        {
            type: 'Salad Bar',
            x: 660,
            y: 775,
            width: 90,
            height: 30,
            color: '#87CEEB',
            serviceTime: 15
        },

        // Blue - Pasta Station (bottom right area)
        {
            type: 'Pasta',
            x: 805,
            y: 635,
            width: 60,
            height: 35,
            color: '#4169E1',
            serviceTime: 25
        },

        // Green - Featured Food (center bottom)
        {
            type: 'Featured Food',
            x: 645,
            y: 607,
            width: 70,
            height: 25,
            color: '#90EE90',
            serviceTime: 20
        },

        // Orange - Dish Return (RIGHT side, HIGHER up than before)
        {
            type: 'Dish Return',
            x: 910,
            y: 635,
            width: 50,
            height: 30,
            color: '#FFA500',
            serviceTime: 5
        }
    ],

    // Table positions
    tables: [
        // Main dining area (center-top)
        ...generateTableGrid(460, 360, 7, 4, 58, 52),

        // Left side seating
        ...generateTableGrid(165, 105, 3, 4, 48, 50),

        // Additional tables
        { x: 185, y: 295 },
        { x: 245, y: 295 }
    ],

    // Walls - BLACK areas
    walls: [
        // Large central kitchen/service area
        { x: 435, y: 205, width: 515, height: 335 },

        // Top sections
        { x: 450, y: 68, width: 190, height: 122 },
        { x: 725, y: 68, width: 205, height: 172 },

        // Right side major wall
        { x: 1005, y: 205, width: 195, height: 395 },

        // Bottom right
        { x: 1005, y: 755, width: 195, height: 145 },

        // Left side walls
        { x: 308, y: 325, width: 52, height: 135 },
        { x: 303, y: 485, width: 57, height: 75 },

        // Bathroom area
        { x: 303, y: 675, width: 52, height: 85 },

        // Small dividing walls
        { x: 408, y: 465, width: 22, height: 75 },

        // Outer boundaries
        { x: 0, y: 0, width: 1200, height: 22 },      // Top
        { x: 0, y: 0, width: 22, height: 900 },       // Left
        { x: 1178, y: 0, width: 22, height: 900 },    // Right
        { x: 0, y: 878, width: 1200, height: 22 }     // Bottom
    ]
};

// Helper function to generate table grids
function generateTableGrid(startX, startY, cols, rows, spacingX, spacingY) {
    const tables = [];
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
            tables.push({
                x: startX + (col * spacingX),
                y: startY + (row * spacingY),
                occupied: false
            });
        }
    }
    return tables;
}
