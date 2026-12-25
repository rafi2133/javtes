
import express from "express";
import mongoose from "mongoose";
import multer from "multer";
import AdmZip from "adm-zip";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";

import Project from "../models/Project.js";
import axios from "axios";

const router = express.Router();

// ==========================================
// 1. WORKSPACE CONFIGURATION
// ==========================================

const currentFile = fileURLToPath(import.meta.url);
const currentDirectory = path.dirname(currentFile);

const WORKSPACE_DIR = path.resolve(
    currentDirectory,
    "../../workspace"
);

// ==========================================
// 2. MULTER UPLOAD CONFIGURATION
// ==========================================

const upload = multer({
    storage: multer.memoryStorage(),

    limits: {
        fileSize: 20 * 1024 * 1024
    },

    fileFilter: (req, file, callback) => {
        if (!file.originalname.toLowerCase().endsWith(".zip")) {
            return callback(
                new Error("Only ZIP files are allowed.")
            );
        }

        callback(null, true);
    }
});

// Handle upload errors
const uploadProjectZip = (req, res, next) => {
    upload.single("projectZip")(req, res, (error) => {
        if (error) {
            return res.status(400).json({
                success: false,
                message: error.message
            });
        }

        next();
    });
};

// ==========================================
// 3. HELPER FUNCTIONS
// ==========================================

// Normalize and validate ZIP entry paths
function normalizeEntryName(entryName) {
    const normalized = entryName.replace(/\\/g, "/");

    if (
        !normalized ||
        normalized.startsWith("/") ||
        /^[a-zA-Z]:/.test(normalized) ||
        normalized.includes("\0")
    ) {
        throw new Error("Invalid file path.");
    }

    const segments = normalized.split("/");

    if (segments.some(segment => segment === "..")) {
        throw new Error("Unsafe file path detected.");
    }

    return segments
        .filter(segment => segment && segment !== ".")
        .join("/");
}


// Safely resolve a file destination
function getSafeDestination(root, relativePath) {
    if (!relativePath) {
        throw new Error("File path cannot be empty.");
    }

    const destination = path.resolve(
        root,
        ...relativePath.split("/")
    );

    const relative = path.relative(root, destination);

    if (
        !relative ||
        relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
    ) {
        throw new Error("Unsafe destination path.");
    }

    return destination;
}


// Resolve an imported project directory
function resolveImportedProject(project) {
    if (
        project.sourceType !== "uploaded" ||
        !project.workspacePath
    ) {
        throw new Error(
            "This project has no imported source files."
        );
    }

    const workspaceDirectory = path.resolve(
        WORKSPACE_DIR,
        project.workspacePath
    );

    const workspaceRelative = path.relative(
        WORKSPACE_DIR,
        workspaceDirectory
    );

    if (
        !workspaceRelative ||
        workspaceRelative.startsWith("..") ||
        path.isAbsolute(workspaceRelative)
    ) {
        throw new Error("Invalid project workspace.");
    }

    const projectRoot = path.resolve(
        workspaceDirectory,
        project.projectRoot || "."
    );

    const rootRelative = path.relative(
        workspaceDirectory,
        projectRoot
    );

    if (
        rootRelative === ".." ||
        rootRelative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(rootRelative)
    ) {
        throw new Error("Invalid project root.");
    }

    return projectRoot;
}


// Recursively find Java source files
async function collectJavaFiles(directory, projectRoot) {
    const results = [];

    let entries;

    try {
        entries = await fs.readdir(directory, {
            withFileTypes: true
        });
    } catch (error) {
        if (error.code === "ENOENT") {
            return results;
        }

        throw error;
    }

    for (const entry of entries) {
        // Ignore symbolic links
        if (entry.isSymbolicLink()) {
            continue;
        }

        const fullPath = path.join(
            directory,
            entry.name
        );

        if (entry.isDirectory()) {
            const nestedFiles = await collectJavaFiles(
                fullPath,
                projectRoot
            );

            results.push(...nestedFiles);
        } else if (
            entry.isFile() &&
            entry.name.endsWith(".java")
        ) {
            const relativePath = path.relative(
                projectRoot,
                fullPath
            ).split(path.sep).join("/");

            results.push({
                name: entry.name,
                path: relativePath,
                type: "java"
            });
        }
    }

    return results;
}



// Execute Maven tests with a time limit and bounded output.

function runMavenTests(projectRoot, testClassName = null) {
    return new Promise((resolve, reject) => {
        const isWindows = process.platform === "win32";

        // Validate the optional test class name.
        // Only allow a simple Java class identifier.
        if (
            testClassName !== null &&
            (
                typeof testClassName !== "string" ||
                !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(testClassName)
            )
        ) {
            return reject(
                new Error("Invalid Maven test class name.")
            );
        }

        // Build fixed Maven arguments.
        // Targeted execution uses Surefire's -Dtest option.
        const mavenArgs = [
            "-B",
            "-Dstyle.color=never",
            ...(testClassName
                ? [`-Dtest=${testClassName}`]
                : []),
            "clean",
            "test"
        ];

        // Use a fixed command. Never accept shell arguments
        // directly from an HTTP request.
        const command = isWindows ? "cmd.exe" : "mvn";

        const args = isWindows
            ? [
                "/d",
                "/s",
                "/c",
                `mvn ${mavenArgs.join(" ")}`
            ]
            : mavenArgs;

        const child = spawn(command, args, {
            cwd: projectRoot,
            shell: false,
            windowsHide: true
        });

        let stdout = "";
        let stderr = "";
        let outputBytes = 0;
        let timedOut = false;
        let outputLimitExceeded = false;

        const maxOutputBytes = 2 * 1024 * 1024;
        const timeoutMs = 180000;

        // Stop the complete process tree on Windows.
        function stopProcess() {
            if (!child.pid) {
                return;
            }

            if (isWindows) {
                const killer = spawn(
                    "taskkill",
                    ["/PID", String(child.pid), "/T", "/F"],
                    {
                        windowsHide: true,
                        stdio: "ignore"
                    }
                );

                killer.on("error", () => { });
                killer.unref();
            } else {
                child.kill("SIGTERM");
            }
        }

        function collectOutput(target, chunk) {
            const value = chunk.toString("utf8");

            outputBytes += Buffer.byteLength(value, "utf8");

            if (outputBytes > maxOutputBytes) {
                outputLimitExceeded = true;
                stopProcess();
                return;
            }

            if (target === "stdout") {
                stdout += value;
            } else {
                stderr += value;
            }
        }

        child.stdout.on("data", chunk => {
            collectOutput("stdout", chunk);
        });

        child.stderr.on("data", chunk => {
            collectOutput("stderr", chunk);
        });

        const timer = setTimeout(() => {
            timedOut = true;
            stopProcess();
        }, timeoutMs);

        child.once("error", error => {
            clearTimeout(timer);
            reject(error);
        });

        child.once("close", (exitCode, signal) => {
            clearTimeout(timer);

            if (timedOut) {
                return reject(
                    Object.assign(
                        new Error(
                            "Maven execution exceeded the 180-second limit."
                        ),
                        { code: "MAVEN_TIMEOUT" }
                    )
                );
            }

            if (outputLimitExceeded) {
                return reject(
                    Object.assign(
                        new Error(
                            "Maven output exceeded the 2 MB limit."
                        ),
                        { code: "MAVEN_OUTPUT_LIMIT" }
                    )
                );
            }

            resolve({
                exitCode,
                signal,
                stdout,
                stderr
            });
        });
    });
}


async function validateGeneratedTests(
    projectRoot,
    testRelativePath,
    generatedTestCode
) {
    const validationDirectory = await fs.mkdtemp(
        path.join(os.tmpdir(), "javtes-validation-")
    );

    try {
        // Copy the project into a temporary directory.
        // Exclude build output and unnecessary dependency folders.
        await fs.cp(projectRoot, validationDirectory, {
            recursive: true,
            filter: (source) => {
                const relativePath = path.relative(projectRoot, source);

                if (!relativePath) {
                    return true;
                }

                const firstFolder = relativePath.split(path.sep)[0];

                return ![
                    "target",
                    ".git",
                    "node_modules"
                ].includes(firstFolder);
            }
        });

        // Resolve the generated test file inside the temporary copy.
        const testFilePath = getSafeDestination(
            validationDirectory,
            testRelativePath
        );

        await fs.mkdir(path.dirname(testFilePath), {
            recursive: true
        });

        // Replace only the temporary copy's test file.
        await fs.writeFile(
            testFilePath,
            generatedTestCode,
            "utf8"
        );

        // Compile and execute the complete Maven test suite.

        // Identify the generated test class.
        const testClassName = path.posix.basename(
            testRelativePath,
            ".java"
        );

        // Compile and execute only the generated test class.
        const result = await runMavenTests(
            validationDirectory,
            testClassName
        );


        return {
            passed: result.exitCode === 0,
            exitCode: result.exitCode,
            output: result.stdout,
            errorOutput: result.stderr
        };

    } finally {
        // Always remove the temporary project.
        await fs.rm(validationDirectory, {
            recursive: true,
            force: true
        });
    }
}



function parseXmlAttributes(attributeText) {
    const attributes = {};

    for (const match of attributeText.matchAll(
        /([A-Za-z_:][\w:.-]*)="([^"]*)"/g
    )) {
        const value = match[2]
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&amp;/g, "&");

        attributes[match[1]] = value;
    }

    return attributes;
}


function createCoverageMetric(counter) {
    if (!counter) {
        return null;
    }

    const missed = counter.missed;
    const covered = counter.covered;
    const total = missed + covered;

    return {
        missed,
        covered,
        total,
        percentage: total === 0
            ? null
            : Number(((covered / total) * 100).toFixed(2))
    };
}

