const MEMBER_MODIFIERS = new Set([
    "abstract",
    "default",
    "final",
    "native",
    "private",
    "protected",
    "public",
    "static",
    "strictfp",
    "synchronized"
]);

const NON_TYPE_PREFIX_KEYWORDS = new Set([
    "assert",
    "break",
    "case",
    "catch",
    "continue",
    "do",
    "else",
    "finally",
    "for",
    "if",
    "new",
    "return",
    "switch",
    "throw",
    "try",
    "while"
]);

const IDENTIFIER_START = /^[$_\p{ID_Start}\p{Sc}\p{Pc}]$/u;
const IDENTIFIER_PART = /^[$_\u200C\u200D\p{ID_Continue}\p{Sc}\p{Pc}]$/u;


function tokenizeJava(source) {
    if (
        typeof source !== "string" ||
        /\\u[0-9a-fA-F]{4}/.test(source)
    ) {
        return null;
    }

    const tokens = [];
    let index = 0;

    while (index < source.length) {
        const character = source[index];

        if (/\s/.test(character)) {
            index += 1;
            continue;
        }

        if (source.startsWith("//", index)) {
            index += 2;

            while (
                index < source.length &&
                source[index] !== "\n" &&
                source[index] !== "\r"
            ) {
                index += 1;
            }

            continue;
        }

        if (source.startsWith("/*", index)) {
            const commentEnd = source.indexOf("*/", index + 2);

            if (commentEnd < 0) {
                return null;
            }

            index = commentEnd + 2;
            continue;
        }

        if (character === "\"" || character === "'") {
            const start = index;
            const textBlock =
                character === "\"" &&
                source.startsWith("\"\"\"", index);
            const delimiter = textBlock ? "\"\"\"" : character;

            index += delimiter.length;
            let closed = false;

            while (index < source.length) {
                if (source[index] === "\\") {
                    index += 2;
                    continue;
                }

                if (source.startsWith(delimiter, index)) {
                    index += delimiter.length;
                    closed = true;
                    break;
                }

                index += 1;
            }

            if (!closed) {
                return null;
            }

            tokens.push({
                kind: "literal",
                value: source.slice(start, index),
                start,
                end: index
            });
            continue;
        }

        const codePoint = String.fromCodePoint(
            source.codePointAt(index)
        );

        if (IDENTIFIER_START.test(codePoint)) {
            const start = index;
            index += codePoint.length;

            while (index < source.length) {
                const nextCodePoint = String.fromCodePoint(
                    source.codePointAt(index)
                );

                if (!IDENTIFIER_PART.test(nextCodePoint)) {
                    break;
                }

                index += nextCodePoint.length;
            }

            tokens.push({
                kind: "identifier",
                value: source.slice(start, index),
                start,
                end: index
            });
            continue;
        }

        const start = index;
        let value = character;

        if (
            source.startsWith("::", index) ||
            source.startsWith("->", index)
        ) {
            value = source.slice(index, index + 2);
        } else if (source.startsWith("...", index)) {
            value = "...";
        }

        index += value.length;
        tokens.push({
            kind: "punctuation",
            value,
            start,
            end: index
        });
    }

    return tokens;
}


function findMatchingToken(tokens, startIndex, openToken, closeToken) {
    if (tokens[startIndex]?.value !== openToken) {
        return -1;
    }

    let depth = 0;

    for (let index = startIndex; index < tokens.length; index += 1) {
        if (tokens[index].value === openToken) {
            depth += 1;
        } else if (tokens[index].value === closeToken) {
            depth -= 1;

            if (depth === 0) {
                return index;
            }
        }
    }

    return -1;
}


function stripAnnotations(tokens) {
    const result = [];

    for (let index = 0; index < tokens.length; index += 1) {
        if (tokens[index].value !== "@") {
            result.push(tokens[index]);
            continue;
        }

        index += 1;

        if (!tokens[index] || tokens[index].kind !== "identifier") {
            return null;
        }

        while (
            tokens[index + 1]?.value === "." &&
            tokens[index + 2]?.kind === "identifier"
        ) {
            index += 2;
        }

        if (tokens[index + 1]?.value === "(") {
            const annotationEnd = findMatchingToken(
                tokens,
                index + 1,
                "(",
                ")"
            );

            if (annotationEnd < 0) {
                return null;
            }

            index = annotationEnd;
        }
    }

    return result;
}


