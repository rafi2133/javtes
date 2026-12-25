package com.example;

public class NumberClassifier {
    public String classify(int number) {
        if (number == 0) {
            return "Zero";
        }
        String sign = number > 0 ? "Positive" : "Negative";
        String parity = number % 2 == 0 ? "Even" : "Odd";
        return sign + " " + parity;
    }
}