// Extract project and selected-class coverage from JaCoCo XML.
function extractJacocoCoverage(xml, sourcePath = null) {
    const packageMatches = [
        ...xml.matchAll(/<package\b([^>]*)>([\s\S]*?)<\/package>/g)
    ];

    const classes = [];
    const totalCounters = {};

    let targetClassName = null;
    let targetPackageName = null;
    let targetSourceName = null;

    if (sourcePath) {
        const relativePath = sourcePath.slice(
            "src/main/java/".length
        );

        targetClassName = relativePath.replace(/\.java$/, "");
        targetPackageName = path.posix.dirname(targetClassName);

        if (targetPackageName === ".") {
            targetPackageName = "";
        }

        targetSourceName = path.posix.basename(relativePath);
    }

    let targetClass = null;
    let targetSourceLines = [];

    for (const packageMatch of packageMatches) {
        const packageAttributes = parseXmlAttributes(
            packageMatch[1]
        );

        const packageName = packageAttributes.name || "";
        const packageBody = packageMatch[2];

        // Read class-level counters, excluding method counters.

        // Read class-level and individual method coverage.
        for (const classMatch of packageBody.matchAll(
            /<class\b([^>]*)>([\s\S]*?)<\/class>/g
        )) {
            const classAttributes = parseXmlAttributes(
                classMatch[1]
            );

            const className = classAttributes.name;
            const classContent = classMatch[2];

            // Extract individual method coverage.
            const methodDetails = [];

            for (const methodMatch of classContent.matchAll(
                /<method\b([^>]*)>([\s\S]*?)<\/method>/g
            )) {
                const methodAttributes = parseXmlAttributes(
                    methodMatch[1]
                );

                const methodCounters = {};

                for (const counterMatch of methodMatch[2].matchAll(
                    /<counter\b([^>]*)\/>/g
                )) {
                    const attributes = parseXmlAttributes(
                        counterMatch[1]
                    );

                    if (!attributes.type) {
                        continue;
                    }

                    methodCounters[attributes.type] = {
                        missed: Number(attributes.missed || 0),
                        covered: Number(attributes.covered || 0)
                    };
                }

                const methodMetrics = {
                    instructions: createCoverageMetric(
                        methodCounters.INSTRUCTION
                    ),
                    branches: createCoverageMetric(
                        methodCounters.BRANCH
                    ),
                    lines: createCoverageMetric(
                        methodCounters.LINE
                    ),
                    complexity: createCoverageMetric(
                        methodCounters.COMPLEXITY
                    ),
                    methods: createCoverageMetric(
                        methodCounters.METHOD
                    )
                };

                methodDetails.push({
                    name: methodAttributes.name,
                    descriptor: methodAttributes.desc,
                    firstLine: Number(methodAttributes.line) || null,
                    metrics: methodMetrics
                });
            }

            // Remove method elements before extracting class-level counters.
            const classBody = classContent.replace(
                /<method\b[\s\S]*?<\/method>/g,
                ""
            );

            const counters = {};

            for (const counterMatch of classBody.matchAll(
                /<counter\b([^>]*)\/>/g
            )) {
                const attributes = parseXmlAttributes(
                    counterMatch[1]
                );

                if (!attributes.type) {
                    continue;
                }

                counters[attributes.type] = {
                    missed: Number(attributes.missed || 0),
                    covered: Number(attributes.covered || 0)
                };
            }

            // Add class counters to project totals.
            for (const [type, counter] of Object.entries(counters)) {
                if (!totalCounters[type]) {
                    totalCounters[type] = {
                        missed: 0,
                        covered: 0
                    };
                }

                totalCounters[type].missed += counter.missed;
                totalCounters[type].covered += counter.covered;
            }

            const metrics = {
                instructions: createCoverageMetric(
                    counters.INSTRUCTION
                ),
                branches: createCoverageMetric(
                    counters.BRANCH
                ),
                lines: createCoverageMetric(
                    counters.LINE
                ),
                methods: createCoverageMetric(
                    counters.METHOD
                ),
                complexity: createCoverageMetric(
                    counters.COMPLEXITY
                )
            };

            const uncoveredMethods = methodDetails.filter(method =>
                method.metrics.instructions?.missed > 0 ||
                method.metrics.branches?.missed > 0 ||
                method.metrics.lines?.missed > 0
            );

            const classInfo = {
                name: className,
                metrics,
                methods: methodDetails,
                uncoveredMethods
            };

            classes.push(classInfo);

            if (className === targetClassName) {
                targetClass = classInfo;
            }
        }





        // Read source-line information for the selected Java file.
        if (sourcePath && packageName === targetPackageName) {
            for (const sourceMatch of packageBody.matchAll(
                /<sourcefile\b([^>]*)>([\s\S]*?)<\/sourcefile>/g
            )) {
                const sourceAttributes = parseXmlAttributes(
                    sourceMatch[1]
                );

                if (sourceAttributes.name !== targetSourceName) {
                    continue;
                }

                targetSourceLines = [
                    ...sourceMatch[2].matchAll(
                        /<line\b([^>]*)\/>/g
                    )
                ].map(lineMatch => {
                    const attributes = parseXmlAttributes(
                        lineMatch[1]
                    );

                    return {
                        line: Number(attributes.nr),
                        missedInstructions: Number(attributes.mi || 0),
                        coveredInstructions: Number(attributes.ci || 0),
                        missedBranches: Number(attributes.mb || 0),
                        coveredBranches: Number(attributes.cb || 0)
                    };
                });
            }
        }
    }

    const totals = {};

    for (const [type, counter] of Object.entries(totalCounters)) {
        const metricNames = {
            INSTRUCTION: "instructions",
            BRANCH: "branches",
            LINE: "lines",
            METHOD: "methods",
            COMPLEXITY: "complexity",
            CLASS: "classes"
        };

        const metricName = metricNames[type];

        if (metricName) {
            totals[metricName] = createCoverageMetric(counter);
        }
    }

    return {
        totals,
        classCount: classes.length,
        targetClass: targetClass
            ? {
                ...targetClass,
                sourceLines: targetSourceLines,
                uncoveredLines: targetSourceLines.filter(line =>
                    line.missedInstructions > 0 ||
                    line.missedBranches > 0
                )
            }
            : null
    };
}



// ==========================================
// 4. CREATE PROJECT MANUALLY
// ==========================================

router.post("/", async (req, res) => {
    try {
        const { name, description } = req.body;

        if (
            typeof name !== "string" ||
            !name.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Project name is required."
            });
        }

        if (
            typeof description !== "undefined" &&
            typeof description !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid project description."
            });
        }

        const project = await Project.create({
            name: name.trim(),
            description: description || ""
        });

        res.status(201).json({
            success: true,
            message: "Project created successfully!",
            project
        });

    } catch (error) {
        console.error("Create project error:", error.message);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});


// ==========================================
// 5. IMPORT JAVA MAVEN PROJECT FROM ZIP
// ==========================================

router.post("/import", uploadProjectZip, async (req, res) => {
    let destination = null;

    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please upload a ZIP file."
            });
        }

        // Validate basic ZIP signature
        const signature = req.file.buffer
            .subarray(0, 2)
            .toString();

        if (signature !== "PK") {
            return res.status(400).json({
                success: false,
                message: "The uploaded file is not a valid ZIP archive."
            });
        }

        const zip = new AdmZip(req.file.buffer);
        const entries = zip.getEntries();

        // Limit the number of entries
        if (entries.length > 1000) {
            throw new Error(
                "The ZIP contains too many files."
            );
        }

        const files = [];
        const seenPaths = new Set();

        let totalSize = 0;

        // Validate all archive entries
        for (const entry of entries) {
            const relativePath = normalizeEntryName(
                entry.entryName
            );

            if (entry.isDirectory) {
                continue;
            }

            if (seenPaths.has(relativePath)) {
                throw new Error(
                    "The ZIP contains duplicate file paths."
                );
            }

            seenPaths.add(relativePath);

            totalSize += Number(entry.header.size || 0);

            if (totalSize > 50 * 1024 * 1024) {
                throw new Error(
                    "Extracted project exceeds the 50 MB limit."
                );
            }

            files.push({
                entry,
                relativePath
            });
        }

        // Locate pom.xml
        const pomFiles = files.filter(file =>
            path.posix.basename(file.relativePath) === "pom.xml"
        );

        if (pomFiles.length !== 1) {
            throw new Error(
                "Please upload a single-module Maven project containing exactly one pom.xml."
            );
        }

        // Determine Maven project root
        const projectRoot = path.posix.dirname(
            pomFiles[0].relativePath
        );

        const normalizedRoot =
            projectRoot === "." ? "" : projectRoot;

        // Identify Java source files
        const javaFiles = files.filter(file => {
            const relative = normalizedRoot
                ? file.relativePath.slice(
                    normalizedRoot.length + 1
                )
                : file.relativePath;

            return (
                relative.endsWith(".java") &&
                !relative.startsWith("../")
            );
        });

        if (javaFiles.length === 0) {
            throw new Error(
                "No Java source files were found in the Maven project."
            );
        }

        // Project metadata
        const projectId = new mongoose.Types.ObjectId();

        const defaultName = normalizedRoot
            ? path.posix.basename(normalizedRoot)
            : path.parse(req.file.originalname).name;

        const name =
            typeof req.body.name === "string" &&
                req.body.name.trim()
                ? req.body.name.trim()
                : defaultName;

        const description =
            typeof req.body.description === "string"
                ? req.body.description
                : "Imported Java Maven project.";

        // Create workspace directory
        destination = path.resolve(
            WORKSPACE_DIR,
            projectId.toString()
        );

        await fs.mkdir(destination, {
            recursive: true
        });

        // Extract ZIP files safely
        for (const file of files) {
            const outputPath = getSafeDestination(
                destination,
                file.relativePath
            );

            await fs.mkdir(
                path.dirname(outputPath),
                {
                    recursive: true
                }
            );

            await fs.writeFile(
                outputPath,
                file.entry.getData()
            );
        }

        // Save project in MongoDB
        const project = await Project.create({
            _id: projectId,
            name,
            description,
            language: "Java",
            projectType: "Maven",
            status: "active",
            sourceType: "uploaded",
            originalFilename: req.file.originalname,
            workspacePath: projectId.toString(),
            projectRoot: normalizedRoot || ".",
            sourceFileCount: javaFiles.length
        });

        res.status(201).json({
            success: true,
            message: "Java Maven project imported successfully!",
            project,
            sourceFileCount: javaFiles.length
        });

    } catch (error) {
        // Remove extracted files if the import fails
        if (destination) {
            await fs.rm(destination, {
                recursive: true,
                force: true
            }).catch(() => { });
        }

        console.error(
            "Project import error:",
            error.message
        );

        res.status(400).json({
            success: false,
            message: error.message
        });
    }
});


// ==========================================
// 6. GET ALL PROJECTS
// ==========================================

