// Floor plan data - CAREFULLY traced from actual dining hall image
// Canvas: 1200x900 (scaled from original image proportions)

const FloorPlanData = {
    width: 1200,
    height: 900,

    // Entrance/Exit - Low-opacity red on RIGHT side (looking at image carefully)
    entrance: { x: 1000, y: 580 },
    exit: { x: 1000, y: 580 },

    // Teleport zones (dark green) - students exit when they reach these
    teleportZones: [
        { x: 640, y: 120, width: 40, height: 40 }  // Dark green near top
    ],

    // Food stations - traced from colored regions
    stations: [
        // Yellow - Drinks (left side, middle area)
        {
            type: 'Drinks',
            x: 370,
            y: 130,
            width: 80,
            height: 50,
            color: '#FFFF00',
            serviceTime: 5
        },

        // Red - Ice Cream (near drinks)
        {
            type: 'Ice Cream',
            x: 310,
            y: 260,
            width: 40,
            height: 35,
            color: '#FF6B6B',
            serviceTime: 10
        },

        // Pink - Stir Fry Station (bottom area)
        {
            type: 'Stir Fry',
            x: 475,
            y: 640,
            width: 85,
            height: 55,
            color: '#FFB6D9',
            serviceTime: 30
        },

        // Purple - True Balance (bottom left of center)
        {
            type: 'True Balance',
            x: 520,
            y: 735,
            width: 50,
            height: 40,
            color: '#B19CD9',
            serviceTime: 20
        },

        // Light Blue - Salad Bar (bottom center)
        {
            type: 'Salad Bar',
            x: 655,
            y: 775,
            width: 110,
            height: 45,
            color: '#87CEEB',
            serviceTime: 15
        },

        // Blue - Pasta Station (bottom right area)
        {
            type: 'Pasta',
            x: 805,
            y: 635,
            width: 85,
            height: 55,
            color: '#4169E1',
            serviceTime: 25
        },

        // Green - Featured Food (bottom center area)
        {
            type: 'Featured Food',
            x: 640,
            y: 607,
            width: 95,
            height: 40,
            color: '#90EE90',
            serviceTime: 20
        },

        // Orange - Dish Return (right side, labeled)
        {
            type: 'Dish Return',
            x: 907,
            y: 635,
            width: 70,
            height: 50,
            color: '#FFA500',
            serviceTime: 5
        }
    ],

    // Table positions
    tables: [
        // Main dining area (center-top)
        ...generateTableGrid(450, 350, 7, 4, 60, 55),

        // Left side seating
        ...generateTableGrid(160, 100, 3, 4, 50, 52),

        // Additional tables
        { x: 180, y: 290 },
        { x: 240, y: 290 }
    ],

    // Walls - BLACK areas (MAJOR FIX - trace actual walls)
    walls: [
        // Large central kitchen/service area (the big black rectangle in center)
        { x: 430, y: 200, width: 520, height: 340 },

        // Top sections
        { x: 445, y: 65, width: 195, height: 125 },
        { x: 720, y: 65, width: 210, height: 175 },

        // Right side major wall
        { x: 1000, y: 200, width: 200, height: 400 },

        // Bottom right
        { x: 1000, y: 750, width: 200, height: 150 },

        // Left side walls
        { x: 305, y: 320, width: 55, height: 140 },
        { x: 300, y: 480, width: 60, height: 80 },

        // Bathroom area (bottom left)
        { x: 300, y: 670, width: 55, height: 90 },

        // Small dividing walls
        { x: 405, y: 460, width: 25, height: 80 },

        // Outer boundaries
        { x: 0, y: 0, width: 1200, height: 25 },      // Top
        { x: 0, y: 0, width: 25, height: 900 },       // Left
        { x: 1175, y: 0, width: 25, height: 900 },    // Right
        { x: 0, y: 875, width: 1200, height: 25 }     // Bottom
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
