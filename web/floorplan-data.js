// Floor plan data traced from actual dining hall layout image
// Coordinates mapped to 1200x900 canvas

const FloorPlanData = {
    width: 1200,
    height: 900,

    // Entrance/Exit - RIGHT side, near dish return (low-opacity red)
    entrance: { x: 950, y: 820 },
    exit: { x: 950, y: 820 },

    // Food stations - traced from colored regions in the floor plan
    stations: [
        // Yellow - Drinks (bottom left, above entrance)
        {
            type: 'Drinks',
            x: 380,
            y: 610,
            width: 90,
            height: 35,
            color: '#FFFF00',
            serviceTime: 5
        },

        // Red - Ice Cream (small red box near drinks)
        {
            type: 'Ice Cream',
            x: 330,
            y: 590,
            width: 35,
            height: 30,
            color: '#FF6B6B',
            serviceTime: 10
        },

        // Pink - Stir Fry Station (bottom section, pink outline)
        {
            type: 'Stir Fry',
            x: 485,
            y: 640,
            width: 90,
            height: 50,
            color: '#FFB6D9',
            serviceTime: 30
        },

        // Purple - True Balance (small purple box near stir fry)
        {
            type: 'True Balance',
            x: 535,
            y: 735,
            width: 45,
            height: 35,
            color: '#B19CD9',
            serviceTime: 20
        },

        // Light Blue - Salad Bar (bottom center, cyan bar)
        {
            type: 'Salad Bar',
            x: 665,
            y: 775,
            width: 110,
            height: 40,
            color: '#87CEEB',
            serviceTime: 15
        },

        // Blue - Pasta Station (bottom right area)
        {
            type: 'Pasta',
            x: 805,
            y: 635,
            width: 80,
            height: 50,
            color: '#4169E1',
            serviceTime: 25
        },

        // Green - Featured Food Station (green bar at top of bottom section)
        {
            type: 'Featured Food',
            x: 645,
            y: 607,
            width: 100,
            height: 35,
            color: '#90EE90',
            serviceTime: 20
        },

        // Orange - Dish Return (far right, labeled "Dish Return")
        {
            type: 'Dish Return',
            x: 915,
            y: 635,
            width: 75,
            height: 45,
            color: '#FFA500',
            serviceTime: 5
        }
    ],

    // Table positions - gray circles with brown centers
    tables: [
        // Main dining area (center-top, grid of tables)
        ...generateTableGrid(440, 340, 8, 5, 55, 50),

        // Left side seating area (top left)
        ...generateTableGrid(155, 90, 3, 4, 48, 50),

        // Additional left side tables
        { x: 180, y: 280 },
        { x: 240, y: 280 },
        { x: 180, y: 330 }
    ],

    // Walls - black areas (MAJOR REVISION based on actual image)
    walls: [
        // Large central black area (kitchen/service area)
        { x: 450, y: 190, width: 500, height: 350 },

        // Top black section
        { x: 450, y: 60, width: 190, height: 120 },

        // Upper right black area
        { x: 720, y: 60, width: 200, height: 180 },

        // Right side black wall
        { x: 990, y: 200, width: 210, height: 600 },

        // Bottom right corner
        { x: 1000, y: 800, width: 200, height: 100 },

        // Left side vertical wall section
        { x: 310, y: 310, width: 50, height: 150 },

        // Bathroom area walls (left bottom)
        { x: 300, y: 670, width: 50, height: 80 },

        // Small walls near entrance
        { x: 410, y: 450, width: 30, height: 100 },

        // Outer boundaries
        { x: 0, y: 0, width: 1200, height: 30 },  // Top edge
        { x: 0, y: 0, width: 30, height: 900 },   // Left edge
        { x: 1170, y: 0, width: 30, height: 900 }, // Right edge
        { x: 0, y: 870, width: 1200, height: 30 }  // Bottom edge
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
