package com.example;

public class DiscountCalculator {
    public double calculateFinalPrice(double price, boolean member) {
        if (price < 0) {
            throw new IllegalArgumentException("Price cannot be negative");
        }
        if (member && price >= 100.0) {
            return price * 0.80;
        }
        if (member) {
            return price * 0.90;
        }
        if (price >= 100.0) {
            return price * 0.95;
        }
        return price;
    }
}
