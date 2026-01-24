package main.ui;

import main.model.*;
import main.simulation.SimulationEngine;

import javax.swing.*;
import java.awt.*;
import java.awt.event.ActionEvent;
import java.awt.event.ActionListener;

/**
 * Swing panel that visualizes the dining hall simulation
 */
public class SimulationPanel extends JPanel implements ActionListener {
    private SimulationEngine engine;
    private Timer timer;
    private long lastUpdateTime;
    private static final int FPS = 60;

    public SimulationPanel(SimulationEngine engine) {
        this.engine = engine;
        this.lastUpdateTime = System.nanoTime();

        setPreferredSize(new Dimension(1200, 1000));
        setBackground(Color.WHITE);

        // Timer for animation
        timer = new Timer(1000 / FPS, this);
        timer.start();
    }

    @Override
    public void actionPerformed(ActionEvent e) {
        // Calculate delta time
        long currentTime = System.nanoTime();
        double deltaTime = (currentTime - lastUpdateTime) / 1_000_000_000.0;
        lastUpdateTime = currentTime;

        // Update simulation
        engine.update(deltaTime);

        // Repaint
        repaint();
    }

    @Override
    protected void paintComponent(Graphics g) {
        super.paintComponent(g);
        Graphics2D g2d = (Graphics2D) g;
        g2d.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);

        DiningHall hall = engine.getDiningHall();

        // Draw stations
        drawStations(g2d, hall);

        // Draw students
        drawStudents(g2d);

        // Draw info panel
        drawInfoPanel(g2d);
    }

    private void drawStations(Graphics2D g2d, DiningHall hall) {
        for (Station station : hall.getAllStations()) {
            Position pos = station.getPosition();

            // Color based on station type
            Color stationColor = getStationColor(station.getType());
            g2d.setColor(stationColor);
            g2d.fillRect((int)pos.x - 30, (int)pos.y - 15, 60, 30);

            g2d.setColor(Color.BLACK);
            g2d.drawRect((int)pos.x - 30, (int)pos.y - 15, 60, 30);

            // Draw label
            g2d.setFont(new Font("Arial", Font.PLAIN, 10));
            String label = station.getType().toString();
            FontMetrics fm = g2d.getFontMetrics();
            int labelWidth = fm.stringWidth(label);
            g2d.drawString(label, (int)pos.x - labelWidth/2, (int)pos.y + 5);

            // Draw queue size
            g2d.drawString("Q: " + station.getQueueSize(),
                          (int)pos.x - 10, (int)pos.y + 40);
        }

        // Draw entrance/exit
        Position entrance = hall.getEntrance();
        g2d.setColor(new Color(255, 100, 100, 100));
        g2d.fillRect((int)entrance.x - 40, (int)entrance.y - 20, 80, 40);
        g2d.setColor(Color.BLACK);
        g2d.drawString("ENTRANCE/EXIT", (int)entrance.x - 40, (int)entrance.y);
    }

    private void drawStudents(Graphics2D g2d) {
        for (Student student : engine.getStudents()) {
            Position pos = student.getPosition();

            // Draw student as colored circle
            g2d.setColor(student.getColor());
            g2d.fillOval((int)pos.x - 5, (int)pos.y - 5, 10, 10);

            // Draw state indicator
            g2d.setColor(Color.BLACK);
            if (student.getState() == Student.State.EATING) {
                // Draw small "X" for eating
                g2d.drawLine((int)pos.x - 3, (int)pos.y - 3, (int)pos.x + 3, (int)pos.y + 3);
                g2d.drawLine((int)pos.x + 3, (int)pos.y - 3, (int)pos.x - 3, (int)pos.y + 3);
            }
        }
    }

    private void drawInfoPanel(Graphics2D g2d) {
        g2d.setColor(new Color(240, 240, 240));
        g2d.fillRect(10, 10, 250, 150);
        g2d.setColor(Color.BLACK);
        g2d.drawRect(10, 10, 250, 150);

        g2d.setFont(new Font("Arial", Font.BOLD, 14));
        g2d.drawString("Dining Hall Simulation", 20, 30);

        g2d.setFont(new Font("Arial", Font.PLAIN, 12));
        g2d.drawString("Students: " + engine.getStudents().size(), 20, 50);
        g2d.drawString("Time: " + formatTime(engine.getSimulationTime()), 20, 70);

        // Legend
        g2d.drawString("Legend:", 20, 95);
        drawLegendItem(g2d, 20, 110, new Color(34, 139, 34), "Vegan");
        drawLegendItem(g2d, 20, 125, new Color(60, 179, 113), "Vegetarian");
        drawLegendItem(g2d, 20, 140, new Color(255, 165, 0), "Allergy-Free");
        drawLegendItem(g2d, 130, 110, new Color(70, 130, 180), "Omnivore");
    }

    private void drawLegendItem(Graphics2D g2d, int x, int y, Color color, String label) {
        g2d.setColor(color);
        g2d.fillOval(x, y - 6, 8, 8);
        g2d.setColor(Color.BLACK);
        g2d.drawString(label, x + 12, y);
    }

    private String formatTime(double seconds) {
        int minutes = (int)(seconds / 60);
        int secs = (int)(seconds % 60);
        return String.format("%02d:%02d", minutes, secs);
    }

    private Color getStationColor(Station.StationType type) {
        switch (type) {
            case STIR_FRY: return new Color(255, 192, 203); // Pink
            case TRUE_BALANCE: return new Color(147, 112, 219); // Purple
            case SALAD_BAR: return new Color(173, 216, 230); // Light blue
            case PASTA: return new Color(65, 105, 225); // Blue
            case FEATURED_FOOD: return new Color(144, 238, 144); // Green
            case DRINKS: return Color.YELLOW;
            case ICE_CREAM: return new Color(255, 182, 193); // Light red
            case DISH_RETURN: return Color.ORANGE;
            default: return Color.GRAY;
        }
    }
}
