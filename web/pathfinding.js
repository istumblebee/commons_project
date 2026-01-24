// A* Pathfinding for navigating around walls

class PathFinder {
    constructor(walls, width, height, gridSize = 10) {
        this.walls = walls;
        this.width = width;
        this.height = height;
        this.gridSize = gridSize;
        this.gridWidth = Math.ceil(width / gridSize);
        this.gridHeight = Math.ceil(height / gridSize);

        // Create walkability grid
        this.grid = this.createGrid();
    }

    createGrid() {
        const grid = [];
        for (let y = 0; y < this.gridHeight; y++) {
            grid[y] = [];
            for (let x = 0; x < this.gridWidth; x++) {
                grid[y][x] = this.isCellWalkable(x, y);
            }
        }
        return grid;
    }

    isCellWalkable(gridX, gridY) {
        // Check if entire grid cell overlaps with any wall
        const cellLeft = gridX * this.gridSize;
        const cellTop = gridY * this.gridSize;
        const cellRight = cellLeft + this.gridSize;
        const cellBottom = cellTop + this.gridSize;

        for (const wall of this.walls) {
            // Check if grid cell overlaps with wall
            if (cellLeft < wall.x + wall.width &&
                cellRight > wall.x &&
                cellTop < wall.y + wall.height &&
                cellBottom > wall.y) {
                return false; // Cell overlaps with wall
            }
        }
        return true;
    }

    isWalkable(x, y) {
        // Check if point is inside any wall
        for (const wall of this.walls) {
            if (x >= wall.x && x <= wall.x + wall.width &&
                y >= wall.y && y <= wall.y + wall.height) {
                return false;
            }
        }
        return true;
    }

    findPath(startX, startY, endX, endY) {
        const start = {
            x: Math.floor(startX / this.gridSize),
            y: Math.floor(startY / this.gridSize)
        };
        const end = {
            x: Math.floor(endX / this.gridSize),
            y: Math.floor(endY / this.gridSize)
        };

        // Bounds check
        if (start.x < 0 || start.x >= this.gridWidth || start.y < 0 || start.y >= this.gridHeight ||
            end.x < 0 || end.x >= this.gridWidth || end.y < 0 || end.y >= this.gridHeight) {
            return [{ x: endX, y: endY }];
        }

        // If end is not walkable, find nearest walkable point
        if (!this.grid[end.y][end.x]) {
            const nearest = this.findNearestWalkable(end.x, end.y);
            if (nearest) {
                end.x = nearest.x;
                end.y = nearest.y;
            } else {
                return [{ x: endX, y: endY }];
            }
        }

        const openSet = [start];
        const closedSet = new Set();
        const cameFrom = new Map();
        const gScore = new Map();
        const fScore = new Map();

        const key = (node) => `${node.x},${node.y}`;

        gScore.set(key(start), 0);
        fScore.set(key(start), this.heuristic(start, end));

        while (openSet.length > 0) {
            // Find node with lowest fScore
            let current = openSet[0];
            let currentIdx = 0;
            for (let i = 1; i < openSet.length; i++) {
                if (fScore.get(key(openSet[i])) < fScore.get(key(current))) {
                    current = openSet[i];
                    currentIdx = i;
                }
            }

            // Reached goal
            if (current.x === end.x && current.y === end.y) {
                return this.reconstructPath(cameFrom, current);
            }

            openSet.splice(currentIdx, 1);
            closedSet.add(key(current));

            // Check neighbors
            const neighbors = this.getNeighbors(current);
            for (const neighbor of neighbors) {
                const neighborKey = key(neighbor);

                if (closedSet.has(neighborKey)) continue;

                const tentativeGScore = gScore.get(key(current)) + 1;

                if (!openSet.some(n => key(n) === neighborKey)) {
                    openSet.push(neighbor);
                } else if (tentativeGScore >= gScore.get(neighborKey)) {
                    continue;
                }

                cameFrom.set(neighborKey, current);
                gScore.set(neighborKey, tentativeGScore);
                fScore.set(neighborKey, tentativeGScore + this.heuristic(neighbor, end));
            }
        }

        // No path found, return direct line
        return [{ x: endX, y: endY }];
    }

    getNeighbors(node) {
        const neighbors = [];
        const directions = [
            { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 },
            { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }, { x: -1, y: -1 }
        ];

        for (const dir of directions) {
            const nx = node.x + dir.x;
            const ny = node.y + dir.y;

            if (nx >= 0 && nx < this.gridWidth && ny >= 0 && ny < this.gridHeight &&
                this.grid[ny][nx]) {
                neighbors.push({ x: nx, y: ny });
            }
        }

        return neighbors;
    }

    heuristic(a, b) {
        return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    }

    reconstructPath(cameFrom, current) {
        const path = [];
        const key = (node) => `${node.x},${node.y}`;

        while (cameFrom.has(key(current))) {
            path.unshift({
                x: current.x * this.gridSize + this.gridSize / 2,
                y: current.y * this.gridSize + this.gridSize / 2
            });
            current = cameFrom.get(key(current));
        }

        return path;
    }

    findNearestWalkable(x, y) {
        for (let radius = 1; radius < 20; radius++) {
            for (let dx = -radius; dx <= radius; dx++) {
                for (let dy = -radius; dy <= radius; dy++) {
                    const nx = x + dx;
                    const ny = y + dy;
                    if (nx >= 0 && nx < this.gridWidth && ny >= 0 && ny < this.gridHeight &&
                        this.grid[ny][nx]) {
                        return { x: nx, y: ny };
                    }
                }
            }
        }
        return null;
    }
}
