import assert from "node:assert/strict";
import test from "node:test";

import {
    repairNonStaticMethodInvocations
} from "../utils/javaMethodInvocationRepair.js";


function createDiagnostic(
    methodName,
    parameterTypes,
    testClassName = "com.example.DiscountCalculatorTest"
) {
    return [
        "[ERROR] cannot find symbol",
        `[ERROR]   symbol:   method ${methodName}(${parameterTypes})`,
        `[ERROR]   location: class ${testClassName}`
    ].join("\n");
}


function createStaticContextDiagnostic(
    methodName,
    parameterTypes,
    testClassName = "DiscountCalculatorTest"
) {
    return [
        `[ERROR] C:\\temp\\${testClassName}.java:[57,78] non-static method ${methodName}(${parameterTypes}) cannot be referenced from a static context`
    ].join("\n");
}


function repair({
    productionSource,
    testSource,
    diagnostics,
    productionClassName = "DiscountCalculator",
    testClassName = "DiscountCalculatorTest"
}) {
    return repairNonStaticMethodInvocations({
        productionSource,
        testSource,
        compilerOutput: diagnostics,
        productionClassName,
        testClassName
    });
}


const discountCalculatorSource = `package com.example;
public class DiscountCalculator {
    public double calculateFinalPrice(double price, boolean member) {
        return member ? price * 0.9 : price;
    }
}`;


