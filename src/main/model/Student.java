package main.model;

import java.awt.Color;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * Agent representing a student moving through the dining hall
 */
public class Student {
    public enum State {
        ENTERING,
        DECIDING,
        MOVING_TO_STATION,
        WAITING_IN_QUEUE,
        GETTING_SERVED,
        MOVING_TO_TABLE,
        EATING,
        MOVING_TO_DISH_RETURN,
        WAITING_AT_DISH_RETURN,
        DECIDING_SECOND_MEAL,
        EXITING
    }

    public enum DietaryPreference {
        OMNIVORE,
        VEGETARIAN,
        VEGAN,
        ALLERGY_CONSCIOUS
    }

    private static int nextId = 0;
    private int id;
    private Position position;
    private Position targetPosition;
    private State state;
    private DietaryPreference dietaryPreference;
    private List<Station.StationType> preferredStations;
    private List<Station.StationType> visitedStations;
    private boolean knowsWhatTheyWant; // true if they go straight to station
    private double speed; // pixels per second
    private double eatingTimeRemaining; // seconds
    private Color color;

    private static Random random = new Random();

    public Student(Position startPosition) {
        this.id = nextId++;
        this.position = startPosition.copy();
        this.targetPosition = null;
        this.state = State.ENTERING;
        this.visitedStations = new ArrayList<>();
        this.speed = 30 + random.nextDouble() * 20; // 30-50 pixels/sec
        this.knowsWhatTheyWant = random.nextBoolean();

        // Assign random dietary preference
        double rand = random.nextDouble();
        if (rand < 0.15) {
            this.dietaryPreference = DietaryPreference.VEGAN;
        } else if (rand < 0.35) {
            this.dietaryPreference = DietaryPreference.VEGETARIAN;
        } else if (rand < 0.45) {
            this.dietaryPreference = DietaryPreference.ALLERGY_CONSCIOUS;
        } else {
            this.dietaryPreference = DietaryPreference.OMNIVORE;
        }

        initializePreferredStations();
        this.color = getColorForDiet();
    }

    private void initializePreferredStations() {
        preferredStations = new ArrayList<>();

        switch (dietaryPreference) {
            case VEGAN:
                preferredStations.add(Station.StationType.SALAD_BAR);
                preferredStations.add(Station.StationType.TRUE_BALANCE);
                preferredStations.add(Station.StationType.STIR_FRY);
                break;
            case VEGETARIAN:
                preferredStations.add(Station.StationType.PASTA);
                preferredStations.add(Station.StationType.SALAD_BAR);
                preferredStations.add(Station.StationType.STIR_FRY);
                preferredStations.add(Station.StationType.TRUE_BALANCE);
                break;
            case ALLERGY_CONSCIOUS:
                preferredStations.add(Station.StationType.TRUE_BALANCE);
                preferredStations.add(Station.StationType.SALAD_BAR);
                break;
            case OMNIVORE:
                preferredStations.add(Station.StationType.FEATURED_FOOD);
                preferredStations.add(Station.StationType.PASTA);
                preferredStations.add(Station.StationType.STIR_FRY);
                preferredStations.add(Station.StationType.SALAD_BAR);
                break;
        }
    }

    private Color getColorForDiet() {
        switch (dietaryPreference) {
            case VEGAN: return new Color(34, 139, 34);      // Forest green
            case VEGETARIAN: return new Color(60, 179, 113); // Medium sea green
            case ALLERGY_CONSCIOUS: return new Color(255, 165, 0); // Orange
            case OMNIVORE: return new Color(70, 130, 180);  // Steel blue
            default: return Color.GRAY;
        }
    }

    public void update(double deltaTime) {
        if (targetPosition != null && state == State.MOVING_TO_STATION ||
            state == State.MOVING_TO_TABLE || state == State.MOVING_TO_DISH_RETURN ||
            state == State.EXITING) {

            // Move towards target
            double dx = targetPosition.x - position.x;
            double dy = targetPosition.y - position.y;
            double distance = Math.sqrt(dx * dx + dy * dy);

            if (distance < speed * deltaTime) {
                // Reached target
                position = targetPosition.copy();
                onReachedTarget();
            } else {
                // Move towards target
                double moveX = (dx / distance) * speed * deltaTime;
                double moveY = (dy / distance) * speed * deltaTime;
                position.x += moveX;
                position.y += moveY;
            }
        } else if (state == State.EATING) {
            eatingTimeRemaining -= deltaTime;
            if (eatingTimeRemaining <= 0) {
                state = State.MOVING_TO_DISH_RETURN;
            }
        }
    }

    private void onReachedTarget() {
        switch (state) {
            case MOVING_TO_STATION:
                state = State.WAITING_IN_QUEUE;
                break;
            case MOVING_TO_TABLE:
                state = State.EATING;
                eatingTimeRemaining = 600 + random.nextDouble() * 600; // 10-20 minutes
                break;
            case MOVING_TO_DISH_RETURN:
                state = State.WAITING_AT_DISH_RETURN;
                break;
            case EXITING:
                // Student has left
                break;
        }
    }

    public void finishAtStation() {
        state = State.MOVING_TO_TABLE;
    }

    public Station.StationType chooseStation(List<Station> availableStations) {
        if (knowsWhatTheyWant && !preferredStations.isEmpty()) {
            return preferredStations.get(0);
        } else {
            // Look around and choose based on queue length and preference
            Station.StationType bestStation = null;
            int bestScore = Integer.MAX_VALUE;

            for (Station.StationType preferred : preferredStations) {
                for (Station station : availableStations) {
                    if (station.getType() == preferred) {
                        int score = station.getQueueSize() * 10 +
                                   preferredStations.indexOf(preferred);
                        if (score < bestScore) {
                            bestScore = score;
                            bestStation = preferred;
                        }
                    }
                }
            }
            return bestStation;
        }
    }

    public boolean wantsSecondMeal() {
        return random.nextDouble() < 0.3; // 30% chance of getting dessert/second meal
    }

    // Getters and setters
    public Position getPosition() { return position; }
    public void setPosition(Position p) { this.position = p; }
    public Position getTargetPosition() { return targetPosition; }
    public void setTargetPosition(Position p) { this.targetPosition = p; }
    public State getState() { return state; }
    public void setState(State s) { this.state = s; }
    public Color getColor() { return color; }
    public int getId() { return id; }
    public DietaryPreference getDietaryPreference() { return dietaryPreference; }
    public boolean knowsWhatTheyWant() { return knowsWhatTheyWant; }
}
