package main.model;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Represents the dining hall layout and all its stations
 */
public class DiningHall {
    private int width;
    private int height;
    private boolean[][] walls; // true if wall/obstacle
    private Map<Station.StationType, Station> stations;
    private List<Position> tablePositions;
    private Position entrance;
    private Position exit;
    private Position dishReturn;

    public DiningHall(int width, int height) {
        this.width = width;
        this.height = height;
        this.walls = new boolean[width][height];
        this.stations = new HashMap<>();
        this.tablePositions = new ArrayList<>();

        initializeFromMap();
    }

    /**
     * Initialize the dining hall based on the floor plan
     * Colors: Red=Ice Cream, Yellow=Drinks, Pink=Stir Fry, Purple=True Balance,
     *         Light Blue=Salad, Blue=Pasta, Green=Featured Food, Orange=Dish Return
     */
    private void initializeFromMap() {
        // Based on the floor plan, manually define positions
        // (In a full implementation, you'd parse the image)

        // Entrance/Exit (low-opacity red area in bottom-left)
        entrance = new Position(300, 850);
        exit = new Position(300, 850);

        // Stations (approximate positions from the map)
        stations.put(Station.StationType.DRINKS,
            new Station(Station.StationType.DRINKS, new Position(350, 600), 5));

        stations.put(Station.StationType.STIR_FRY,
            new Station(Station.StationType.STIR_FRY, new Position(475, 625), 30));

        stations.put(Station.StationType.TRUE_BALANCE,
            new Station(Station.StationType.TRUE_BALANCE, new Position(520, 725), 20));

        stations.put(Station.StationType.SALAD_BAR,
            new Station(Station.StationType.SALAD_BAR, new Position(650, 775), 15));

        stations.put(Station.StationType.PASTA,
            new Station(Station.StationType.PASTA, new Position(805, 625), 25));

        stations.put(Station.StationType.FEATURED_FOOD,
            new Station(Station.StationType.FEATURED_FOOD, new Position(640, 610), 20));

        stations.put(Station.StationType.ICE_CREAM,
            new Station(Station.StationType.ICE_CREAM, new Position(340, 590), 10));

        stations.put(Station.StationType.DISH_RETURN,
            new Station(Station.StationType.DISH_RETURN, new Position(910, 635), 5));

        dishReturn = new Position(910, 635);

        // Table positions (center area with transparent green)
        // Add a grid of table positions
        for (int x = 400; x < 850; x += 60) {
            for (int y = 350; y < 550; y += 60) {
                tablePositions.add(new Position(x, y));
            }
        }

        // Additional tables on left side
        for (int x = 150; x < 300; x += 60) {
            for (int y = 80; y < 250; y += 60) {
                tablePositions.add(new Position(x, y));
            }
        }
    }

    /**
     * Load wall data from floor plan image
     */
    public void loadWallsFromImage(BufferedImage image) {
        for (int x = 0; x < Math.min(width, image.getWidth()); x++) {
            for (int y = 0; y < Math.min(height, image.getHeight()); y++) {
                Color pixelColor = new Color(image.getRGB(x, y), true);
                // Black pixels are walls
                if (pixelColor.getRed() < 50 && pixelColor.getGreen() < 50 &&
                    pixelColor.getBlue() < 50) {
                    walls[x][y] = true;
                }
            }
        }
    }

    public boolean isWall(int x, int y) {
        if (x < 0 || x >= width || y < 0 || y >= height) {
            return true;
        }
        return walls[x][y];
    }

    public Position getEntrance() {
        return entrance;
    }

    public Position getExit() {
        return exit;
    }

    public Position getDishReturnPosition() {
        return dishReturn;
    }

    public Position getAvailableTable() {
        // Simple: return random table (could be improved to check occupancy)
        if (tablePositions.isEmpty()) return new Position(500, 400);
        return tablePositions.get((int)(Math.random() * tablePositions.size()));
    }

    public Station getStation(Station.StationType type) {
        return stations.get(type);
    }

    public List<Station> getAllStations() {
        return new ArrayList<>(stations.values());
    }

    public int getWidth() {
        return width;
    }

    public int getHeight() {
        return height;
    }
}
