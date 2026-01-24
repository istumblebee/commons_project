package main.model;

import java.util.LinkedList;
import java.util.Queue;

/**
 * Represents a food/service station in the dining hall
 */
public class Station {
    public enum StationType {
        STIR_FRY,
        TRUE_BALANCE,
        SALAD_BAR,
        PASTA,
        FEATURED_FOOD,
        DRINKS,
        ICE_CREAM,
        DISH_RETURN
    }

    private StationType type;
    private Position position;
    private Queue<Student> queue;
    private int serviceTime; // seconds to serve one student
    private int currentServiceTime;
    private Student currentStudent;

    public Station(StationType type, Position position, int serviceTime) {
        this.type = type;
        this.position = position;
        this.serviceTime = serviceTime;
        this.queue = new LinkedList<>();
        this.currentServiceTime = 0;
        this.currentStudent = null;
    }

    public void addToQueue(Student student) {
        queue.add(student);
    }

    public void update(double deltaTime) {
        if (currentStudent == null && !queue.isEmpty()) {
            currentStudent = queue.poll();
            currentServiceTime = serviceTime;
        }

        if (currentStudent != null) {
            currentServiceTime -= deltaTime;
            if (currentServiceTime <= 0) {
                currentStudent.finishAtStation();
                currentStudent = null;
            }
        }
    }

    public Position getQueuePosition(int queueIndex) {
        // Calculate position in queue (students line up behind the station)
        return new Position(
            position.x + (queueIndex * 15),
            position.y
        );
    }

    public int getQueueSize() {
        return queue.size() + (currentStudent != null ? 1 : 0);
    }

    public StationType getType() {
        return type;
    }

    public Position getPosition() {
        return position;
    }
}
