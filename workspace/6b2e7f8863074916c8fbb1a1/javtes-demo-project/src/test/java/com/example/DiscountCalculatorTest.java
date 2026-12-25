package com.example;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

public class DiscountCalculatorTest {

    @Test
    public void testCalculateFinalPriceWithMemberAndHighPrice() {
        double expected = 80.0; // 100 * 0.80
        assertEquals(expected, new DiscountCalculator().calculateFinalPrice(100.0, true));
    }

    @Test
    public void testCalculateFinalPriceWithoutMemberAndLowPrice() {
        double expected = 50.0; // 50 * 0.90
        assertEquals(expected, new DiscountCalculator().calculateFinalPrice(50.0, false), 0.000001);
    }

    @Test
    public void testCalculateFinalPriceWithMemberAndHighPriceBoundary() {
        double expected = 80.4; // (100 + 0.5) * 0.80
        assertEquals(expected, new DiscountCalculator().calculateFinalPrice(100.5, true), 0.000001);
    }

    @Test
    public void testCalculateFinalPriceWithoutMemberAndLowPriceBoundary() {
        double expected = 49.5; // (50 - 0.5) * 0.90
        assertEquals(expected, new DiscountCalculator().calculateFinalPrice(49.5, false), 0.000001);
    }

    @Test
    public void testCalculateFinalPriceWithHighPriceNoMember() {
        double expected = 95.0; // 100 * 0.95
        assertEquals(expected, new DiscountCalculator().calculateFinalPrice(100.0, false));
    }

    @Test
    public void testCalculateFinalPriceWithoutHighPriceNoMember() {
        double expected = 50.0; // 50 * 0.90
        assertEquals(expected, new DiscountCalculator().calculateFinalPrice(50.0, false), 0.000001);
    }
}