package com.example;

public class NumberClassifier {

    public static String classify(int number) {

        if (number < 0) {
            return "negative";
        }

        if (number == 0) {
            return "zero";
        }

        if (number % 2 == 0) {
            return "positive even";
        }

        return "positive odd";
    }
}