function analyzeMemberPrefix(prefixTokens) {
    const tokens = stripAnnotations(prefixTokens);

    if (!tokens) {
        return null;
    }

    let index = 0;
    const modifiers = [];

    while (MEMBER_MODIFIERS.has(tokens[index]?.value)) {
        modifiers.push(tokens[index].value);
        index += 1;
    }

    if (tokens[index]?.value === "<") {
        const typeParametersEnd = findMatchingToken(
            tokens,
            index,
            "<",
            ">"
        );

        if (typeParametersEnd < 0) {
            return null;
        }

        index = typeParametersEnd + 1;
    }

    const returnTypeTokens = tokens.slice(index);
    const validTypeTokens = new Set([
        ".",
        "<",
        ">",
        "?",
        "[",
        "]",
        "&",
        "..."
    ]);

    if (
        returnTypeTokens.some(token =>
            token.kind !== "identifier" &&
            !validTypeTokens.has(token.value)
        )
    ) {
        return null;
    }

    return {
        modifiers,
        hasReturnType: returnTypeTokens.length > 0
    };
}


function getDeclarationTerminator(tokens, closeParenthesisIndex) {
    let index = closeParenthesisIndex + 1;

    if (tokens[index]?.value === "throws") {
        index += 1;

        while (
            index < tokens.length &&
            tokens[index].value !== "{" &&
            tokens[index].value !== ";"
        ) {
            index += 1;
        }
    }

    return tokens[index]?.value === "{" ||
        tokens[index]?.value === ";"
        ? index
        : -1;
}


function splitTokenSegments(tokens, startIndex, endIndex) {
    if (startIndex >= endIndex) {
        return [];
    }

    const segments = [];
    let segmentStart = startIndex;
    let angleDepth = 0;
    let parenthesisDepth = 0;
    let bracketDepth = 0;

    for (let index = startIndex; index < endIndex; index += 1) {
        const value = tokens[index].value;

        if (value === "<") {
            angleDepth += 1;
        } else if (value === ">") {
            angleDepth -= 1;

            if (angleDepth < 0) {
                return null;
            }
        } else if (value === "(") {
            parenthesisDepth += 1;
        } else if (value === ")") {
            parenthesisDepth -= 1;
        } else if (value === "[") {
            bracketDepth += 1;
        } else if (value === "]") {
            bracketDepth -= 1;
        } else if (
            value === "," &&
            angleDepth === 0 &&
            parenthesisDepth === 0 &&
            bracketDepth === 0
        ) {
            segments.push(tokens.slice(segmentStart, index));
            segmentStart = index + 1;
        }
    }

    if (
        angleDepth !== 0 ||
        parenthesisDepth !== 0 ||
        bracketDepth !== 0
    ) {
        return null;
    }

    segments.push(tokens.slice(segmentStart, endIndex));
    return segments;
}


function normalizeTypeTokens(tokens) {
    return tokens
        .map(token => token.value)
        .join("")
        .replace(/\.\.\./g, "[]")
        .replace(/\s+/g, "");
}


function parseParameterTypes(tokens, openIndex, closeIndex) {
    const segments = splitTokenSegments(
        tokens,
        openIndex + 1,
        closeIndex
    );

    if (!segments) {
        return null;
    }

    const types = [];

    for (const segment of segments) {
        let parameterTokens = stripAnnotations(segment);

        if (!parameterTokens) {
            return null;
        }

        parameterTokens = parameterTokens.filter(
            token => token.value !== "final"
        );

        if (
            parameterTokens.length === 0 ||
            parameterTokens.some(token => token.value === "this")
        ) {
            return null;
        }

        let nameIndex = -1;

        for (
            let index = parameterTokens.length - 1;
            index >= 0;
            index -= 1
        ) {
            if (parameterTokens[index].kind === "identifier") {
                nameIndex = index;
                break;
            }
        }

        if (nameIndex <= 0) {
            return null;
        }

        const suffixTokens = parameterTokens.slice(nameIndex + 1);

        if (
            suffixTokens.some((token, index) =>
                index % 2 === 0
                    ? token.value !== "["
                    : token.value !== "]"
            ) ||
            suffixTokens.length % 2 !== 0
        ) {
            return null;
        }

        const typeTokens = [
            ...parameterTokens.slice(0, nameIndex),
            ...suffixTokens
        ];

        if (typeTokens.length === 0) {
            return null;
        }

        types.push(normalizeTypeTokens(typeTokens));
    }

    return types;
}


