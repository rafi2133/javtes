package com.example;

public class LoopCalculator {

    public static int sumEvenNumbers(int limit) {

        if (limit < 1) {
            return 0;
        }

        int sum = 0;

        for (int number = 1; number <= limit; number++) {
            if (number % 2 == 0) {
                sum += number;
            }
        }

        return sum;
    }
}