router.get("/", async (req, res) => {
    try {
        const projects = await Project.find()
            .sort({ createdAt: -1 });

        res.json({
            success: true,
            count: projects.length,
            projects
        });

    } catch (error) {
        console.error("Get projects error:", error.message);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});


// ==========================================
// 7. GET JAVA SOURCE FILES
// ==========================================

router.get("/:id/files", async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        const project = await Project.findById(
            req.params.id
        );

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        const projectRoot = resolveImportedProject(project);

        // Locate main Java source files
        const mainFiles = await collectJavaFiles(
            path.join(
                projectRoot,
                "src",
                "main",
                "java"
            ),
            projectRoot
        );

        // Locate Java test source files
        const testFiles = await collectJavaFiles(
            path.join(
                projectRoot,
                "src",
                "test",
                "java"
            ),
            projectRoot
        );

        // Check Maven configuration
        const pomPath = path.join(
            projectRoot,
            "pom.xml"
        );

        const pomInfo = await fs.stat(pomPath)
            .catch(() => null);

        const pomExists = pomInfo?.isFile() || false;

        const files = [];

        if (pomExists) {
            files.push({
                name: "pom.xml",
                path: "pom.xml",
                type: "config"
            });
        }

        files.push(
            ...mainFiles.map(file => ({
                ...file,
                sourceSet: "main"
            })),
            ...testFiles.map(file => ({
                ...file,
                sourceSet: "test"
            }))
        );

        res.json({
            success: true,
            project: project.name,
            count: files.length,
            files
        });

    } catch (error) {
        console.error(
            "File listing error:",
            error.message
        );

        res.status(400).json({
            success: false,
            message: error.message
        });
    }
});


// ==========================================
// 8. READ JAVA SOURCE CODE
// ==========================================

router.get("/:id/files/content", async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        const project = await Project.findById(
            req.params.id
        );

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        if (typeof req.query.path !== "string") {
            return res.status(400).json({
                success: false,
                message: "File path is required."
            });
        }

        const relativePath = normalizeEntryName(
            req.query.path
        );

        const isPom = relativePath === "pom.xml";

        const isJavaFile =
            /^(src\/main\/java|src\/test\/java)\/.+\.java$/.test(
                relativePath
            );

        if (!isPom && !isJavaFile) {
            return res.status(403).json({
                success: false,
                message: "This file type or location is not permitted."
            });
        }

        const projectRoot = resolveImportedProject(project);

        const filePath = getSafeDestination(
            projectRoot,
            relativePath
        );

        const fileInfo = await fs.lstat(filePath);

        if (
            !fileInfo.isFile() ||
            fileInfo.isSymbolicLink() ||
            fileInfo.size > 200 * 1024
        ) {
            return res.status(400).json({
                success: false,
                message: "File is invalid or exceeds the 200 KB limit."
            });
        }

        const content = await fs.readFile(
            filePath,
            "utf8"
        );

        res.json({
            success: true,
            file: {
                name: path.basename(relativePath),
                path: relativePath,
                content
            }
        });

    } catch (error) {
        console.error(
            "File reading error:",
            error.message
        );

        res.status(400).json({
            success: false,
            message: error.message
        });
    }
});



// ==========================================
// 9. GENERATE JUNIT TESTS USING OLLAMA
// ==========================================

