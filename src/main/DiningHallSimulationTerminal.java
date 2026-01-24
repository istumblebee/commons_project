package main;

import main.model.DiningHall;
import main.simulation.SimulationEngine;
import main.ui.TerminalDisplay;

/**
 * Terminal-based version of the Dining Hall Flow Simulation
 * Runs in headless mode with text-based visualization
 *
 * Usage: java main.DiningHallSimulationTerminal [duration_in_seconds]
 */
public class DiningHallSimulationTerminal {

    public static void main(String[] args) {
        int durationSeconds = 300; // Default: 5 minutes
        if (args.length > 0) {
            try {
                durationSeconds = Integer.parseInt(args[0]);
            } catch (NumberFormatException e) {
                System.err.println("Invalid duration. Using default: 300 seconds");
            }
        }

        System.out.println("Starting Dining Hall Simulation (Terminal Mode)");
        System.out.println("Duration: " + durationSeconds + " seconds");
        System.out.println("Press Ctrl+C to stop early");
        System.out.println();

        try {
            Thread.sleep(2000); // Give user time to read
        } catch (InterruptedException e) {
            return;
        }

        // Create the dining hall
        DiningHall diningHall = new DiningHall(1200, 1000);

        // Create simulation engine
        SimulationEngine engine = new SimulationEngine(diningHall);

        // Create terminal display
        TerminalDisplay display = new TerminalDisplay(engine);

        // Simulation loop
        long startTime = System.nanoTime();
        long lastUpdateTime = startTime;
        double updateInterval = 0.5; // Update display every 0.5 seconds
        double timeSinceLastDisplay = 0;

        while (engine.getSimulationTime() < durationSeconds) {
            long currentTime = System.nanoTime();
            double deltaTime = (currentTime - lastUpdateTime) / 1_000_000_000.0;
            lastUpdateTime = currentTime;

            // Update simulation
            engine.update(deltaTime);
            timeSinceLastDisplay += deltaTime;

            // Update display
            if (timeSinceLastDisplay >= updateInterval) {
                display.display();
                timeSinceLastDisplay = 0;
            }

            // Sleep to prevent busy-waiting
            try {
                Thread.sleep(50); // 20 updates per second
            } catch (InterruptedException e) {
                break;
            }
        }

        // Final summary
        display.clearScreen();
        System.out.println("═══════════════════════════════════════════════════════════════════════════════");
        System.out.println("                    SIMULATION COMPLETE                                        ");
        System.out.println("═══════════════════════════════════════════════════════════════════════════════");
        System.out.println();
        System.out.println("Total simulation time: " + formatTime(engine.getSimulationTime()));
        System.out.println("Final student count: " + engine.getStudents().size());
        System.out.println();

        // Show final station statistics
        System.out.println("FINAL STATION QUEUES:");
        for (main.model.Station station : diningHall.getAllStations()) {
            System.out.printf("  %-20s %2d students%n",
                station.getType().toString() + ":",
                station.getQueueSize());
        }
        System.out.println();
        System.out.println("═══════════════════════════════════════════════════════════════════════════════");
    }

    private static String formatTime(double seconds) {
        int minutes = (int)(seconds / 60);
        int secs = (int)(seconds % 60);
        return String.format("%02d:%02d", minutes, secs);
    }
}
