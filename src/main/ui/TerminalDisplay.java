package main.ui;

import main.model.*;
import main.simulation.SimulationEngine;

import java.util.Map;
import java.util.HashMap;

/**
 * Terminal-based visualization for the dining hall simulation
 */
public class TerminalDisplay {
    private SimulationEngine engine;
    private int width = 80;
    private int height = 30;

    public TerminalDisplay(SimulationEngine engine) {
        this.engine = engine;
    }

    public void clearScreen() {
        System.out.print("\033[H\033[2J");
        System.out.flush();
    }

    public void display() {
        clearScreen();

        DiningHall hall = engine.getDiningHall();

        // Header
        System.out.println("═══════════════════════════════════════════════════════════════════════════════");
        System.out.println("                    DINING HALL FLOW SIMULATION                                ");
        System.out.println("═══════════════════════════════════════════════════════════════════════════════");
        System.out.println();

        // Stats
        System.out.printf("Time: %s | Students: %d | Total Spawned: %d%n",
            formatTime(engine.getSimulationTime()),
            engine.getStudents().size(),
            getTotalSpawned());
        System.out.println();

        // Station queue status
        System.out.println("STATION QUEUES:");
        System.out.println("───────────────────────────────────────────────────────────────────────────────");
        for (Station station : hall.getAllStations()) {
            int queueSize = station.getQueueSize();
            String bar = createBar(queueSize, 20);
            System.out.printf("  %-18s [%-20s] %2d students%n",
                station.getType().toString() + ":",
                bar,
                queueSize);
        }
        System.out.println();

        // Student state breakdown
        Map<Student.State, Integer> stateCounts = new HashMap<>();
        Map<Student.DietaryPreference, Integer> dietCounts = new HashMap<>();

        for (Student student : engine.getStudents()) {
            stateCounts.put(student.getState(),
                stateCounts.getOrDefault(student.getState(), 0) + 1);
            dietCounts.put(student.getDietaryPreference(),
                dietCounts.getOrDefault(student.getDietaryPreference(), 0) + 1);
        }

        System.out.println("STUDENT STATES:");
        System.out.println("───────────────────────────────────────────────────────────────────────────────");
        for (Student.State state : Student.State.values()) {
            int count = stateCounts.getOrDefault(state, 0);
            if (count > 0) {
                String bar = createBar(count, 15);
                System.out.printf("  %-25s [%-15s] %2d%n",
                    state.toString() + ":",
                    bar,
                    count);
            }
        }
        System.out.println();

        System.out.println("DIETARY PREFERENCES:");
        System.out.println("───────────────────────────────────────────────────────────────────────────────");
        for (Student.DietaryPreference pref : Student.DietaryPreference.values()) {
            int count = dietCounts.getOrDefault(pref, 0);
            if (count > 0) {
                String bar = createBar(count, 15);
                String icon = getDietIcon(pref);
                System.out.printf("  %s %-18s [%-15s] %2d%n",
                    icon,
                    pref.toString() + ":",
                    bar,
                    count);
            }
        }
        System.out.println();

        // Legend
        System.out.println("═══════════════════════════════════════════════════════════════════════════════");
        System.out.println("  🌱 Vegan  🥗 Vegetarian  ⚠ Allergy-Conscious  🍖 Omnivore");
        System.out.println("═══════════════════════════════════════════════════════════════════════════════");
    }

    private String createBar(int value, int maxWidth) {
        int barLength = Math.min(value, maxWidth);
        StringBuilder bar = new StringBuilder();
        for (int i = 0; i < barLength; i++) {
            bar.append("█");
        }
        for (int i = barLength; i < maxWidth; i++) {
            bar.append("░");
        }
        return bar.toString();
    }

    private String getDietIcon(Student.DietaryPreference pref) {
        switch (pref) {
            case VEGAN: return "🌱";
            case VEGETARIAN: return "🥗";
            case ALLERGY_CONSCIOUS: return "⚠";
            case OMNIVORE: return "🍖";
            default: return "•";
        }
    }

    private String formatTime(double seconds) {
        int minutes = (int)(seconds / 60);
        int secs = (int)(seconds % 60);
        return String.format("%02d:%02d", minutes, secs);
    }

    private int getTotalSpawned() {
        // Access via reflection or track separately
        // For now, just return current count
        return engine.getStudents().size();
    }
}