router.post("/:id/generate-tests", async (req, res) => {
    try {
        const { filePath } = req.body;

        // Validate project ID
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        // Validate requested file path
        if (typeof filePath !== "string") {
            return res.status(400).json({
                success: false,
                message: "Java file path is required."
            });
        }

        const relativePath = normalizeEntryName(filePath);

        // Only allow main Java source files
        if (
            !/^src\/main\/java\/.+\.java$/.test(relativePath)
        ) {
            return res.status(403).json({
                success: false,
                message: "Please select a Java source file from src/main/java."
            });
        }

        // Find project
        const project = await Project.findById(req.params.id);

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        // Resolve project directory safely
        const projectRoot = resolveImportedProject(project);

        const sourcePath = getSafeDestination(
            projectRoot,
            relativePath
        );

        // Validate source file
        const fileInfo = await fs.lstat(sourcePath);

        if (
            !fileInfo.isFile() ||
            fileInfo.isSymbolicLink() ||
            fileInfo.size > 200 * 1024
        ) {
            return res.status(400).json({
                success: false,
                message: "Java source file is invalid or too large."
            });
        }

        const sourceCode = await fs.readFile(
            sourcePath,
            "utf8"
        );

        const className = path.basename(
            relativePath,
            ".java"
        );




        const packageMatch = sourceCode.match(
            /^\s*package\s+([\w.]+)\s*;/m
        );

        const expectedPackage = packageMatch
            ? packageMatch[1]
            : null;


        const prompt = [
            "You are an expert Java JUnit 5 unit testing engineer.",
            "Generate one small, complete, compilable JUnit 5 test class.",
            "",
            "STRICT RULES:",
            "1. The test class must be named " + className + "Test.",
            "2. Preserve the source package declaration exactly.",
            "3. Include the explicit import org.junit.jupiter.api.Test; whenever using @Test.",
            "4. Use JUnit Jupiter 5 annotations and imports only.",
            "5. Test only methods and constructors that actually exist in the source code.",
            "6. Always call static methods using their declaring class name. Example: ClassName.method().",
            "6a. Inspect every method declaration before generating a method call.",
            "6b. Call static methods using their declaring class name.",
            "6c. Call non-static methods using an instance of the declaring class.",
            "6d. NEVER call a non-static method using the class name.",
            "6e. Inspect the constructor before creating an object.",
            "6f. If the class has an accessible no-argument constructor, you may instantiate it using new ClassName().",
            "6g. If the constructor requires parameters, use an actually declared accessible constructor and its real parameters.",
            "6h. NEVER invent a constructor or assume a no-argument constructor exists.",
            "6i. Never call an instance method without an object reference.",
            "6j. Before returning the test class, verify that every instance method call uses a valid object instance.",
            "7. Read and trace the actual source implementation before deciding expected results.",
            "8. Calculate every expected result by following the source code step by step.",
            "9. Never guess, assume, or invent expected values.",
            "10. For loops, calculate the exact iterations and relevant variable changes for every test input.",
            "11. For conditional statements, test important branches and boundary conditions.",
            "12. Verify every assertion against the actual source implementation before returning the test class.",
            "13. Use JUnit 5 assertion methods such as assertEquals, assertTrue, assertFalse, assertNull, assertNotNull, and assertThrows when appropriate.",
            "14. Always include the required static imports for every JUnit assertion method used.",

            "14a. For every test method with an assertEquals assertion, declare the expected result in a correctly typed local variable named expected.",
            "14b. Use the form assertEquals(expected, actual, delta) for floating-point comparisons, or assertEquals(expected, actual) for other types.",
            "14c. Do not put a hardcoded expected literal directly into assertEquals.",
            "14d. Each test method must contain exactly one expected variable and one assertEquals assertion when using assertEquals.",

            "15. NEVER use Java's built-in assert keyword.",
            "16. NEVER use System.out.println or manual result comparisons instead of JUnit assertions.",
            "17. Never assume that a number is prime or non-prime without checking the implementation.",
            "18. Never invent exceptions, methods, fields, parameters, or validation rules.",
            "19. Include normal cases and important boundary cases.",
            "",
            "20. MANDATORY TEST COVERAGE REQUIREMENTS:",
            "20a. Before generating tests, inspect every return statement in the source method.",
            "20b. Include at least one test case that reaches every distinct return statement.",
            "20c. Test both true and false outcomes of conditional branches whenever they lead to different execution paths.",
            "21a. For numeric conditions, test boundary values, including the exact threshold and values immediately below or above it.",
            "21b. Never omit a final fallback return statement.",
            "21c. Do not consider test generation complete if any reachable return value has not been tested.",
            "21d. Generate between 5 and 8 meaningful test methods.",
            "21e. Do not generate duplicate or equivalent test cases.",
            "21f. Each test method must test a distinct scenario.",
            "21g. Prioritize branch coverage and boundary conditions.",
            "21h. Return the complete test class within the output limit.",
            "22. Include enough test inputs to exercise every reachable conditional branch and return path.",
            "23. Do not add redundant test cases while required branches or return paths remain untested.",
            "24. Do not generate a main method.",
            "25. Do not use methods or variables that are not present or accessible.",
            "26. Ensure all method calls, class names, imports, and assertions are syntactically valid.",
            "27. Ensure the test class can compile with JUnit Jupiter 5.",
            "28. Do not include unused imports.",
            "29. Do not return partial code.",
            "30. Return the complete Java source code only.",
            "31. Do not use Markdown code fences.",
            "32. Do not include explanations before or after the Java source code.",
            "33. Do not stop before the final closing brace.",
            "",
            "EXPECTED PACKAGE:",
            expectedPackage || "default package",
            "",
            "SOURCE CLASS NAME:",
            className,
            "",
            "SOURCE CODE:",
            sourceCode
        ].join("\n");





        // Connect to local Ollama
        const ollamaUrl =
            process.env.OLLAMA_BASE_URL ||
            "http://127.0.0.1:11434";

        const model =
            process.env.OLLAMA_MODEL ||
            "qwen2.5-coder:1.5b";

        const aiResponse = await axios.post(
            `${ollamaUrl}/api/generate`,
            {
                model,
                prompt,
                stream: false,
                options: {
                    temperature: 0.1,
                    num_predict: 2000,
                    repeat_penalty: 1.15,
                    top_k: 30,
                    top_p: 0.8
                }
            },
            {
                timeout: 180000
            }
        );

        let generatedTestCode =
            aiResponse.data.response?.trim() || "";

        // Remove accidental Markdown code fences
        generatedTestCode = generatedTestCode
            .replace(/^```(?:java)?\s*/i, "")
            .replace(/\s*```$/, "")
            .trim();



        // Ensure the explicit JUnit 5 @Test import exists.
        const usesShortTestAnnotation =
            /(^|\n)\s*@Test\b/m.test(generatedTestCode);

        const hasExplicitTestImport =
            /^\s*import\s+org\.junit\.jupiter\.api\.Test\s*;/m.test(
                generatedTestCode
            );

        if (usesShortTestAnnotation && !hasExplicitTestImport) {
            const packageDeclarationPattern =
                /^(\s*package\s+[\w.]+\s*;)/m;

            if (packageDeclarationPattern.test(generatedTestCode)) {
                generatedTestCode = generatedTestCode.replace(
                    packageDeclarationPattern,
                    "$1\n\nimport org.junit.jupiter.api.Test;"
                );
            } else {
                generatedTestCode =
                    "import org.junit.jupiter.api.Test;\n\n" +
                    generatedTestCode;
            }

            console.log(
                "[JavTes] Automatically added missing JUnit @Test import."
            );
        }




        // Automatically qualify unqualified calls to static methods
        // declared in the selected source class.
        function qualifyUnqualifiedStaticCalls(
            testCode,
            sourceCode,
            sourceClassName
        ) {
            const staticMethodPattern =
                /\bstatic\s+(?:(?:public|protected|private|final|synchronized|native|strictfp)\s+)*[\w$<>\[\].?]+\s+([A-Za-z_$][\w$]*)\s*\(/g;

            const staticMethodNames = [
                ...new Set(
                    [...sourceCode.matchAll(staticMethodPattern)]
                        .map(match => match[1])
                )
            ];

            let correctedCode = testCode;

            for (const methodName of staticMethodNames) {
                const escapedName = methodName.replace(
                    /[.*+?^${}()|[\]\\]/g,
                    "\\$&"
                );

                // Do not modify calls that are already class-qualified
                // or object-qualified.
                const callPattern = new RegExp(
                    `(?<![\\w$.])${escapedName}\\s*\\(`,
                    "g"
                );

                correctedCode = correctedCode.replace(
                    callPattern,
                    `${sourceClassName}.${methodName}(`
                );
            }

            return correctedCode;
        }




        // Correct class-qualified calls to non-static methods.
        // Only use automatic object creation when an accessible
        // no-argument constructor is confirmed.
        function correctClassQualifiedInstanceCalls(
            testCode,
            sourceCode,
            sourceClassName
        ) {
            const escapedClassName = sourceClassName.replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&"
            );

            const classDeclarationPattern = new RegExp(
                "\\bclass\\s+" + escapedClassName + "\\b"
            );

            if (!classDeclarationPattern.test(sourceCode)) {
                return testCode;
            }

            // Find explicitly declared constructors.
            const constructorPattern = new RegExp(
                "^\\s*(public|protected|private)?\\s*" +
                escapedClassName +
                "\\s*\\(([^)]*)\\)\\s*\\{",
                "gm"
            );

            const constructors = [
                ...sourceCode.matchAll(constructorPattern)
            ];

            const hasAccessibleNoArgConstructor =
                constructors.length === 0 ||
                constructors.some(match =>
                    match[2].trim() === "" &&
                    match[1] !== "private"
                );

            if (!hasAccessibleNoArgConstructor) {
                return testCode;
            }

            // Find method declarations.
            const methodDeclarationPattern =
                /^\s*(?:(?:public|protected|private|abstract|final|synchronized|native|strictfp)\s+)*(?:<[^>\n]+>\s*)?[\w$.[\]<>?,]+\s+([A-Za-z_$][\w$]*)\s*\([^;{}]*\)\s*(?:throws\s+[\w$.,\s]+)?\{/gm;

            const declaredMethodNames = [
                ...new Set(
                    [...sourceCode.matchAll(methodDeclarationPattern)]
                        .map(match => match[1])
                )
            ];

            // Identify static methods.
            const staticMethodPattern =
                /\bstatic\s+(?:(?:public|protected|private|final|synchronized|native|strictfp)\s+)*[\w$<>\[\].?]+\s+([A-Za-z_$][\w$]*)\s*\(/g;

            const staticMethodNames = new Set(
                [...sourceCode.matchAll(staticMethodPattern)]
                    .map(match => match[1])
            );

            const instanceMethodNames = declaredMethodNames.filter(
                methodName => !staticMethodNames.has(methodName)
            );

            let correctedCode = testCode;

            for (const methodName of instanceMethodNames) {
                const escapedMethodName = methodName.replace(
                    /[.*+?^${}()|[\]\\]/g,
                    "\\$&"
                );

                const callPattern = new RegExp(
                    `(?<![\\w$.])${escapedClassName}\\s*\\.\\s*${escapedMethodName}\\s*\\(`,
                    "g"
                );

                correctedCode = correctedCode.replace(
                    callPattern,
                    `new ${sourceClassName}().${methodName}(`
                );
            }

            return correctedCode;
        }




        // Correct unqualified calls to non-static methods.
        // Only instantiate the source class if an accessible
        // no-argument constructor is confirmed.
        function qualifyUnqualifiedInstanceCalls(
            testCode,
            sourceCode,
            sourceClassName
        ) {
            const escapedClassName = sourceClassName.replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&"
            );

            // Confirm the source class exists.
            const classPattern = new RegExp(
                "\\bclass\\s+" + escapedClassName + "\\b"
            );

            if (!classPattern.test(sourceCode)) {
                return testCode;
            }

            // Do not instantiate abstract classes automatically.
            const abstractClassPattern = new RegExp(
                "\\babstract\\s+class\\s+" + escapedClassName + "\\b"
            );

            if (abstractClassPattern.test(sourceCode)) {
                return testCode;
            }

            // Detect explicitly declared constructors.
            const constructorPattern = new RegExp(
                "^\\s*(public|protected|private)?\\s*" +
                escapedClassName +
                "\\s*\\(([^)]*)\\)\\s*\\{",
                "gm"
            );

            const constructors = [
                ...sourceCode.matchAll(constructorPattern)
            ];

            const hasAccessibleNoArgConstructor =
                constructors.length === 0 ||
                constructors.some(match =>
                    match[2].trim() === "" &&
                    match[1] !== "private"
                );

            if (!hasAccessibleNoArgConstructor) {
                console.log(
                    "[JavTes] Cannot automatically instantiate " +
                    sourceClassName +
                    ": no accessible no-argument constructor."
                );

                return testCode;
            }

            // Find methods declared in the source class.
            const methodDeclarationPattern =
                /^\s*(?:(?:public|protected|private|abstract|final|synchronized|native|strictfp)\s+)*(?:<[^>\n]+>\s*)?[\w$.[\]<>?,]+\s+([A-Za-z_$][\w$]*)\s*\([^;{}]*\)\s*(?:throws\s+[\w$.,\s]+)?\{/gm;

            const declaredMethodNames = [
                ...new Set(
                    [...sourceCode.matchAll(methodDeclarationPattern)]
                        .map(match => match[1])
                )
            ];

            // Identify static methods.
            const staticMethodPattern =
                /\bstatic\s+(?:(?:public|protected|private|final|synchronized|native|strictfp)\s+)*[\w$<>\[\].?]+\s+([A-Za-z_$][\w$]*)\s*\(/g;

            const staticMethodNames = new Set(
                [...sourceCode.matchAll(staticMethodPattern)]
                    .map(match => match[1])
            );

            // Only instance methods should be corrected.
            const instanceMethodNames = declaredMethodNames.filter(
                methodName => !staticMethodNames.has(methodName)
            );

            let correctedCode = testCode;

            for (const methodName of instanceMethodNames) {
                const escapedMethodName = methodName.replace(
                    /[.*+?^${}()|[\]\\]/g,
                    "\\$&"
                );

                // Match unqualified calls only.
                // Ignore calls already preceded by a dot.
                const callPattern = new RegExp(
                    `(?<![\\w$.])${escapedMethodName}\\s*\\(`,
                    "g"
                );

                correctedCode = correctedCode.replace(
                    callPattern,
                    (match, offset, fullText) => {
                        const lineStart =
                            fullText.lastIndexOf("\n", offset - 1) + 1;

                        const linePrefix = fullText.slice(
                            lineStart,
                            offset
                        );

                        // Do not modify method declarations.
                        const isMethodDeclaration =
                            /^(?:(?:public|protected|private|static|final|synchronized|abstract|native|strictfp)\s+)*(?:void|boolean|byte|short|int|long|float|double|char|[\w$.[\]<>?,]+)\s+$/.test(
                                linePrefix.trimStart()
                            );

                        if (isMethodDeclaration) {
                            return match;
                        }

                        return `new ${sourceClassName}().${match}`;
                    }
                );
            }

            return correctedCode;
        }





        const originalGeneratedCode = generatedTestCode;

        // First, correct unqualified calls to static methods.
        generatedTestCode = qualifyUnqualifiedStaticCalls(
            generatedTestCode,
            sourceCode,
            className
        );

        // Then, correct class-qualified calls to instance methods.
        generatedTestCode = correctClassQualifiedInstanceCalls(
            generatedTestCode,
            sourceCode,
            className
        );

        // Finally, correct unqualified calls to instance methods.
        generatedTestCode = qualifyUnqualifiedInstanceCalls(
            generatedTestCode,
            sourceCode,
            className
        );

        if (generatedTestCode !== originalGeneratedCode) {
            console.log(
                "[JavTes] Automatically corrected generated method calls."
            );

            console.log(
                "[JavTes] Corrected generated test code:",
                generatedTestCode
            );
        }


        if (generatedTestCode !== originalGeneratedCode) {
            console.log(
                "[JavTes] Automatically corrected generated method calls."
            );

            console.log(
                "[JavTes] Corrected generated test code:",
                generatedTestCode
            );
        }







        // Reject empty AI responses.
        if (!generatedTestCode) {
            return res.status(502).json({
                success: false,
                message: "The AI model returned empty test code."
            });
        }
        console.log("[JavTes] Ollama done_reason:", aiResponse.data.done_reason);
        console.log("[JavTes] Generated code length:", generatedTestCode.length);
        console.log("[JavTes] Generated code ending:", generatedTestCode.slice(-200));


        // Reject output that was cut off by the generation limit.
        if (
            aiResponse.data.done_reason === "length" ||
            !generatedTestCode.endsWith("}")
        ) {
            return res.status(502).json({
                success: false,
                message: "The AI response appears incomplete. Please generate again."
            });
        }

        // Check that the expected test class exists.
        const expectedTestClass = className + "Test";

        const classDeclaration = new RegExp(
            "\\bclass\\s+" + expectedTestClass + "\\b"
        );

        if (!classDeclaration.test(generatedTestCode)) {
            return res.status(502).json({
                success: false,
                message: "The AI generated an incorrect test class name."
            });
        }

        // Check that JUnit 5 tests are present.

        // Check that JUnit 5 test annotations are present.

        const hasJUnit5Annotation =
            /@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(generatedTestCode);

        const hasTestClass =
            /\bclass\s+\w+/.test(generatedTestCode);

        if (!hasJUnit5Annotation || !hasTestClass) {
            return res.status(502).json({
                success: false,
                message: "The AI generated an invalid JUnit 5 test class."
            });
        }


        // Reject Java built-in assert statements.
        if (/\bassert\s+(?!Equals\b|True\b|False\b|Null\b|Throws\b)/.test(generatedTestCode)) {
            return res.status(502).json({
                success: false,
                message: "Generated tests contain Java's built-in assert keyword. Please generate again."
            });
        }

        // Require at least one JUnit assertion method.
        const junitAssertionPattern =
            /\bassert(?:Equals|NotEquals|True|False|Null|NotNull|Throws|DoesNotThrow|Same|NotSame|ArrayEquals|IterableEquals)\s*\(/;



        function findDuplicateTestMethods(testCode) {
            const methodPattern =
                /@Test\s+(?:public\s+)?(?:void|[\w<>[\]]+)\s+(\w+)\s*\(/g;

            const methodNames = [];
            const duplicates = [];
            let match;

            while ((match = methodPattern.exec(testCode)) !== null) {
                const methodName = match[1];

                if (methodNames.includes(methodName)) {
                    duplicates.push(methodName);
                } else {
                    methodNames.push(methodName);
                }
            }

            return {
                valid: duplicates.length === 0,
                duplicates
            };
        }





        function validateJUnitImports(testCode) {
            // Check whether @Test is used.
            const usesTestAnnotation =
                /@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(testCode);

            // Check explicit or wildcard JUnit imports.
            const hasTestImport =
                /import\s+org\.junit\.jupiter\.api\.Test\s*;/.test(testCode);

            const hasJUnitWildcardImport =
                /import\s+org\.junit\.jupiter\.api\.\*\s*;/.test(testCode);

            // Fully qualified annotation does not require an import.
            const usesFullyQualifiedTest =
                /@org\.junit\.jupiter\.api\.Test\b/.test(testCode);

            // Assertions supported by this validator.
            const assertionMethods = [
                "assertEquals",
                "assertNotEquals",
                "assertTrue",
                "assertFalse",
                "assertNull",
                "assertNotNull",
                "assertThrows",
                "assertDoesNotThrow",
                "assertSame",
                "assertNotSame",
                "assertArrayEquals",
                "assertIterableEquals"
            ];

            // Detect unqualified assertion calls only.
            const usedAssertions = assertionMethods.filter(method =>
                new RegExp(`(?<![.\\w])${method}\\s*\\(`).test(testCode)
            );

            // Check static wildcard import.
            const hasWildcardAssertionImport =
                /import\s+static\s+org\.junit\.jupiter\.api\.Assertions\.\*\s*;/.test(testCode);

            // Check individual static imports.
            const missingAssertionImports = usedAssertions.filter(method =>
                !hasWildcardAssertionImport &&
                !new RegExp(
                    `import\\s+static\\s+org\\.junit\\.jupiter\\.api\\.Assertions\\.${method}\\s*;`
                ).test(testCode)
            );

            // Fully qualified assertion calls do not need static imports.
            const validTestImport =
                !usesTestAnnotation ||
                usesFullyQualifiedTest ||
                hasTestImport ||
                hasJUnitWildcardImport;

            return {
                valid:
                    validTestImport &&
                    missingAssertionImports.length === 0,

                hasTestImport:
                    hasTestImport || hasJUnitWildcardImport || usesFullyQualifiedTest,

                missingAssertionImports
            };
        }




        if (!junitAssertionPattern.test(generatedTestCode)) {
            return res.status(502).json({
                success: false,
                message: "Generated tests do not contain valid JUnit assertion methods. Please generate again."
            });
        }




        console.log(
            "[JavTes] Initial generated test code:",
            generatedTestCode
        );

        // Check JUnit imports.
        let importValidation = validateJUnitImports(generatedTestCode);

        // Automatically repair missing assertion imports.
        if (
            !importValidation.valid &&
            importValidation.missingAssertionImports?.length > 0
        ) {
            const missingImports = importValidation.missingAssertionImports
                .map(method =>
                    `import static org.junit.jupiter.api.Assertions.${method};`
                )
                .join("\n");

            const packageMatch = generatedTestCode.match(
                /^\s*package\s+[\w.]+\s*;\s*/m
            );

            if (packageMatch) {
                generatedTestCode = generatedTestCode.replace(
                    packageMatch[0],
                    `${packageMatch[0]}\n${missingImports}\n`
                );
            } else {
                generatedTestCode = `${missingImports}\n\n${generatedTestCode}`;
            }

            console.log(
                "[JavTes] Automatically added missing assertion imports:",
                importValidation.missingAssertionImports
            );

            // Validate again after repair.
            importValidation = validateJUnitImports(generatedTestCode);
        }

        console.log(
            "[JavTes] Final import validation:",
            importValidation
        );

        // Reject the generated test if imports are still invalid.
        if (!importValidation.valid) {
            return res.status(502).json({
                success: false,
                message: "Generated tests contain missing JUnit imports.",
                importValidation
            });
        }



        // Check package consistency.
        const generatedPackageMatch = generatedTestCode.match(
            /^\s*package\s+([\w.]+)\s*;/m
        );

        const generatedPackage = generatedPackageMatch
            ? generatedPackageMatch[1]
            : null;

        if (generatedPackage !== expectedPackage) {
            return res.status(502).json({
                success: false,
                message: "The generated test package does not match the source package."
            });
        }


        // Build the expected test file path.
        const testPackagePath = expectedPackage
            ? expectedPackage.replace(/\./g, "/") + "/"
            : "";

        const testRelativePath =
            "src/test/java/" +
            testPackagePath +
            expectedTestClass +
            ".java";

        // Compile and execute generated tests in a temporary project copy.
        const validation = await validateGeneratedTests(
            projectRoot,
            testRelativePath,
            generatedTestCode
        );


        function extractMavenFailureSummary(output = "", errorOutput = "", testCode = "") {
            const combinedOutput = `${output}\n${errorOutput}`;
            const lines = combinedOutput.split(/\r?\n/);

            // Extract assertion failures.
            const assertionFailures = [];

            for (let i = 0; i < lines.length; i++) {
                const match = lines[i].match(
                    /expected:\s*<([^>]*)>\s*but was:\s*<([^>]*)>/i
                );

                if (match) {
                    assertionFailures.push({
                        expected: match[1],
                        actual: match[2]
                    });
                }
            }

            // Extract stack-trace locations belonging to JUnit test methods.
            const testLocations = [];
            const locationPattern =
                /^\s*at\s+([\w.$]+Test)\.(\w+)\(([^():]+\.java):(\d+)\)/gm;

            let locationMatch;

            while ((locationMatch = locationPattern.exec(combinedOutput)) !== null) {
                testLocations.push({
                    testClass: locationMatch[1],
                    testMethod: locationMatch[2],
                    file: locationMatch[3],
                    line: Number(locationMatch[4])
                });
            }

            // Extract nearby source code for each failing test.
            const testLines = testCode.split(/\r?\n/);
            const failingTests = [];
            const seenLocations = new Set();

            for (let i = 0; i < testLocations.length; i++) {
                const location = testLocations[i];

                const key = `${location.testClass}:${location.testMethod}:${location.line}`;

                if (seenLocations.has(key)) {
                    continue;
                }

                seenLocations.add(key);

                const start = Math.max(0, location.line - 4);
                const end = Math.min(testLines.length, location.line + 3);

                const sourceContext = testLines
                    .slice(start, end)
                    .map((line, index) => `${start + index + 1}: ${line}`)
                    .join("\n");

                failingTests.push({
                    testClass: location.testClass,
                    testMethod: location.testMethod,
                    file: location.file,
                    line: location.line,
                    assertion: assertionFailures[i] || null,
                    sourceContext
                });
            }

            // Extract concise Maven test-result lines.
            const testResultLines = lines.filter(line =>
                /\[ERROR\].*(Tests run:|Failures:|Errors:)|\[INFO\].*Tests run:/i.test(line)
            );

            return [
                "STRUCTURED MAVEN FAILURE REPORT:",
                "",
                "TEST RESULTS:",
                testResultLines.join("\n") || "No test-result summary found.",
                "",
                "FAILING TESTS:",
                failingTests.length
                    ? JSON.stringify(failingTests, null, 2)
                    : "No JUnit test failure locations could be extracted.",
                "",
                "ASSERTION FAILURES:",
                assertionFailures.length
                    ? JSON.stringify(assertionFailures, null, 2)
                    : "No expected/actual assertion values found.",
                "",
                "REPAIR INSTRUCTIONS:",
                "1. Identify the exact failing test and its input values.",
                "2. Trace those inputs through the original production source.",
                "3. Evaluate conditional branches in their original execution order.",
                "4. Correct the expected values without changing production code.",
                "5. Preserve test inputs and passing tests."
            ].join("\n");
        }

        // Validate generated tests and allow one AI-assisted repair.
        // Never copy Maven's actual runtime output into expected values.
        let finalValidation = validation;
        let repairAttempted = false;

        if (!validation.passed) {
            repairAttempted = true;

            try {
                console.log(
                    "[JavTes] Initial Maven validation failed. Starting AI repair."
                );

                const rawMavenDiagnostics = (
                    (validation.output || "") +
                    "\n" +
                    (validation.errorOutput || "")
                ).slice(-8000);

                const structuredMavenDiagnostics =
                    extractMavenFailureSummary(
                        validation.output || "",
                        validation.errorOutput || "",
                        generatedTestCode
                    );

                const mavenDiagnostics = [
                    "RAW MAVEN OUTPUT:",
                    rawMavenDiagnostics,
                    "",
                    structuredMavenDiagnostics
                ].join("\n").slice(-12000);

                console.log(
                    "[JavTes] Structured Maven diagnostics:",
                    structuredMavenDiagnostics
                );

               
const repairPrompt = [
    "You are a Java JUnit 5 test repair engine.",
    "",
    "Your task is to correct failing test assertions using the original production source code.",
    "",
    "STRICT RULES:",
    "1. The original production source code is the only source of truth.",
    "2. Never use Maven's actual output as an expected value.",
    "3. Never modify production source code.",
    "4. Preserve all existing test inputs.",
    "5. Preserve meaningful test cases.",
    "6. Do not create duplicate test methods.",
    "7. Use JUnit Jupiter 5.",
    "8. Use assertThrows for expected exceptions.",
    "9. Return the complete corrected test class.",
    "10. Return Java source code only. No Markdown fences or explanations.",
    "",
    "CALCULATION PROCEDURE:",
    "11. Inspect every assertion in the current generated test class.",
    "12. Extract the exact arguments passed to each production method.",
    "13. Match those arguments to the production method parameters.",
    "14. Evaluate the original if/else conditions in their exact execution order.",
    "15. Calculate the result using the exact selected branch.",
    "16. Recalculate every assertion, including assertions in methods that currently pass.",
    "17. Correct every incorrect expected value.",
    "18. Do not assume that similar test names have similar expected values.",
    "19. Do not infer input values from comments. Read the actual method call.",
    "20. Check every expected value against its actual method arguments before returning.",
    "",
    "IMPORTANT:",
    "A test method name does not determine its expected value.",
    "The actual arguments passed to the production method determine the result.",
    "Do not reuse an expected value from another test.",
    "",
    "ORIGINAL PRODUCTION SOURCE:",
    sourceCode,
    "",
    "CURRENT GENERATED TEST CLASS:",
    generatedTestCode,
    "",
    "MAVEN VALIDATION DIAGNOSTICS:",
    mavenDiagnostics,
    "",
    "Return the complete corrected Java test class now."
].join("\n");


                const repairResponse = await axios.post(
                    `${ollamaUrl}/api/generate`,
                    {
                        model,
                        prompt: repairPrompt,
                        stream: false,
                        options: {
                            temperature: 0.1,
                            num_predict: 3000,
                            repeat_penalty: 1.15,
                            top_k: 30,
                            top_p: 0.8
                        }
                    },
                    {
                        timeout: 180000
                    }
                );

                let repairedTestCode =
                    repairResponse.data.response?.trim() || "";

                repairedTestCode = repairedTestCode
                    .replace(/^```(?:java)?\s*/i, "")
                    .replace(/\s*```$/, "")
                    .trim();

                if (
                    !repairedTestCode ||
                    repairResponse.data.done_reason === "length" ||
                    !repairedTestCode.endsWith("}")
                ) {
                    throw new Error(
                        "AI repair returned empty or incomplete Java code."
                    );
                }

                // Validate the expected test class.
                const repairedClassPattern = new RegExp(
                    "\\bclass\\s+" + expectedTestClass + "\\b"
                );

                if (!repairedClassPattern.test(repairedTestCode)) {
                    throw new Error(
                        "AI repair returned an incorrect test class name."
                    );
                }

                // Validate JUnit annotations and assertions.
                if (
                    !/@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(
                        repairedTestCode
                    ) ||
                    !junitAssertionPattern.test(repairedTestCode)
                ) {
                    throw new Error(
                        "AI repair returned an invalid JUnit test class."
                    );
                }

                // Validate imports.
                const repairedImportValidation =
                    validateJUnitImports(repairedTestCode);

                if (!repairedImportValidation.valid) {
                    throw new Error(
                        "AI repair returned missing JUnit imports."
                    );
                }

                // Reject duplicate test methods.
                const repairedDuplicateValidation =
                    findDuplicateTestMethods(repairedTestCode);

                if (!repairedDuplicateValidation.valid) {
                    throw new Error(
                        "AI repair returned duplicate test methods: " +
                        repairedDuplicateValidation.duplicates.join(", ")
                    );
                }





// Ensure AI repair does not silently delete existing tests.
const originalTestMethods =
    extractTestMethodNames(generatedTestCode);

const repairedTestMethods =
    extractTestMethodNames(repairedTestCode);

const removedTestMethods = originalTestMethods.filter(
    methodName => !repairedTestMethods.includes(methodName)
);

if (removedTestMethods.length > 0) {
    throw new Error(
        "AI repair removed existing test methods: " +
        removedTestMethods.join(", ")
    );
}






function extractTestMethodNames(testCode) {
    const methodPattern =
        /@(?:org\.junit\.jupiter\.api\.)?Test\s+(?:(?:public|protected|private)\s+)?(?:void|[\w<>[\]]+)\s+(\w+)\s*\(/g;

    return [
        ...new Set(
            [...testCode.matchAll(methodPattern)]
                .map(match => match[1])
        )
    ];
}







                // Validate package consistency.
                const repairedPackageMatch = repairedTestCode.match(
                    /^\s*package\s+([\w.]+)\s*;/m
                );

                const repairedPackage = repairedPackageMatch
                    ? repairedPackageMatch[1]
                    : null;

                if (repairedPackage !== expectedPackage) {
                    throw new Error(
                        "AI repair returned an incorrect package declaration."
                    );
                }

                console.log(
                    "[JavTes] AI repaired test code:",
                    repairedTestCode
                );

                // Run Maven again using the repaired test class.
                const repairedValidation =
                    await validateGeneratedTests(
                        projectRoot,
                        testRelativePath,
                        repairedTestCode
                    );

                if (!repairedValidation.passed) {
                    throw new Error(
                        "AI-repaired tests still failed Maven validation."
                    );
                }

                generatedTestCode = repairedTestCode;
                finalValidation = repairedValidation;

                console.log(
                    "[JavTes] AI repair Maven validation:",
                    finalValidation.passed,
                    finalValidation.exitCode
                );

            } catch (repairError) {
                console.error(
                    "[JavTes] AI repair failed:",
                    repairError.message
                );

                finalValidation = {
                    ...validation,
                    passed: false,
                    repairError: repairError.message
                };
            }
        }



        // Reject the result if both initial generation and repair fail.
        if (!finalValidation.passed) {
            return res.status(422).json({
                success: false,
                message: repairAttempted
                    ? "Generated tests failed validation after one repair attempt."
                    : "Generated tests failed Maven validation.",
                repairAttempted,
                validation: {
                    passed: false,
                    exitCode: finalValidation.exitCode,
                    output: finalValidation.output,
                    errorOutput: finalValidation.errorOutput,
                    repairError: finalValidation.repairError || null,
                },
                generatedTestCode,
                model
            });
        }




        res.json({
            success: true,
            message: "JUnit test code generated and passed Maven validation!",
            sourceFile: relativePath,
            testFileName: className + "Test.java",
            generatedTestCode,
            model,
            repairAttempted,
            validation: {
                passed: true,
                exitCode: finalValidation.exitCode
            }
        });




    } catch (error) {
        console.error(
            "AI test generation error:",
            error.response?.data || error.message
        );

        res.status(
            error.code === "ECONNABORTED" ? 504 : 500
        ).json({
            success: false,
            message:
                error.code === "ECONNABORTED"
                    ? "AI generation timed out. Please try again."
                    : error.response?.data?.error ||
                    error.message ||
                    "Unable to generate JUnit tests."
        });
    }
});


// ==========================================
// 10. SAVE GENERATED JUNIT TESTS
// ==========================================

router.post("/:id/save-tests", async (req, res) => {
    try {
        const {
            filePath,
            generatedTestCode,
            overwrite = false
        } = req.body;

        // Validate project ID
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        // Validate source file path
        if (typeof filePath !== "string") {
            return res.status(400).json({
                success: false,
                message: "Source Java file path is required."
            });
        }

        const relativeSourcePath = normalizeEntryName(filePath);

        if (!/^src\/main\/java\/.+\.java$/.test(relativeSourcePath)) {
            return res.status(403).json({
                success: false,
                message: "Only Java source files from src/main/java are allowed."
            });
        }

        // Validate generated code
        if (
            typeof generatedTestCode !== "string" ||
            !generatedTestCode.trim() ||
            Buffer.byteLength(generatedTestCode, "utf8") > 200 * 1024
        ) {
            return res.status(400).json({
                success: false,
                message: "Generated test code is empty or exceeds the 200 KB limit."
            });
        }

        if (typeof overwrite !== "boolean") {
            return res.status(400).json({
                success: false,
                message: "Invalid overwrite option."
            });
        }

        // Find project
        const project = await Project.findById(req.params.id);

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        // Resolve project directory
        const projectRoot = resolveImportedProject(project);

        // Verify the original source file
        const sourcePath = getSafeDestination(
            projectRoot,
            relativeSourcePath
        );

        const sourceInfo = await fs.lstat(sourcePath);

        if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) {
            return res.status(400).json({
                success: false,
                message: "The selected source file is invalid."
            });
        }

        const sourceCode = await fs.readFile(sourcePath, "utf8");

        // Determine the expected test class name
        const className = path.posix.basename(
            relativeSourcePath,
            ".java"
        );

        if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(className)) {
            return res.status(400).json({
                success: false,
                message: "Invalid Java class filename."
            });
        }

        const expectedTestClass = className + "Test";

        // Verify the generated test class declaration
        const escapedClassName = expectedTestClass.replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
        );

        const classDeclaration = new RegExp(
            "\\bclass\\s+" + escapedClassName + "\\b"
        );

        if (!classDeclaration.test(generatedTestCode)) {
            return res.status(400).json({
                success: false,
                message: "Generated test class name does not match the expected filename."
            });
        }

        // Verify JUnit 5 declarations

        // Verify JUnit 5 test annotations.

        const hasJUnit5Annotation =
            /@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(generatedTestCode);

        const hasTestClass =
            /\bclass\s+\w+/.test(generatedTestCode);

        if (!hasJUnit5Annotation || !hasTestClass) {
            return res.status(400).json({
                success: false,
                message: "Generated code does not contain a valid JUnit 5 test class."
            });
        }


        // Verify package consistency
        const sourcePackageMatch = sourceCode.match(
            /^\s*package\s+([\w.]+)\s*;/m
        );

        const expectedPackage = sourcePackageMatch
            ? sourcePackageMatch[1]
            : null;

        const generatedPackageMatch = generatedTestCode.match(
            /^\s*package\s+([\w.]+)\s*;/m
        );

        const generatedPackage = generatedPackageMatch
            ? generatedPackageMatch[1]
            : null;

        if (generatedPackage !== expectedPackage) {
            return res.status(400).json({
                success: false,
                message: "Generated test package does not match the source package."
            });
        }

        // Convert main source path into the corresponding test path
        const sourceRelativeToMain = path.posix.relative(
            "src/main/java",
            relativeSourcePath
        );

        const packageDirectory = path.posix.dirname(
            sourceRelativeToMain
        );

        const testRelativePath = path.posix.join(
            "src/test/java",
            packageDirectory,
            expectedTestClass + ".java"
        );

        const testPath = getSafeDestination(
            projectRoot,
            testRelativePath
        );

        // Create test package directories
        await fs.mkdir(path.dirname(testPath), {
            recursive: true
        });

        // Check whether a test file already exists
        let existingFile = false;

        try {
            const existingInfo = await fs.lstat(testPath);

            if (
                !existingInfo.isFile() ||
                existingInfo.isSymbolicLink()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "The destination is not a valid test file."
                });
            }

            existingFile = true;

        } catch (error) {
            if (error.code !== "ENOENT") {
                throw error;
            }
        }

        // Protect existing tests from accidental replacement
        if (existingFile && !overwrite) {
            return res.status(409).json({
                success: false,
                message: "A test file already exists. Enable overwrite to replace it.",
                testFilePath: testRelativePath
            });
        }

        // Save generated test code
        await fs.writeFile(
            testPath,
            generatedTestCode,
            {
                encoding: "utf8",
                flag: overwrite ? "w" : "wx"
            }
        );

        res.status(existingFile ? 200 : 201).json({
            success: true,
            message: existingFile
                ? "Generated JUnit test replaced successfully."
                : "Generated JUnit test saved successfully!",
            sourceFile: relativeSourcePath,
            testFilePath: testRelativePath,
            overwritten: existingFile
        });

    } catch (error) {
        console.error(
            "Save generated tests error:",
            error.message
        );

        res.status(500).json({
            success: false,
            message: error.message ||
                "Unable to save generated JUnit tests."
        });
    }
});

// ==========================================
// 9. GET ONE PROJECT
// ==========================================


// ==========================================
// 11. EXECUTE MAVEN TESTS
// ==========================================

router.post("/:id/run-tests", async (req, res) => {
    try {
        const requestedFilePath = req.body?.filePath;

        let normalizedSourcePath = null;

        if (typeof requestedFilePath !== "undefined") {
            if (typeof requestedFilePath !== "string") {
                return res.status(400).json({
                    success: false,
                    message: "Invalid Java source file path."
                });
            }

            normalizedSourcePath = normalizeEntryName(
                requestedFilePath
            );

            if (
                !/^src\/main\/java\/.+\.java$/.test(normalizedSourcePath)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Only Java source files from src/main/java are supported."
                });
            }
        }
        // Validate project ID
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        // Find project
        const project = await Project.findById(req.params.id);

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        // Only execute imported projects
        if (project.sourceType !== "uploaded") {
            return res.status(400).json({
                success: false,
                message: "Only imported Maven projects can be executed."
            });
        }

        const projectRoot = resolveImportedProject(project);

        if (normalizedSourcePath) {
            const selectedSourcePath = getSafeDestination(
                projectRoot,
                normalizedSourcePath
            );

            const sourceInfo = await fs.lstat(selectedSourcePath);

            if (
                !sourceInfo.isFile() ||
                sourceInfo.isSymbolicLink()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "The selected Java source file is invalid."
                });
            }
        }

        // Verify pom.xml exists and is a regular file
        const pomPath = getSafeDestination(
            projectRoot,
            "pom.xml"
        );

        const pomInfo = await fs.lstat(pomPath)
            .catch(error => {
                if (error.code === "ENOENT") {
                    return null;
                }

                throw error;
            });

        if (
            !pomInfo ||
            !pomInfo.isFile() ||
            pomInfo.isSymbolicLink()
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid pom.xml file was not found."
            });
        }

        // Execute Maven
        const result = await runMavenTests(projectRoot);

        const passed = result.exitCode === 0;

        let coverage = null;
        let coverageWarning = null;

        try {
            const jacocoXmlPath = getSafeDestination(
                projectRoot,
                "target/site/jacoco/jacoco.xml"
            );

            const jacocoXml = await fs.readFile(
                jacocoXmlPath,
                "utf8"
            );

            coverage = extractJacocoCoverage(
                jacocoXml,
                normalizedSourcePath
            );

            if (normalizedSourcePath && !coverage.targetClass) {
                coverageWarning =
                    "Coverage report was generated, but the selected class was not found.";
            }

        } catch (error) {
            console.error(
                "JaCoCo report reading error:",
                error.message
            );

            coverageWarning =
                "Maven finished, but the JaCoCo XML report could not be read. Check the project's JaCoCo configuration.";
        }

        res.json({
            success: true,
            message: passed
                ? "Maven tests executed successfully."
                : "Maven execution finished with errors or test failures.",
            build: {
                passed,
                exitCode: result.exitCode,
                signal: result.signal
            },
            output: result.stdout,
            errorOutput: result.stderr,
            coverage,
            coverageWarning
        });

    } catch (error) {
        console.error(
            "Maven execution error:",
            error.message
        );

        const status =
            error.code === "MAVEN_TIMEOUT" ? 504 :
                error.code === "MAVEN_OUTPUT_LIMIT" ? 413 :
                    500;

        res.status(status).json({
            success: false,
            message:
                error.code === "ENOENT"
                    ? "Maven could not be started. Check that Maven is installed and available in the backend PATH."
                    : error.message || "Unable to execute Maven tests."
        });
    }
});






