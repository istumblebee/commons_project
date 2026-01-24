// Floor plan data extracted from the actual dining hall layout
// Coordinates and regions traced from the floor plan image

const FloorPlanData = {
    // Canvas dimensions
    width: 1200,
    height: 1000,

    // Entrance/Exit (low-opacity red in bottom left)
    entrance: { x: 320, y: 850 },
    exit: { x: 320, y: 850 },

    // Food stations with accurate positions from colored regions
    stations: [
        // Yellow - Drinks (top left area)
        {
            type: 'Drinks',
            x: 360,
            y: 140,
            width: 70,
            height: 40,
            color: '#FFFF00',
            serviceTime: 5
        },

        // Red - Ice Cream (near drinks, top left)
        {
            type: 'Ice Cream',
            x: 340,
            y: 260,
            width: 40,
            height: 30,
            color: '#FF6B6B',
            serviceTime: 10
        },

        // Pink - Stir Fry Station (flows left to right, bottom section)
        {
            type: 'Stir Fry',
            x: 485,
            y: 625,
            width: 80,
            height: 50,
            color: '#FFB6D9',
            serviceTime: 30
        },

        // Purple - True Balance (below stir fry)
        {
            type: 'True Balance',
            x: 500,
            y: 730,
            width: 50,
            height: 40,
            color: '#B19CD9',
            serviceTime: 20
        },

        // Light Blue - Salad Bar (bottom center)
        {
            type: 'Salad Bar',
            x: 655,
            y: 765,
            width: 100,
            height: 40,
            color: '#87CEEB',
            serviceTime: 15
        },

        // Blue - Pasta Station (right side, flows around)
        {
            type: 'Pasta',
            x: 805,
            y: 620,
            width: 70,
            height: 50,
            color: '#4169E1',
            serviceTime: 25
        },

        // Green - Featured Food Station (center, flows left to right)
        {
            type: 'Featured Food',
            x: 640,
            y: 605,
            width: 90,
            height: 40,
            color: '#90EE90',
            serviceTime: 20
        },

        // Orange - Dish Return (right side)
        {
            type: 'Dish Return',
            x: 910,
            y: 635,
            width: 60,
            height: 40,
            color: '#FFA500',
            serviceTime: 5
        }
    ],

    // Table positions (gray areas with circle symbols)
    tables: [
        // Main dining area (center-right, large table section)
        ...generateTableGrid(420, 360, 8, 4, 55, 55),

        // Upper left seating area
        ...generateTableGrid(140, 100, 3, 3, 50, 50),

        // Additional scattered tables
        { x: 180, y: 180 },
        { x: 240, y: 180 },
        { x: 180, y: 240 }
    ],

    // Wall segments (black areas)
    // These are approximate major wall boundaries
    walls: [
        // Outer boundaries
        { x: 0, y: 0, width: 1200, height: 20 },  // Top
        { x: 0, y: 0, width: 20, height: 1000 },  // Left
        { x: 1180, y: 0, width: 20, height: 1000 },  // Right
        { x: 0, y: 980, width: 1200, height: 20 },  // Bottom

        // Large central black area (middle section)
        { x: 430, y: 180, width: 520, height: 360 },

        // Upper black sections
        { x: 450, y: 60, width: 200, height: 100 },

        // Right side black areas
        { x: 990, y: 200, width: 140, height: 600 },

        // Internal walls and barriers
        { x: 300, y: 300, width: 60, height: 150 },
        { x: 380, y: 60, width: 30, height: 200 }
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
