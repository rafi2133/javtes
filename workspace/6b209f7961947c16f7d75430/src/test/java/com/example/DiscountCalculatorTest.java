
package com.example;

import org.junit.jupiter.api.Test;


import static org.junit.jupiter.api.Assertions.*;

public class DiscountCalculatorTest {

    @Test
    public void testCalculateDiscountWithMemberAndPriceAbove100() {
        double price = 120.0;
        boolean isMember = true;
        double expected = 120.0 * 0.20;

        double result = DiscountCalculator.calculateDiscount(price, isMember);

        assertEquals(expected, result, 0.000001);
    }

    @Test
    public void testCalculateDiscountWithMemberAndPriceBelow100() {
        double price = 95.0;
        boolean isMember = true;
        double expected = 4.75;

        double result = DiscountCalculator.calculateDiscount(price, isMember);

        assertEquals(expected, result, 0.000001);
    }

    @Test
    public void testCalculateDiscountWithoutMemberAndPriceAbove100() {
        double price = 120.0;
        boolean isMember = false;
        double expected = 120.0 * 0.10;

        double result = DiscountCalculator.calculateDiscount(price, isMember);

        assertEquals(expected, result, 0.000001);
    }

    @Test
    public void testCalculateDiscountWithoutMemberAndPriceBelow100() {
        double price = 95.0;
        boolean isMember = false;
        double expected = 0.0;

        double result = DiscountCalculator.calculateDiscount(price, isMember);

        assertEquals(expected, result, 0.000001);
    }

    @Test
    public void testCalculateDiscountWithNegativePrice() {
        double price = -10.0;
        boolean isMember = true;
        double expected = 0.0;

        double result = DiscountCalculator.calculateDiscount(price, isMember);

        assertEquals(expected, result, 0.000001);
    }






    @Test
public void testCalculateDiscountWithZeroPrice() {
    double price = 0.0;
    boolean isMember = true;

    assertEquals(0.0,
            DiscountCalculator.calculateDiscount(price, isMember),
            0.000001);
}

@Test
public void testCalculateDiscountWithMemberAtExactly100() {
    double price = 100.0;
    boolean isMember = true;

    assertEquals(20.0,
            DiscountCalculator.calculateDiscount(price, isMember),
            0.000001);
}

@Test
public void testCalculateDiscountWithoutMemberAtExactly100() {
    double price = 100.0;
    boolean isMember = false;

    assertEquals(10.0,
            DiscountCalculator.calculateDiscount(price, isMember),
            0.000001);
}
}