// ==========================================
// 12. COVERAGE-GUIDED TEST REFINEMENT
// ==========================================

router.post("/:id/refine-tests", async (req, res) => {
    try {
        const { filePath } = req.body || {};

        // Validate project ID
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        // Validate source file path
        if (typeof filePath !== "string") {
            return res.status(400).json({
                success: false,
                message: "Java source file path is required."
            });
        }

        const relativeSourcePath = normalizeEntryName(filePath);

        if (!/^src\/main\/java\/.+\.java$/.test(relativeSourcePath)) {
            return res.status(400).json({
                success: false,
                message: "Only Java files from src/main/java are supported."
            });
        }

        // Find project
        const project = await Project.findById(req.params.id);

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        if (project.sourceType !== "uploaded") {
            return res.status(400).json({
                success: false,
                message: "Only imported Maven projects can be refined."
            });
        }

        const projectRoot = resolveImportedProject(project);

        // Resolve source file
        const sourcePath = getSafeDestination(
            projectRoot,
            relativeSourcePath
        );

        const sourceInfo = await fs.lstat(sourcePath);

        if (
            !sourceInfo.isFile() ||
            sourceInfo.isSymbolicLink() ||
            sourceInfo.size > 50 * 1024
        ) {
            return res.status(400).json({
                success: false,
                message: "Source file is invalid or exceeds the 50 KB refinement limit."
            });
        }

        // Calculate the corresponding test file path
        const sourceRelativeToMain = path.posix.relative(
            "src/main/java",
            relativeSourcePath
        );

        const packageDirectory = path.posix.dirname(
            sourceRelativeToMain
        );

        const className = path.posix.basename(
            relativeSourcePath,
            ".java"
        );

        const expectedTestClass = className + "Test";

        const testRelativePath = path.posix.join(
            "src/test/java",
            packageDirectory,
            expectedTestClass + ".java"
        );

        const testPath = getSafeDestination(
            projectRoot,
            testRelativePath
        );

        // Verify existing test file
        const testInfo = await fs.lstat(testPath);

        if (
            !testInfo.isFile() ||
            testInfo.isSymbolicLink() ||
            testInfo.size > 50 * 1024
        ) {
            return res.status(400).json({
                success: false,
                message: "Existing test file is invalid or exceeds the 50 KB refinement limit."
            });
        }

        // Read source and existing tests
        const sourceCode = await fs.readFile(
            sourcePath,
            "utf8"
        );

        const existingTestCode = await fs.readFile(
            testPath,
            "utf8"
        );

        // Execute the existing tests to obtain fresh coverage
        const execution = await runMavenTests(projectRoot);

        if (execution.exitCode !== 0) {
            return res.status(422).json({
                success: false,
                stage: "execution",
                message: "Existing tests must compile and pass before coverage-guided refinement.",
                build: {
                    passed: false,
                    exitCode: execution.exitCode
                },
                output: execution.stdout,
                errorOutput: execution.stderr
            });
        }

        // Read fresh JaCoCo report
        const jacocoXmlPath = getSafeDestination(
            projectRoot,
            "target/site/jacoco/jacoco.xml"
        );

        const jacocoXml = await fs.readFile(
            jacocoXmlPath,
            "utf8"
        );

        const coverage = extractJacocoCoverage(
            jacocoXml,
            relativeSourcePath
        );

        if (!coverage.targetClass) {
            return res.status(422).json({
                success: false,
                message: "The selected class was not found in the JaCoCo report."
            });
        }

        // Ignore constructors when identifying uncovered application methods
        const applicationMethods = coverage.targetClass.methods.filter(
            method =>
                method.name !== "<init>" &&
                method.name !== "<clinit>"
        );

        const uncoveredMethods = applicationMethods.filter(method => {
            const metrics = method.metrics;

            return (
                (metrics.instructions?.missed || 0) > 0 ||
                (metrics.branches?.missed || 0) > 0 ||
                (metrics.lines?.missed || 0) > 0
            );
        });

        // Do not call Ollama when application methods are already covered
        if (uncoveredMethods.length === 0) {
            return res.json({
                success: true,
                refinementNeeded: false,
                message: "All measured application methods are covered. No additional tests are needed based on the current coverage report.",
                sourceFile: relativeSourcePath,
                testFilePath: testRelativePath,
                coverage: coverage.targetClass.metrics,
                applicationMethods,
                modelCalled: false
            });
        }

        // Prepare focused coverage feedback

        const sourceLines = sourceCode.split(/\r?\n/);

        // Map uncovered lines to their application methods.
        // Ignore compiler-generated constructors.
        const uncoveredApplicationLines = coverage.targetClass.uncoveredLines
            .map(line => {
                const owningMethod = coverage.targetClass.methods
                    .filter(method =>
                        method.name !== "<init>" &&
                        method.name !== "<clinit>" &&
                        method.firstLine !== null &&
                        method.firstLine <= line.line
                    )
                    .sort((a, b) => b.firstLine - a.firstLine)[0];

                return {
                    ...line,
                    method: owningMethod?.name || null,
                    sourceStatement: sourceLines[line.line - 1]?.trim() || ""
                };
            })
            .filter(line =>
                line.method &&
                uncoveredMethods.some(method =>
                    method.name === line.method
                )
            );

        const coverageFeedback = {
            uncoveredMethods: uncoveredMethods.map(method => ({
                name: method.name,
                descriptor: method.descriptor,
                firstLine: method.firstLine,
                metrics: method.metrics
            })),

            uncoveredLines: uncoveredApplicationLines,

            uncoveredBranches: uncoveredApplicationLines
                .filter(line => line.missedBranches > 0)
                .map(line => ({
                    line: line.line,
                    method: line.method,
                    sourceStatement: line.sourceStatement,
                    missedBranches: line.missedBranches,
                    coveredBranches: line.coveredBranches
                }))
        };

        const packageMatch = sourceCode.match(
            /^\s*package\s+([\w.]+)\s*;/m
        );

        const expectedPackage = packageMatch
            ? packageMatch[1]
            : null;

        // Build the refinement prompt
        let prompt = [
            "You are an expert Java JUnit 5 unit testing engineer.",
            "Improve the existing JUnit 5 test class using the actual source code and JaCoCo coverage feedback.",
            "",

            "STRICT RULES:",
            "1. Return one complete Java test class named " + expectedTestClass + ".",
            "2. Preserve the source package exactly.",
            "3. Use JUnit Jupiter 5 and @Test.",
            "4. Read the actual Java implementation before selecting test inputs and expected results.",
            "5. Preserve all existing correct tests.",
            "6. Focus specifically on the uncovered application methods and source lines.",
            "7. For EVERY uncovered branch, inspect its source condition and add a test input that exercises an uncovered outcome.",
            "8. For conditional expressions, reason explicitly about which input makes the condition true and which makes it false.",
            "9. If a branch represents a boundary or rejection condition, test appropriate boundary or rejected inputs.",
            "10. Compare every proposed test input against the existing tests.",
            "11. Do not repeat existing inputs or equivalent test cases.",
            "12. Do not merely add another typical input when a boundary branch remains uncovered.",
            "13. Never invent methods, fields, exceptions, or behavior.",
            "14. Do not test compiler-generated constructors.",
            "15. Do not include empty @BeforeEach methods.",
            "16. Every assertion must have the correct expected result.",
            "17. For double and float assertions, always use assertEquals(expected, actual, 0.000001) or an appropriate delta.",
            "18. Never use two-argument assertEquals for double or float values.",
            "19. Do not use reflection or modify the application source.",
            "20. Return the complete Java source code only, without Markdown fences.",
            "21. Include the final closing class brace.",
            "",
            "Expected package: " + (expectedPackage || "default package"),
            "",
            "COVERAGE FEEDBACK:",
            JSON.stringify(coverageFeedback, null, 2),
            "",
            "ORIGINAL JAVA SOURCE:",
            sourceCode,
            "",
            "EXISTING JUNIT TEST CLASS:",
            existingTestCode
        ].join("\n");

        // Connect to local Ollama
        const ollamaUrl =
            process.env.OLLAMA_BASE_URL ||
            "http://127.0.0.1:11434";

        const model =
            process.env.OLLAMA_MODEL ||
            "qwen2.5-coder:1.5b";



        // ==========================================
        // TEST PLANNING AND EXPECTED-VALUE REVIEW
        // ==========================================

        console.log("[JavTes] Starting test-planning stage.");

        const planningPrompt = [
            "You are a senior Java unit testing analyst.",
            "Analyze the production source code before any JUnit code is generated.",
            "",
            "Your task is to create a precise test plan.",
            "",
            "RULES:",
            "1. Read the complete source implementation.",
            "2. Identify every method that should be tested.",
            "3. Identify every reachable conditional branch.",
            "4. Identify every distinct return path.",
            "5. Identify important boundary conditions.",
            "6. Calculate expected results by tracing the actual source code.",
            "7. Never use guessed values or assumptions.",
            "8. For exceptions, identify the exact condition that causes them.",
            "9. Do not write Java test code.",
            "10. Do not invent methods, parameters, or behavior.",
            "",
            "For each proposed test case, provide:",
            "- Test scenario",
            "- Method name",
            "- Exact input values",
            "- Expected result or exception",
            "- Source-code reasoning explaining the result",
            "- Conditional branch or return path covered",
            "",
            "SOURCE CLASS:",
            className,
            "",
            "SOURCE CODE:",
            sourceCode,
            "",
            "Return a complete, clearly structured test plan."
        ].join("\n");

        const planningResponse = await axios.post(
            `${ollamaUrl}/api/generate`,
            {
                model,
                prompt: planningPrompt,
                stream: false,
                options: {
                    temperature: 0.0,
                    num_predict: 1600,
                    repeat_penalty: 1.15,
                    top_k: 30,
                    top_p: 0.8
                }
            },
            {
                timeout: 180000
            }
        );

        const testPlan =
            planningResponse.data.response?.trim() || "";

        if (
            !testPlan ||
            planningResponse.data.done_reason === "length"
        ) {
            return res.status(502).json({
                success: false,
                message: "The AI could not complete the test plan. Please try again.",
                stage: "test-planning"
            });
        }

        console.log("[JavTes] Test plan generated:", testPlan);


        // Review the plan separately before generating JUnit code.

        const planReviewPrompt = [
            "You are an independent Java test-plan reviewer.",
            "Review the proposed test plan against the original production source.",
            "",
            "Check every expected value by tracing the actual Java implementation.",
            "Check conditional execution order carefully.",
            "Check boundary values and return paths.",
            "Identify incorrect expected values, missing branches, and invented behavior.",
            "",
            "Return exactly one of these formats:",
            "STATUS: PASS",
            "or",
            "STATUS: FAIL",
            "ISSUES:",
            "- Explain each identified problem.",
            "",
            "Do not write Java test code.",
            "",
            "ORIGINAL SOURCE CODE:",
            sourceCode,
            "",
            "PROPOSED TEST PLAN:",
            testPlan
        ].join("\n");

        const reviewResponse = await axios.post(
            `${ollamaUrl}/api/generate`,
            {
                model,
                prompt: planReviewPrompt,
                stream: false,
                options: {
                    temperature: 0.0,
                    num_predict: 800,
                    repeat_penalty: 1.15,
                    top_k: 30,
                    top_p: 0.8
                }
            },
            {
                timeout: 180000
            }
        );

        const planReview =
            reviewResponse.data.response?.trim() || "";

        console.log("[JavTes] Test plan review:", planReview);

        if (!/^STATUS:\s*PASS\b/im.test(planReview)) {
            return res.status(422).json({
                success: false,
                message: "The test plan did not pass expected-value review.",
                stage: "test-plan-review",
                testPlan,
                review: planReview
            });
        }

        // Add the reviewed plan to the existing generation prompt.
        prompt += [
            "",
            "IMPORTANT:",
            "Generate JUnit tests using the reviewed plan.",
            "Preserve its test inputs and expected values.",
            "Do not invent new expected values.",
            "If you detect a contradiction with the source, follow the source implementation."
        ].join("\n");

        console.log("[JavTes] Test plan passed review. Starting JUnit generation.");



        const aiResponse = await axios.post(
            `${ollamaUrl}/api/generate`,
            {
                model,
                prompt,
                stream: false,
                options: {
                    temperature: 0.1,
                    num_predict: 2000,
                    repeat_penalty: 1.15,
                    top_k: 30,
                    top_p: 0.8
                }
            },
            {
                timeout: 180000
            }
        );

        let refinedTestCode =
            aiResponse.data.response?.trim() || "";

        // Remove accidental Markdown fences
        refinedTestCode = refinedTestCode
            .replace(/^```(?:java)?\s*/i, "")
            .replace(/\s*```$/, "")
            .trim();

        if (
            !refinedTestCode ||
            aiResponse.data.done_reason === "length" ||
            !refinedTestCode.endsWith("}")
        ) {
            return res.status(502).json({
                success: false,
                message: "Ollama returned empty or incomplete refined test code."
            });
        }

        // Validate expected class name
        const escapedTestClass = expectedTestClass.replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
        );

        const classDeclaration = new RegExp(
            "\\bclass\\s+" + escapedTestClass + "\\b"
        );

        if (!classDeclaration.test(refinedTestCode)) {
            return res.status(502).json({
                success: false,
                message: "The refined test class name is incorrect."
            });
        }

        // Validate JUnit declarations
        // Validate JUnit 5 test annotations.

        const hasJUnit5Annotation =
            /@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(refinedTestCode);

        const hasTestClass =
            /\bclass\s+\w+/.test(refinedTestCode);

        if (!hasJUnit5Annotation || !hasTestClass) {
            return res.status(502).json({
                success: false,
                message: "The refined code does not contain a valid JUnit 5 test class."
            });
        }

        // Validate package
        const refinedPackageMatch = refinedTestCode.match(
            /^\s*package\s+([\w.]+)\s*;/m
        );

        const refinedPackage = refinedPackageMatch
            ? refinedPackageMatch[1]
            : null;

        if (refinedPackage !== expectedPackage) {
            return res.status(502).json({
                success: false,
                message: "The refined test package does not match the source package."
            });
        }

        // Return refined code for preview; do not overwrite existing tests.
        res.json({
            success: true,
            refinementNeeded: true,
            message: "Coverage-guided test refinement generated successfully.",
            sourceFile: relativeSourcePath,
            testFilePath: testRelativePath,
            model,
            baselineCoverage: coverage.targetClass.metrics,
            uncoveredMethods,
            refinedTestCode
        });

    } catch (error) {
        console.error(
            "Coverage-guided refinement error:",
            error.response?.data || error.message
        );

        res.status(
            error.code === "ECONNABORTED" ? 504 : 500
        ).json({
            success: false,
            message:
                error.code === "ENOENT"
                    ? "A required source, test, or JaCoCo report file was not found."
                    : error.code === "ECONNABORTED"
                        ? "Coverage-guided refinement timed out."
                        : error.message || "Unable to refine JUnit tests."
        });
    }
});




router.get("/:id", async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        const project = await Project.findById(
            req.params.id
        );

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        res.json({
            success: true,
            project
        });

    } catch (error) {
        console.error(
            "Get project error:",
            error.message
        );

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});


// ==========================================
// EXPORT ROUTER
// ==========================================

export default router;