function findTopLevelClass(tokens, className) {
    let braceDepth = 0;

    for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];

        if (
            braceDepth === 0 &&
            token.value === "class" &&
            tokens[index + 1]?.value === className
        ) {
            let bodyOpenIndex = index + 2;

            while (
                bodyOpenIndex < tokens.length &&
                tokens[bodyOpenIndex].value !== "{"
            ) {
                if (tokens[bodyOpenIndex].value === ";") {
                    return null;
                }

                bodyOpenIndex += 1;
            }

            const bodyCloseIndex = findMatchingToken(
                tokens,
                bodyOpenIndex,
                "{",
                "}"
            );

            if (bodyCloseIndex < 0) {
                return null;
            }

            let headerStartIndex = index - 1;

            while (
                headerStartIndex >= 0 &&
                tokens[headerStartIndex].value !== ";" &&
                tokens[headerStartIndex].value !== "}"
            ) {
                headerStartIndex -= 1;
            }

            const headerTokens = tokens.slice(
                headerStartIndex + 1,
                index
            );
            const unannotatedHeader = stripAnnotations(headerTokens);

            if (!unannotatedHeader) {
                return null;
            }

            return {
                className,
                bodyOpenIndex,
                bodyCloseIndex,
                isAbstract: unannotatedHeader.some(
                    headerToken => headerToken.value === "abstract"
                ),
                hasInheritedTypes: unannotatedHeader.some(
                    headerToken =>
                        headerToken.value === "extends" ||
                        headerToken.value === "implements"
                ),
                hasAnnotation: headerTokens.some(
                    headerToken => headerToken.value === "@"
                )
            };
        }

        if (token.value === "{") {
            braceDepth += 1;
        } else if (token.value === "}") {
            braceDepth -= 1;
        }
    }

    return null;
}


function parseClassMembers(tokens, classInfo) {
    const methods = [];
    const constructors = [];
    let depth = 0;
    let memberStartIndex = classInfo.bodyOpenIndex + 1;

    for (
        let index = classInfo.bodyOpenIndex + 1;
        index < classInfo.bodyCloseIndex;
        index += 1
    ) {
        const token = tokens[index];

        if (
            depth === 0 &&
            token.kind === "identifier" &&
            tokens[index + 1]?.value === "("
        ) {
            const closeParenthesisIndex = findMatchingToken(
                tokens,
                index + 1,
                "(",
                ")"
            );

            if (closeParenthesisIndex >= 0) {
                const declarationEndIndex = getDeclarationTerminator(
                    tokens,
                    closeParenthesisIndex
                );

                if (declarationEndIndex >= 0) {
                    const prefix = analyzeMemberPrefix(
                        tokens.slice(memberStartIndex, index)
                    );

                    if (prefix) {
                        const parameterTypes = parseParameterTypes(
                            tokens,
                            index + 1,
                            closeParenthesisIndex
                        );
                        const hasThrows = tokens
                            .slice(
                                closeParenthesisIndex + 1,
                                declarationEndIndex
                            )
                            .some(item => item.value === "throws");

                        if (
                            token.value === classInfo.className &&
                            !prefix.hasReturnType
                        ) {
                            constructors.push({
                                parameterTypes,
                                modifiers: prefix.modifiers,
                                hasThrows
                            });
                        } else if (prefix.hasReturnType) {
                            methods.push({
                                name: token.value,
                                parameterTypes,
                                isStatic: prefix.modifiers.includes("static"),
                                tokenIndex: index
                            });
                        }
                    }
                }
            }
        }

        if (token.value === "{") {
            depth += 1;
        } else if (token.value === "}") {
            depth -= 1;

            if (depth === 0) {
                memberStartIndex = index + 1;
            }
        } else if (token.value === ";" && depth === 0) {
            memberStartIndex = index + 1;
        }
    }

    return {
        methods,
        constructors
    };
}


function getPackageName(tokens) {
    for (let index = 0; index < tokens.length; index += 1) {
        if (tokens[index].value !== "package") {
            continue;
        }

        const packageParts = [];

        for (
            let packageIndex = index + 1;
            packageIndex < tokens.length &&
            tokens[packageIndex].value !== ";";
            packageIndex += 1
        ) {
            if (
                tokens[packageIndex].kind !== "identifier" &&
                tokens[packageIndex].value !== "."
            ) {
                return null;
            }

            packageParts.push(tokens[packageIndex].value);
        }

        return packageParts.join("");
    }

    return "";
}


