package main;

import main.model.DiningHall;
import main.simulation.SimulationEngine;
import main.ui.SimulationPanel;

import javax.swing.*;
import java.awt.*;

/**
 * Main entry point for the Dining Hall Flow Simulation
 *
 * An agent-based simulation that models student flow through a college dining hall.
 * Students (represented as colored dots) navigate through the venue based on their
 * dietary preferences, wait in queues, eat meals, and return dishes.
 *
 * Usage: java main.DiningHallSimulation
 */
public class DiningHallSimulation {

    public static void main(String[] args) {
        // Create the dining hall (1200x1000 pixels to match approximate floor plan size)
        DiningHall diningHall = new DiningHall(1200, 1000);

        // Create simulation engine
        SimulationEngine engine = new SimulationEngine(diningHall);

        // Create and show GUI
        SwingUtilities.invokeLater(() -> {
            JFrame frame = new JFrame("Dining Hall Flow Simulation");
            frame.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);

            SimulationPanel panel = new SimulationPanel(engine);
            frame.add(panel);

            // Add control panel
            JPanel controls = createControlPanel(engine);
            frame.add(controls, "South");

            frame.pack();
            frame.setLocationRelativeTo(null);
            frame.setVisible(true);

            System.out.println("Dining Hall Simulation Started!");
            System.out.println("Student Color Legend:");
            System.out.println("  - Green: Vegan");
            System.out.println("  - Light Green: Vegetarian");
            System.out.println("  - Orange: Allergy-Conscious");
            System.out.println("  - Blue: Omnivore");
        });
    }

    private static JPanel createControlPanel(SimulationEngine engine) {
        JPanel panel = new JPanel();
        panel.setLayout(new FlowLayout());

        // Arrival rate slider
        JLabel rateLabel = new JLabel("Arrival Rate (sec): 3.0");
        JSlider rateSlider = new JSlider(1, 10, 3);
        rateSlider.addChangeListener(e -> {
            double rate = rateSlider.getValue();
            engine.setArrivalRate(rate);
            rateLabel.setText("Arrival Rate (sec): " + rate);
        });

        panel.add(new JLabel("Student Arrival:"));
        panel.add(rateSlider);
        panel.add(rateLabel);

        return panel;
    }
}
