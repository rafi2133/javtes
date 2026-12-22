package com.example;

public class DiscountCalculator {

    public static double calculateDiscount(double price, boolean isMember) {

        if (price <= 0) {
            return 0;
        }

        if (isMember && price >= 100) {
            return price * 0.20;
        }

        if (price >= 100) {
            return price * 0.10;
        }

        if (isMember) {
            return price * 0.05;
        }

        return 0;
    }
}