function hasAccessibleNoArgumentConstructor(classInfo, constructors) {
    if (classInfo.isAbstract) {
        return false;
    }

    if (constructors.length === 0) {
        return !classInfo.hasAnnotation;
    }

    return constructors.some(constructor => {
        const access = constructor.modifiers.find(modifier =>
            ["private", "protected", "public"].includes(modifier)
        );

        return (
            constructor.parameterTypes?.length === 0 &&
            access !== "private" &&
            !constructor.hasThrows
        );
    });
}


function hasExplicitStaticImport(tokens, methodName) {
    for (let index = 0; index < tokens.length; index += 1) {
        if (
            tokens[index].value !== "import" ||
            tokens[index + 1]?.value !== "static"
        ) {
            continue;
        }

        let endIndex = index + 2;

        while (
            endIndex < tokens.length &&
            tokens[endIndex].value !== ";"
        ) {
            endIndex += 1;
        }

        if (tokens[endIndex - 1]?.value === methodName) {
            return true;
        }

        index = endIndex;
    }

    return false;
}


function hasNestedTypeDeclaration(tokens, classInfo) {
    const nestedTypeKeywords = new Set([
        "class",
        "enum",
        "interface",
        "record"
    ]);

    for (
        let index = classInfo.bodyOpenIndex + 1;
        index < classInfo.bodyCloseIndex;
        index += 1
    ) {
        if (
            nestedTypeKeywords.has(tokens[index].value) &&
            tokens[index - 1]?.value !== "." &&
            tokens[index + 1]?.type === "identifier"
        ) {
            return true;
        }
    }

    return false;
}


function splitDiagnosticParameterTypes(parameterText) {
    if (!parameterText.trim()) {
        return [];
    }

    const types = [];
    let start = 0;
    let angleDepth = 0;
    let bracketDepth = 0;

    for (let index = 0; index < parameterText.length; index += 1) {
        const character = parameterText[index];

        if (character === "<") {
            angleDepth += 1;
        } else if (character === ">") {
            angleDepth -= 1;

            if (angleDepth < 0) {
                return null;
            }
        } else if (character === "[") {
            bracketDepth += 1;
        } else if (character === "]") {
            bracketDepth -= 1;
        } else if (
            character === "," &&
            angleDepth === 0 &&
            bracketDepth === 0
        ) {
            types.push(parameterText.slice(start, index));
            start = index + 1;
        }
    }

    if (angleDepth !== 0 || bracketDepth !== 0) {
        return null;
    }

    types.push(parameterText.slice(start));

    return types.map(type =>
        type.replace(/\.\.\./g, "[]").replace(/\s+/g, "")
    );
}


function findMissingMethodDiagnostics(
    compilerOutput,
    testClassName,
    testPackageName
) {
    const fullyQualifiedTestName = testPackageName
        ? `${testPackageName}.${testClassName}`
        : testClassName;
    const diagnostics = [];
    let searchIndex = 0;

    while (searchIndex < compilerOutput.length) {
        const errorIndex = compilerOutput.indexOf(
            "cannot find symbol",
            searchIndex
        );

        if (errorIndex < 0) {
            break;
        }

        const nextErrorIndex = compilerOutput.indexOf(
            "cannot find symbol",
            errorIndex + "cannot find symbol".length
        );
        const blockEnd = nextErrorIndex < 0
            ? Math.min(compilerOutput.length, errorIndex + 2000)
            : Math.min(nextErrorIndex, errorIndex + 2000);
        const diagnosticBlock = compilerOutput.slice(
            errorIndex,
            blockEnd
        );
        const methodMatch = diagnosticBlock.match(
            /\bsymbol:\s*method\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/m
        );
        const locationMatch = diagnosticBlock.match(
            /\blocation:\s*class\s+([A-Za-z_$][\w.$]*)/m
        );

        if (
            methodMatch &&
            locationMatch &&
            locationMatch[1] === fullyQualifiedTestName
        ) {
            const parameterTypes = splitDiagnosticParameterTypes(
                methodMatch[2]
            );

            if (parameterTypes) {
                diagnostics.push({
                    kind: "missing-symbol",
                    methodName: methodMatch[1],
                    parameterTypes
                });
            }
        }

        searchIndex = errorIndex + "cannot find symbol".length;
    }

    const uniqueDiagnostics = new Map();

    for (const diagnostic of diagnostics) {
        const key = [
            diagnostic.methodName,
            ...diagnostic.parameterTypes
        ].join("\0");

        uniqueDiagnostics.set(key, diagnostic);
    }

    return [...uniqueDiagnostics.values()];
}