test("qualifies unqualified non-static calls across test methods", () => {
    const testSource = `package com.example;
import org.junit.jupiter.api.Test;
class DiscountCalculatorTest {
    @Test void member() {
        assertEquals(90.0, calculateFinalPrice(100.0, true));
    }
    @Test void nonMember() {
        assertEquals(50.0, calculateFinalPrice(50.0, false));
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.equal(result.corrections.length, 1);
    assert.equal(result.corrections[0].callCount, 2);
    assert.equal(
        (result.code.match(/new DiscountCalculator\(\)\.calculateFinalPrice/g) || []).length,
        2
    );
});


test("replaces production-class receivers for static-context diagnostics", () => {
    const testSource = `package com.example;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class DiscountCalculatorTest {
    @Test void highPrice() {
        assertEquals(96.0, DiscountCalculator.calculateFinalPrice(120.0, true));
    }
    @Test void negativePrice() {
        assertThrows(IllegalArgumentException.class,
            () -> DiscountCalculator.calculateFinalPrice(-1.0, true));
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createStaticContextDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.equal(result.corrections[0].callCount, 2);
    assert.equal(
        (result.code.match(/new DiscountCalculator\(\)\.calculateFinalPrice/g) || []).length,
        2
    );
});


test("replaces fully qualified production-class receivers only", () => {
    const testSource = `package com.example;
class DiscountCalculatorTest {
    void testPrice() {
        com.example.DiscountCalculator.calculateFinalPrice(1.0, false);
        calculator.calculateFinalPrice(2.0, true);
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createStaticContextDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.match(
        result.code,
        /new DiscountCalculator\(\)\.calculateFinalPrice\(1\.0, false\)/
    );
    assert.match(
        result.code,
        /calculator\.calculateFinalPrice\(2\.0, true\)/
    );
    assert.equal(result.corrections[0].callCount, 1);
});


test("corrects class receivers returned by AI after a missing-symbol error", () => {
    const testSource = `package com.example;
class DiscountCalculatorTest {
    void testPrice() {
        DiscountCalculator.calculateFinalPrice(1.0, false);
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.match(
        result.code,
        /new DiscountCalculator\(\)\.calculateFinalPrice\(1\.0, false\)/
    );
});


test("ignores static-context diagnostics from a different source file", () => {
    const testSource = `package com.example;
class DiscountCalculatorTest {
    void testPrice() {
        DiscountCalculator.calculateFinalPrice(1.0, false);
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createStaticContextDiagnostic(
            "calculateFinalPrice",
            "double,boolean",
            "OtherTest"
        )
    });

    assert.equal(result.code, testSource);
    assert.equal(result.corrections.length, 0);
});


test("counts calls once when Maven reports multiple overload errors", () => {
    const productionSource = `package com.example;
public class DiscountCalculator {
    public double calculateFinalPrice(double price, boolean member) {
        return price;
    }
    public double calculateFinalPrice(int price, boolean member) {
        return price;
    }
}`;
    const testSource = `package com.example;
class DiscountCalculatorTest {
    void testOverloads() {
        calculateFinalPrice(1.0, false);
        calculateFinalPrice(1, true);
    }
}`;
    const diagnostics = [
        createDiagnostic("calculateFinalPrice", "double,boolean"),
        createDiagnostic("calculateFinalPrice", "int,boolean")
    ].join("\n");

    const result = repair({
        productionSource,
        testSource,
        diagnostics
    });

    assert.equal(result.corrections.length, 1);
    assert.equal(result.corrections[0].callCount, 2);
});


test("repairs an unqualified invocation inside assertThrows", () => {
    const testSource = `package com.example;
import org.junit.jupiter.api.Test;
class DiscountCalculatorTest {
    @Test void rejectsNegativePrice() {
        assertThrows(IllegalArgumentException.class,
            () -> calculateFinalPrice(-1.0, false));
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.match(
        result.code,
        /-> new DiscountCalculator\(\)\.calculateFinalPrice\(-1\.0, false\)/
    );
});


test("preserves existing object and class receivers while fixing bare calls", () => {
    const productionSource = `package com.example;
public class DiscountCalculator {
    public double calculateFinalPrice(double price, boolean member) {
        return price;
    }
    public static double fixedPrice(double price) {
        return price;
    }
}`;
    const testSource = `package com.example;
import org.junit.jupiter.api.Test;
class DiscountCalculatorTest {
    @Test void usesReceivers() {
        DiscountCalculator calculator = new DiscountCalculator();
        calculator.calculateFinalPrice(10.0, true);
        DiscountCalculator.fixedPrice(10.0);
        calculateFinalPrice(20.0, false);
    }
}`;

    const result = repair({
        productionSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.equal(result.corrections[0].callCount, 1);
    assert.match(
        result.code,
        /calculator\.calculateFinalPrice\(10\.0, true\)/
    );
    assert.match(
        result.code,
        /DiscountCalculator\.fixedPrice\(10\.0\)/
    );
    assert.match(
        result.code,
        /new DiscountCalculator\(\)\.calculateFinalPrice\(20\.0, false\)/
    );
});


test("does not qualify a static production method", () => {
    const productionSource = `package com.example;
public class DiscountCalculator {
    public static double calculateFinalPrice(double price, boolean member) {
        return price;
    }
}`;
    const testSource = `package com.example;
import org.junit.jupiter.api.Test;
class DiscountCalculatorTest {
    @Test void callsStaticMethod() {
        calculateFinalPrice(10.0, true);
    }
}`;

    const result = repair({
        productionSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.equal(result.code, testSource);
    assert.equal(result.corrections.length, 0);
});


test("preserves comments, strings, and method declarations", () => {
    const testSource = `package com.example;
import org.junit.jupiter.api.Test;
class DiscountCalculatorTest {
    // calculateFinalPrice(1.0, true)
    String example = "calculateFinalPrice(1.0, true)";
    @Test void testPrice() {
        assertEquals(1.0, calculateFinalPrice(1.0, false));
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.match(result.code, /\/\/ calculateFinalPrice\(1\.0, true\)/);
    assert.match(
        result.code,
        /"calculateFinalPrice\(1\.0, true\)"/
    );
    assert.match(
        result.code,
        /assertEquals\(1\.0, new DiscountCalculator\(\)\.calculateFinalPrice/
    );
});


test("uses the implicit default constructor when none is declared", () => {
    const result = repair({
        productionSource: discountCalculatorSource,
        testSource: `package com.example;
class DiscountCalculatorTest {
    void testPrice() {
        calculateFinalPrice(1.0, false);
    }
}`,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.match(
        result.code,
        /new DiscountCalculator\(\)\.calculateFinalPrice/
    );
});


test("does not guess when no accessible no-argument constructor exists", () => {
    const productionSource = `package com.example;
public class DiscountCalculator {
    private DiscountCalculator() {}
    public double calculateFinalPrice(double price, boolean member) {
        return price;
    }
}`;
    const testSource = `package com.example;
class DiscountCalculatorTest {
    void testPrice() {
        calculateFinalPrice(1.0, false);
    }
}`;

    const result = repair({
        productionSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.equal(result.code, testSource);
    assert.equal(result.corrections.length, 0);
    assert.equal(result.skipped.length, 1);
});


test("does not assume a no-argument constructor when parameters are required", () => {
    const productionSource = `package com.example;
public class DiscountCalculator {
    public DiscountCalculator(String currency) {}
    public double calculateFinalPrice(double price, boolean member) {
        return price;
    }
}`;
    const testSource = `package com.example;
class DiscountCalculatorTest {
    void testPrice() {
        calculateFinalPrice(1.0, false);
    }
}`;

    const result = repair({
        productionSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.equal(result.code, testSource);
    assert.equal(result.corrections.length, 0);
    assert.equal(result.skipped.length, 1);
});


test("does not rewrite a method declaration in the test class", () => {
    const testSource = `package com.example;
class DiscountCalculatorTest {
    private double calculateFinalPrice(double price, boolean member) {
        return price;
    }
    void testPrice() {
        calculateFinalPrice(1.0, false);
    }
}`;

    const result = repair({
        productionSource: discountCalculatorSource,
        testSource,
        diagnostics: createDiagnostic(
            "calculateFinalPrice",
            "double,boolean"
        )
    });

    assert.equal(result.code, testSource);
    assert.equal(result.corrections.length, 0);
});