function findNonStaticContextDiagnostics(
    compilerOutput,
    testClassName
) {
    const methodPattern =
        /\bnon-static method\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s+cannot be referenced from a static context/g;
    const escapedTestClassName = testClassName.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
    );
    const testFilePattern = new RegExp(
        `(?:^|[\\\\/])${escapedTestClassName}\\.java:\\[\\d+,\\d+\\]`
    );
    const diagnostics = [];
    let methodMatch;

    while ((methodMatch = methodPattern.exec(compilerOutput)) !== null) {
        const lineStart = compilerOutput.lastIndexOf(
            "\n",
            methodMatch.index
        ) + 1;
        const lineEnd = compilerOutput.indexOf(
            "\n",
            methodMatch.index
        );
        const diagnosticLine = compilerOutput.slice(
            lineStart,
            lineEnd < 0 ? compilerOutput.length : lineEnd
        );

        if (!testFilePattern.test(diagnosticLine)) {
            continue;
        }

        const parameterTypes = splitDiagnosticParameterTypes(
            methodMatch[2]
        );

        if (parameterTypes) {
            diagnostics.push({
                kind: "static-context",
                methodName: methodMatch[1],
                parameterTypes
            });
        }
    }

    return diagnostics;
}


function getInvocationInsertionStart(tokens, methodTokenIndex) {
    const previousToken = tokens[methodTokenIndex - 1];

    if (
        previousToken?.value === "." ||
        previousToken?.value === "::"
    ) {
        return null;
    }

    if (previousToken?.value !== ">") {
        return tokens[methodTokenIndex].start;
    }

    let angleDepth = 0;

    for (let index = methodTokenIndex - 1; index >= 0; index -= 1) {
        if (tokens[index].value === ">") {
            angleDepth += 1;
        } else if (tokens[index].value === "<") {
            angleDepth -= 1;

            if (angleDepth === 0) {
                const beforeTypeArguments = tokens[index - 1]?.value;

                if (
                    beforeTypeArguments === "." ||
                    beforeTypeArguments === "::"
                ) {
                    return null;
                }

                if (
                    beforeTypeArguments === undefined ||
                    [
                        "{",
                        "}",
                        "(",
                        ")",
                        ";",
                        ",",
                        "=",
                        "->",
                        ":",
                        "return",
                        "throw"
                    ].includes(beforeTypeArguments)
                ) {
                    return tokens[index].start;
                }

                return null;
            }
        }
    }

    return tokens[methodTokenIndex].start;
}


function getClassQualifiedCallTokens(
    tokens,
    classInfo,
    methodName,
    productionPackageName,
    productionClassName
) {
    const validReceivers = new Set([
        productionClassName,
        productionPackageName
            ? `${productionPackageName}.${productionClassName}`
            : productionClassName
    ]);
    const callTokens = [];

    for (
        let methodIndex = classInfo.bodyOpenIndex + 1;
        methodIndex < classInfo.bodyCloseIndex;
        methodIndex += 1
    ) {
        if (
            tokens[methodIndex].kind !== "identifier" ||
            tokens[methodIndex].value !== methodName ||
            tokens[methodIndex + 1]?.value !== "("
        ) {
            continue;
        }

        let receiverSeparatorIndex = methodIndex - 1;

        if (tokens[receiverSeparatorIndex]?.value === ">") {
            let genericDepth = 0;

            for (
                ;
                receiverSeparatorIndex >= classInfo.bodyOpenIndex;
                receiverSeparatorIndex -= 1
            ) {
                if (tokens[receiverSeparatorIndex].value === ">") {
                    genericDepth += 1;
                } else if (tokens[receiverSeparatorIndex].value === "<") {
                    genericDepth -= 1;

                    if (genericDepth === 0) {
                        receiverSeparatorIndex -= 1;
                        break;
                    }
                }
            }
        }

        if (tokens[receiverSeparatorIndex]?.value !== ".") {
            continue;
        }

        let receiverEndIndex = receiverSeparatorIndex - 1;

        if (tokens[receiverEndIndex]?.kind !== "identifier") {
            continue;
        }

        let receiverStartIndex = receiverEndIndex;

        while (
            tokens[receiverStartIndex - 1]?.value === "." &&
            tokens[receiverStartIndex - 2]?.kind === "identifier"
        ) {
            receiverStartIndex -= 2;
        }

        const receiverName = tokens
            .slice(receiverStartIndex, receiverEndIndex + 1)
            .map(token => token.value)
            .join("");

        if (!validReceivers.has(receiverName)) {
            continue;
        }

        const closeParenthesisIndex = findMatchingToken(
            tokens,
            methodIndex + 1,
            "(",
            ")"
        );

        if (closeParenthesisIndex < 0) {
            continue;
        }

        const declarationTerminator = getDeclarationTerminator(
            tokens,
            closeParenthesisIndex
        );

        if (
            declarationTerminator >= 0 &&
            tokens[declarationTerminator].value === "{"
        ) {
            continue;
        }

        callTokens.push({
            ...tokens[methodIndex],
            receiverStart: tokens[receiverStartIndex].start,
            receiverEnd: tokens[receiverEndIndex].end
        });
    }

    return callTokens;
}


function getUnqualifiedCallTokens(
    tokens,
    classInfo,
    methodName,
    declaredMethodNames
) {
    if (declaredMethodNames.has(methodName)) {
        return [];
    }

    const callTokens = [];

    for (
        let index = classInfo.bodyOpenIndex + 1;
        index < classInfo.bodyCloseIndex;
        index += 1
    ) {
        if (
            tokens[index].kind !== "identifier" ||
            tokens[index].value !== methodName ||
            tokens[index + 1]?.value !== "(" ||
            ["new", "@"].includes(tokens[index - 1]?.value)
        ) {
            continue;
        }

        const insertionStart = getInvocationInsertionStart(
            tokens,
            index
        );

        if (insertionStart === null) {
            continue;
        }

        const closeParenthesisIndex = findMatchingToken(
            tokens,
            index + 1,
            "(",
            ")"
        );

        if (closeParenthesisIndex < 0) {
            continue;
        }

        const declarationTerminator = getDeclarationTerminator(
            tokens,
            closeParenthesisIndex
        );

        if (
            declarationTerminator >= 0 &&
            tokens[declarationTerminator].value === "{"
        ) {
            continue;
        }

        if (
            declarationTerminator >= 0 &&
            tokens[declarationTerminator].value === ";"
        ) {
            const previousToken = tokens[index - 1];

            if (
                (
                    previousToken?.kind === "identifier" &&
                    !NON_TYPE_PREFIX_KEYWORDS.has(previousToken.value)
                ) ||
                previousToken?.value === ">" ||
                previousToken?.value === "]"
            ) {
                continue;
            }
        }

        callTokens.push({
            ...tokens[index],
            insertionStart
        });
    }

    return callTokens;
}


function hasSameSignature(leftTypes, rightTypes) {
    return (
        leftTypes.length === rightTypes.length &&
        leftTypes.every(
            (type, index) => type === rightTypes[index]
        )
    );
}


export function repairNonStaticMethodInvocations({
    productionSource,
    testSource,
    compilerOutput,
    productionClassName,
    testClassName
}) {
    const unchanged = {
        code: testSource,
        detected: [],
        verified: [],
        corrections: [],
        skipped: []
    };

    const productionTokens = tokenizeJava(productionSource);
    const testTokens = tokenizeJava(testSource);

    if (!productionTokens || !testTokens) {
        return unchanged;
    }

    const productionPackageName = getPackageName(productionTokens);
    const testPackageName = getPackageName(testTokens);

    if (
        productionPackageName === null ||
        testPackageName === null ||
        productionPackageName !== testPackageName
    ) {
        return unchanged;
    }

    const productionClass = findTopLevelClass(
        productionTokens,
        productionClassName
    );
    const testClass = findTopLevelClass(
        testTokens,
        testClassName
    );

    if (!productionClass || !testClass) {
        return unchanged;
    }

    if (
        testClass.hasInheritedTypes ||
        hasNestedTypeDeclaration(testTokens, testClass)
    ) {
        return unchanged;
    }

    const productionMembers = parseClassMembers(
        productionTokens,
        productionClass
    );
    const testMembers = parseClassMembers(testTokens, testClass);
    const compilerDiagnostics = [
        ...findMissingMethodDiagnostics(
            compilerOutput,
            testClassName,
            testPackageName
        ),
        ...findNonStaticContextDiagnostics(
            compilerOutput,
            testClassName
        )
    ];
    const edits = [];
    const seenEdits = new Set();
    const detected = [];
    const verified = [];
    const skipped = [];

    const diagnosticsByMethod = new Map();

    for (const diagnostic of compilerDiagnostics) {
        const methodDiagnostics =
            diagnosticsByMethod.get(diagnostic.methodName) || [];
        methodDiagnostics.push(diagnostic);
        diagnosticsByMethod.set(
            diagnostic.methodName,
            methodDiagnostics
        );
    }

    for (const [methodName, methodDiagnostics] of diagnosticsByMethod) {
        const sameNamedMethods = productionMembers.methods.filter(
            method => method.name === methodName
        );
        const matchingMethods = new Set();

        for (const diagnostic of methodDiagnostics) {
            const matches = sameNamedMethods.filter(
                method =>
                    method.parameterTypes &&
                    hasSameSignature(
                        method.parameterTypes,
                        diagnostic.parameterTypes
                    )
            );

            if (matches.length === 1) {
                matchingMethods.add(matches[0]);
            }
        }

        if (
            matchingMethods.size === 0 ||
            sameNamedMethods.some(method => method.isStatic)
        ) {
            continue;
        }

        const callTokens = [];
        const hasMissingSymbolDiagnostic = methodDiagnostics.some(
            diagnostic => diagnostic.kind === "missing-symbol"
        );
        const hasStaticContextDiagnostic = methodDiagnostics.some(
            diagnostic => diagnostic.kind === "static-context"
        );

        if (
            (
                hasMissingSymbolDiagnostic ||
                hasStaticContextDiagnostic
            ) &&
            !hasExplicitStaticImport(testTokens, methodName)
        ) {
            callTokens.push(
                ...getUnqualifiedCallTokens(
                    testTokens,
                    testClass,
                    methodName,
                    new Set(testMembers.methods.map(method => method.name))
                ).map(callToken => ({
                    ...callToken,
                    editStart: callToken.insertionStart,
                    editEnd: callToken.insertionStart
                }))
            );
        }

        if (
            hasMissingSymbolDiagnostic ||
            hasStaticContextDiagnostic
        ) {
            callTokens.push(
                ...getClassQualifiedCallTokens(
                    testTokens,
                    testClass,
                    methodName,
                    productionPackageName,
                    productionClassName
                ).map(callToken => ({
                    ...callToken,
                    editStart: callToken.receiverStart,
                    editEnd: callToken.receiverEnd
                }))
            );
        }

        if (callTokens.length === 0) {
            continue;
        }

        detected.push({
            methodName,
            callCount: callTokens.length
        });
        verified.push({
            methodName,
            callCount: callTokens.length
        });

        if (
            !hasAccessibleNoArgumentConstructor(
                productionClass,
                productionMembers.constructors
            )
        ) {
            skipped.push({
                methodName,
                reason: "No safe accessible no-argument constructor was found."
            });
            continue;
        }

        for (const callToken of callTokens) {
            if (seenEdits.has(callToken.start)) {
                continue;
            }

            seenEdits.add(callToken.start);
            edits.push({
                start: callToken.editStart,
                end: callToken.editEnd,
                value: callToken.receiverStart === undefined
                    ? `new ${productionClassName}().`
                    : `new ${productionClassName}()`
            });
        }

        if (callTokens.length > 0) {
            const priorCorrection = unchanged.corrections.find(
                correction =>
                    correction.methodName === methodName
            );

            if (priorCorrection) {
                priorCorrection.callCount += callTokens.filter(
                    callToken => !priorCorrection.callStarts.has(callToken.start)
                ).length;

                for (const callToken of callTokens) {
                    priorCorrection.callStarts.add(callToken.start);
                }
            } else {
                unchanged.corrections.push({
                    methodName,
                    callCount: callTokens.length,
                    callStarts: new Set(
                        callTokens.map(callToken => callToken.start)
                    )
                });
            }
        }
    }

    let correctedCode = testSource;

    for (const edit of edits.sort(
        (left, right) => right.start - left.start
    )) {
        correctedCode =
            correctedCode.slice(0, edit.start) +
            edit.value +
            correctedCode.slice(edit.end);
    }

    return {
        code: correctedCode,
        detected,
        verified,
        corrections: unchanged.corrections.map(
            ({ methodName, callCount }) => ({
                methodName,
                callCount
            })
        ),
        skipped
    };
}
