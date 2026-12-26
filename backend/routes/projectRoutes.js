// ==========================================
// IMPORTS
// ==========================================

import express from "express";
import mongoose from "mongoose";
import multer from "multer";
import AdmZip from "adm-zip";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import axios from "axios";

import Project from "../models/Project.js";
import {
    repairUnqualifiedNonStaticInvocations
} from "../utils/javaMethodInvocationRepair.js";


// ==========================================
// ROUTER AND WORKSPACE CONFIGURATION
// ==========================================

const router = express.Router();

const currentFile = fileURLToPath(import.meta.url);
const currentDirectory = path.dirname(currentFile);

const WORKSPACE_DIR = path.resolve(
    currentDirectory,
    "../../workspace"
);

const MAX_ZIP_SIZE = 20 * 1024 * 1024;
const MAX_EXTRACTED_SIZE = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;
const MAX_SOURCE_FILE_SIZE = 200 * 1024;
const MAX_OUTPUT_SIZE = 2 * 1024 * 1024;
const MAX_SUREFIRE_REPORT_SIZE = 256 * 1024;
const MAX_REPAIR_REPORT_CHARS = 16000;
const MAVEN_TIMEOUT = 180000;


// ==========================================
// MULTER CONFIGURATION
// ==========================================

const storage = multer.memoryStorage();

const upload = multer({
    storage,
    limits: {
        fileSize: MAX_ZIP_SIZE
    },
    fileFilter: (req, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase();

        if (extension !== ".zip") {
            return callback(
                new Error("Only ZIP files are allowed.")
            );
        }

        callback(null, true);
    }
});

const uploadProjectZip = upload.single("file");


// ==========================================
// GENERAL VALIDATION HELPERS
// ==========================================

function isValidObjectId(id) {
    return mongoose.Types.ObjectId.isValid(id);
}


function isValidJavaClassName(className) {
    return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(className);
}


function normalizeEntryName(entryName) {
    if (typeof entryName !== "string" || !entryName.trim()) {
        throw new Error("Invalid ZIP entry path.");
    }

    const normalized = entryName.replace(/\\/g, "/");

    if (
        normalized.startsWith("/") ||
        /^[A-Za-z]:/.test(normalized) ||
        normalized.includes("\0")
    ) {
        throw new Error("Unsafe ZIP entry path detected.");
    }

    const segments = normalized.split("/");

    if (segments.some(segment => segment === "..")) {
        throw new Error("ZIP entry contains an unsafe parent directory.");
    }

    const safeSegments = segments.filter(
        segment => segment !== "." && segment !== ""
    );

    return safeSegments.join("/");
}


function getSafeDestination(rootDirectory, relativePath) {
    const normalizedRelativePath = normalizeEntryName(relativePath);

    if (!normalizedRelativePath) {
        throw new Error("Invalid destination path.");
    }

    const resolvedRoot = path.resolve(rootDirectory);
    const resolvedDestination = path.resolve(
        resolvedRoot,
        normalizedRelativePath
    );

    const relative = path.relative(
        resolvedRoot,
        resolvedDestination
    );

    if (
        relative.startsWith("..") ||
        path.isAbsolute(relative)
    ) {
        throw new Error("Path traversal attempt detected.");
    }

    return resolvedDestination;
}


function isPathInsideDirectory(directory, targetPath) {
    const resolvedDirectory = path.resolve(directory);
    const resolvedTarget = path.resolve(targetPath);

    const relative = path.relative(
        resolvedDirectory,
        resolvedTarget
    );

    return (
        relative === "" ||
        (
            !relative.startsWith("..") &&
            !path.isAbsolute(relative)
        )
    );
}


// ==========================================
// PROJECT WORKSPACE HELPERS
// ==========================================

async function resolveImportedProject(project) {
    if (!project || !project._id) {
        throw new Error("Project not found.");
    }

    if (project.sourceType !== "uploaded") {
        throw new Error("This project does not contain an uploaded source project.");
    }

    const projectDirectory = path.resolve(
        WORKSPACE_DIR,
        String(project._id)
    );

    if (!isPathInsideDirectory(WORKSPACE_DIR, projectDirectory)) {
        throw new Error("Invalid project workspace location.");
    }

    const projectRoot = path.resolve(
        projectDirectory,
        project.projectRoot || "."
    );

    if (!isPathInsideDirectory(projectDirectory, projectRoot)) {
        throw new Error("Invalid project root location.");
    }

    const rootStats = await fs.stat(projectRoot).catch(() => null);

    if (!rootStats || !rootStats.isDirectory()) {
        throw new Error("Project source directory does not exist.");
    }

    return {
        projectDirectory,
        projectRoot
    };
}


async function collectJavaFiles(directory, projectRoot) {
    const results = [];

    async function walk(currentDirectory) {
        const entries = await fs.readdir(
            currentDirectory,
            { withFileTypes: true }
        );

        for (const entry of entries) {
            const fullPath = path.join(
                currentDirectory,
                entry.name
            );

            if (entry.isSymbolicLink()) {
                continue;
            }

            if (entry.isDirectory()) {
                await walk(fullPath);
                continue;
            }

            if (
                entry.isFile() &&
                entry.name.toLowerCase().endsWith(".java")
            ) {
                const relativePath = path.relative(
                    projectRoot,
                    fullPath
                ).replace(/\\/g, "/");

                results.push({
                    name: entry.name,
                    path: relativePath,
                    fullPath
                });
            }
        }
    }

    await walk(directory);

    return results;
}


async function verifyRegularFile(rootDirectory, relativePath) {
    const fullPath = getSafeDestination(
        rootDirectory,
        relativePath
    );

    const stats = await fs.lstat(fullPath).catch(() => null);

    if (!stats || !stats.isFile() || stats.isSymbolicLink()) {
        throw new Error("The requested file does not exist or is not a regular file.");
    }

    return {
        fullPath,
        stats
    };
}


// ==========================================
// MAVEN TEST EXECUTION
// ==========================================

async function runMavenTests(projectRoot, testClassName = null) {
    if (testClassName !== null) {
        if (!isValidJavaClassName(testClassName)) {
            throw new Error("Invalid test class name.");
        }
    }

    const pomPath = path.join(projectRoot, "pom.xml");

    const pomStats = await fs.stat(pomPath).catch(() => null);

    if (!pomStats || !pomStats.isFile()) {
        throw new Error("Maven pom.xml was not found.");
    }

    const commandArguments = [
        "-B",
        "-Dstyle.color=never"
    ];

    if (testClassName) {
        commandArguments.push(`-Dtest=${testClassName}`);
    }

    commandArguments.push("clean", "test");

    return new Promise((resolve, reject) => {
        let child;

        let stdout = "";
        let stderr = "";

        let finished = false;
        let timedOut = false;
        let outputExceeded = false;

        const appendOutput = (current, chunk) => {
            const updated = current + chunk.toString();

            if (updated.length > MAX_OUTPUT_SIZE) {
                outputExceeded = true;

                return updated.slice(
                    updated.length - MAX_OUTPUT_SIZE
                );
            }

            return updated;
        };

        const finish = result => {
            if (finished) {
                return;
            }

            finished = true;

            clearTimeout(timeout);

            resolve({
                ...result,
                timedOut,
                outputExceeded
            });
        };

        const timeout = setTimeout(() => {
            timedOut = true;

            if (process.platform === "win32" && child?.pid) {
                const killer = spawn(
                    "taskkill",
                    ["/pid", String(child.pid), "/T", "/F"],
                    { windowsHide: true }
                );

                killer.on("error", () => { });
            } else if (child?.pid) {
                child.kill("SIGKILL");
            }
        }, MAVEN_TIMEOUT);

        try {
            if (process.platform === "win32") {
                const command = [
                    "mvn",
                    ...commandArguments
                ].join(" ");

                child = spawn(
                    "cmd.exe",
                    ["/d", "/c", command],
                    {
                        cwd: projectRoot,
                        windowsHide: true,
                        shell: false
                    }
                );
            } else {
                child = spawn(
                    "mvn",
                    commandArguments,
                    {
                        cwd: projectRoot,
                        windowsHide: true,
                        shell: false
                    }
                );
            }

            child.stdout.on("data", chunk => {
                stdout = appendOutput(stdout, chunk);
            });

            child.stderr.on("data", chunk => {
                stderr = appendOutput(stderr, chunk);
            });

            child.on("error", error => {
                finish({
                    passed: false,
                    exitCode: -1,
                    stdout,
                    stderr: stderr + "\n" + error.message,
                    error: error.message
                });
            });

            child.on("close", exitCode => {
                finish({
                    passed: exitCode === 0 && !timedOut,
                    exitCode: timedOut ? -1 : exitCode,
                    stdout,
                    stderr
                });
            });
        } catch (error) {
            finish({
                passed: false,
                exitCode: -1,
                stdout,
                stderr: error.message,
                error: error.message
            });
        }
    });
}


async function readSurefireFailureDiagnostics(projectRoot, testClassName) {
    const reportsDirectory = path.join(
        projectRoot,
        "target",
        "surefire-reports"
    );

    const reportEntries = await fs.readdir(
        reportsDirectory,
        { withFileTypes: true }
    ).catch(error => {
        if (error.code === "ENOENT") {
            return [];
        }

        throw error;
    });

    const matchingReports = reportEntries
        .filter(entry => {
            if (!entry.isFile()) {
                return false;
            }

            const isTextReport = entry.name.endsWith(".txt");
            const isXmlReport =
                entry.name.startsWith("TEST-") &&
                entry.name.endsWith(".xml");

            if (!isTextReport && !isXmlReport) {
                return false;
            }

            const reportClassName = isXmlReport
                ? entry.name.slice(5, -4)
                : entry.name.slice(0, -4);

            return (
                reportClassName === testClassName ||
                reportClassName.endsWith(`.${testClassName}`)
            );
        })
        .sort((left, right) => {
            const leftIsText = left.name.endsWith(".txt");
            const rightIsText = right.name.endsWith(".txt");

            return Number(rightIsText) - Number(leftIsText);
        });

    const sections = [];
    let remainingCharacters = MAX_REPAIR_REPORT_CHARS;

    for (const entry of matchingReports) {
        if (remainingCharacters <= 0) {
            break;
        }

        const reportPath = path.join(reportsDirectory, entry.name);
        const reportStats = await fs.stat(reportPath);

        if (!reportStats.isFile()) {
            continue;
        }

        const bytesToRead = Math.min(
            reportStats.size,
            MAX_SUREFIRE_REPORT_SIZE
        );
        const reportHandle = await fs.open(reportPath, "r");
        let reportContent;

        try {
            const reportBuffer = Buffer.alloc(bytesToRead);
            await reportHandle.read(
                reportBuffer,
                0,
                reportBuffer.length,
                0
            );
            reportContent = reportBuffer.toString("utf8");
        } finally {
            await reportHandle.close();
        }

        if (entry.name.endsWith(".xml")) {
            const failedTestCases = [
                ...reportContent.matchAll(
                    /<testcase\b[^>]*>[\s\S]*?<\/testcase>/g
                )
            ]
                .map(match => match[0])
                .filter(testCase =>
                    /<(?:failure|error)\b/.test(testCase)
                );

            reportContent = failedTestCases
                .join("\n")
                .replace(/&lt;/g, "<")
                .replace(/&gt;/g, ">")
                .replace(/&quot;/g, "\"")
                .replace(/&apos;/g, "'")
                .replace(/&amp;/g, "&");
        }

        if (!reportContent.trim()) {
            continue;
        }

        const section = `--- ${entry.name} ---\n${reportContent}`
            .slice(0, remainingCharacters);

        sections.push(section);
        remainingCharacters -= section.length;
    }

    return sections.join("\n\n");
}


// ==========================================
// TEMPORARY GENERATED TEST VALIDATION
// ==========================================

async function validateGeneratedTests(
    projectRoot,
    testRelativePath,
    generatedTestCode
) {
    const temporaryDirectory = await fs.mkdtemp(
        path.join(os.tmpdir(), "javtes-validation-")
    );

    try {
        const temporaryProjectRoot = path.join(
            temporaryDirectory,
            "project"
        );

        await fs.cp(
            projectRoot,
            temporaryProjectRoot,
            {
                recursive: true,
                filter: sourcePath => {
                    const relativePath = path.relative(
                        projectRoot,
                        sourcePath
                    );

                    if (!relativePath) {
                        return true;
                    }

                    const segments = relativePath
                        .split(path.sep)
                        .map(segment => segment.toLowerCase());

                    return !segments.some(segment =>
                        [
                            "target",
                            ".git",
                            "node_modules"
                        ].includes(segment)
                    );
                }
            }
        );

        const safeTestPath = getSafeDestination(
            temporaryProjectRoot,
            testRelativePath
        );

        await fs.mkdir(
            path.dirname(safeTestPath),
            { recursive: true }
        );

        await fs.writeFile(
            safeTestPath,
            generatedTestCode,
            "utf8"
        );

        const testClassName = path.basename(
            testRelativePath,
            ".java"
        );

        const result = await runMavenTests(
            temporaryProjectRoot,
            testClassName
        );

        const surefireDiagnostics = result.passed
            ? ""
            : await readSurefireFailureDiagnostics(
                temporaryProjectRoot,
                testClassName
            );

        return {
            passed: result.passed,
            exitCode: result.exitCode,
            output: result.stdout,
            errorOutput: result.stderr,
            surefireDiagnostics,
            timedOut: result.timedOut,
            outputExceeded: result.outputExceeded
        };
    } catch (error) {
        return {
            passed: false,
            exitCode: -1,
            output: "",
            errorOutput: error.message,
            surefireDiagnostics: "",
            timedOut: false,
            outputExceeded: false
        };
    } finally {
        await fs.rm(
            temporaryDirectory,
            {
                recursive: true,
                force: true
            }
        ).catch(() => { });
    }
}


// ==========================================
// JACOCO XML HELPERS
// ==========================================

function parseXmlAttributes(attributeString) {
    const attributes = {};

    const pattern = /([\w:-]+)="([^"]*)"/g;

    let match;

    while ((match = pattern.exec(attributeString)) !== null) {
        attributes[match[1]] = match[2];
    }

    return attributes;
}


function createCoverageMetric(covered, missed) {
    const coveredCount = Number(covered) || 0;
    const missedCount = Number(missed) || 0;

    const total = coveredCount + missedCount;

    const percentage = total === 0
        ? null
        : Number(
            ((coveredCount / total) * 100).toFixed(2)
        );

    return {
        covered: coveredCount,
        missed: missedCount,
        total,
        percentage
    };
}


function extractJacocoCoverage(xml, sourcePath = null) {
    if (typeof xml !== "string" || !xml.trim()) {
        return null;
    }

    const totals = {
        instruction: null,
        branch: null,
        line: null,
        method: null,
        complexity: null
    };

    const counterPattern =
        /<counter\s+([^>]+?)\/>/g;

    let counterMatch;

    while (
        (counterMatch = counterPattern.exec(xml)) !== null
    ) {
        const attributes = parseXmlAttributes(
            counterMatch[1]
        );

        const type = attributes.type;

        if (!Object.prototype.hasOwnProperty.call(
            totals,
            type.toLowerCase()
        )) {
            continue;
        }

        totals[type.toLowerCase()] = createCoverageMetric(
            attributes.covered,
            attributes.missed
        );
    }

    let selectedClass = null;

    if (sourcePath) {
        const requestedClassName = path
            .basename(sourcePath)
            .replace(/\.java$/i, "");

        const classPattern =
            /<class\s+([^>]+)>([\s\S]*?)<\/class>/g;

        let classMatch;

        while (
            (classMatch = classPattern.exec(xml)) !== null
        ) {
            const attributes = parseXmlAttributes(
                classMatch[1]
            );

            const className = attributes.name || "";

            if (
                className.split("/").pop() !== requestedClassName
            ) {
                continue;
            }

            const classXml = classMatch[2];

            const classCounters = {
                instruction: null,
                branch: null,
                line: null,
                method: null,
                complexity: null
            };

            const classCounterPattern =
                /<counter\s+([^>]+?)\/>/g;

            let classCounterMatch;

            while (
                (classCounterMatch =
                    classCounterPattern.exec(classXml)) !== null
            ) {
                const counterAttributes = parseXmlAttributes(
                    classCounterMatch[1]
                );

                const type = (
                    counterAttributes.type || ""
                ).toLowerCase();

                if (
                    Object.prototype.hasOwnProperty.call(
                        classCounters,
                        type
                    )
                ) {
                    classCounters[type] = createCoverageMetric(
                        counterAttributes.covered,
                        counterAttributes.missed
                    );
                }
            }

            selectedClass = {
                name: requestedClassName,
                counters: classCounters
            };

            break;
        }
    }

    return {
        total: totals,
        selectedClass
    };
}


// ==========================================
// END OF PART 1
// ==========================================

// ==========================================
// CREATE PROJECT
// POST /api/projects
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

        const project = await Project.create({
            name: name.trim(),
            description:
                typeof description === "string"
                    ? description.trim()
                    : "",
            language: "Java",
            status: "active",
            sourceType: "manual"
        });

        return res.status(201).json({
            success: true,
            message: "Project created successfully.",
            project
        });

    } catch (error) {
        console.error("[JavTes] Create project error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create project.",
            error: error.message
        });
    }
});


// ==========================================
// IMPORT JAVA MAVEN PROJECT
// POST /api/projects/import
// ==========================================

router.post(
    "/import",
    (req, res, next) => {
        uploadProjectZip(req, res, error => {
            if (error) {
                return res.status(400).json({
                    success: false,
                    message: error.message || "ZIP upload failed."
                });
            }

            next();
        });
    },
    async (req, res) => {
        let projectDirectory = null;
        let projectSaved = false;

        try {
            const { name, description } = req.body;

            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    message: "Please upload a ZIP file."
                });
            }

            if (
                typeof name !== "string" ||
                !name.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Project name is required."
                });
            }

            // ----------------------------------
            // Verify ZIP file signature
            // ----------------------------------

            const buffer = req.file.buffer;

            if (
                !buffer ||
                buffer.length < 4 ||
                buffer[0] !== 0x50 ||
                buffer[1] !== 0x4B
            ) {
                return res.status(400).json({
                    success: false,
                    message: "The uploaded file is not a valid ZIP archive."
                });
            }

            // ----------------------------------
            // Read ZIP archive
            // ----------------------------------

            let zip;

            try {
                zip = new AdmZip(buffer);
            } catch (error) {
                return res.status(400).json({
                    success: false,
                    message: "Unable to read the ZIP archive."
                });
            }

            const entries = zip.getEntries();

            if (
                !entries.length ||
                entries.length > MAX_ZIP_ENTRIES
            ) {
                return res.status(400).json({
                    success: false,
                    message: `ZIP archive must contain between 1 and ${MAX_ZIP_ENTRIES} entries.`
                });
            }

            // ----------------------------------
            // Validate archive entries
            // ----------------------------------

            const normalizedEntries = [];
            const seenPaths = new Set();

            let totalExtractedSize = 0;

            for (const entry of entries) {
                const originalEntryName = entry.entryName;

                let normalizedName;

                try {
                    normalizedName = normalizeEntryName(
                        originalEntryName
                    );
                } catch (error) {
                    return res.status(400).json({
                        success: false,
                        message: error.message
                    });
                }

                if (!normalizedName) {
                    continue;
                }

                const isDirectory = entry.isDirectory;

                const normalizedKey = normalizedName.toLowerCase();

                if (seenPaths.has(normalizedKey)) {
                    return res.status(400).json({
                        success: false,
                        message: `Duplicate ZIP entry detected: ${normalizedName}`
                    });
                }

                seenPaths.add(normalizedKey);

                // ----------------------------------
                // Reject symbolic links
                // ----------------------------------

                const unixMode = (
                    entry.header?.attr >>> 16
                ) & 0xFFFF;

                const fileType = unixMode & 0xF000;

                if (fileType === 0xA000) {
                    return res.status(400).json({
                        success: false,
                        message: "Symbolic links are not allowed in uploaded projects."
                    });
                }

                // ----------------------------------
                // Check extracted size
                // ----------------------------------

                if (!isDirectory) {
                    const entrySize = Number(
                        entry.header?.size || 0
                    );

                    if (
                        !Number.isFinite(entrySize) ||
                        entrySize < 0
                    ) {
                        return res.status(400).json({
                            success: false,
                            message: "Invalid ZIP entry size."
                        });
                    }

                    totalExtractedSize += entrySize;

                    if (
                        totalExtractedSize > MAX_EXTRACTED_SIZE
                    ) {
                        return res.status(400).json({
                            success: false,
                            message: "Extracted project exceeds the 50 MB limit."
                        });
                    }
                }

                normalizedEntries.push({
                    entry,
                    normalizedName,
                    isDirectory
                });
            }

            // ----------------------------------
            // Locate pom.xml files
            // ----------------------------------

            const pomEntries = normalizedEntries.filter(
                item =>
                    !item.isDirectory &&
                    path.posix.basename(item.normalizedName) === "pom.xml"
            );

            if (pomEntries.length !== 1) {
                return res.status(400).json({
                    success: false,
                    message: "The ZIP archive must contain exactly one pom.xml file."
                });
            }

            const pomRelativePath = pomEntries[0].normalizedName;

            const projectRootRelative = path.posix.dirname(
                pomRelativePath
            );

            const normalizedProjectRoot =
                projectRootRelative === "."
                    ? "."
                    : projectRootRelative;

            // ----------------------------------
            // Require Java source files
            // ----------------------------------

            const javaEntries = normalizedEntries.filter(
                item =>
                    !item.isDirectory &&
                    item.normalizedName.toLowerCase().endsWith(".java") &&
                    (
                        item.normalizedName.startsWith(
                            normalizedProjectRoot === "."
                                ? "src/main/java/"
                                : `${normalizedProjectRoot}/src/main/java/`
                        ) ||
                        item.normalizedName.startsWith(
                            normalizedProjectRoot === "."
                                ? "src/test/java/"
                                : `${normalizedProjectRoot}/src/test/java/`
                        )
                    )
            );

            const mainJavaEntries = javaEntries.filter(
                item => {
                    const relativePath =
                        normalizedProjectRoot === "."
                            ? item.normalizedName
                            : item.normalizedName.slice(
                                normalizedProjectRoot.length + 1
                            );

                    return relativePath.startsWith(
                        "src/main/java/"
                    );
                }
            );

            if (!mainJavaEntries.length) {
                return res.status(400).json({
                    success: false,
                    message: "The uploaded Maven project must contain Java source files inside src/main/java."
                });
            }

            // ----------------------------------
            // Create workspace directory
            // ----------------------------------

            const projectId = new mongoose.Types.ObjectId();

            projectDirectory = path.resolve(
                WORKSPACE_DIR,
                projectId.toString()
            );

            if (!isPathInsideDirectory(
                WORKSPACE_DIR,
                projectDirectory
            )) {
                throw new Error("Invalid project workspace path.");
            }

            await fs.mkdir(
                projectDirectory,
                { recursive: true }
            );

            // ----------------------------------
            // Extract validated ZIP entries
            // ----------------------------------

            for (const item of normalizedEntries) {
                const destinationPath = getSafeDestination(
                    projectDirectory,
                    item.normalizedName
                );

                if (item.isDirectory) {
                    await fs.mkdir(
                        destinationPath,
                        { recursive: true }
                    );

                    continue;
                }

                await fs.mkdir(
                    path.dirname(destinationPath),
                    { recursive: true }
                );

                const content = item.entry.getData();

                if (
                    content.length > MAX_EXTRACTED_SIZE
                ) {
                    throw new Error(
                        "ZIP entry exceeds the allowed extracted size."
                    );
                }

                await fs.writeFile(
                    destinationPath,
                    content,
                    {
                        flag: "wx"
                    }
                );
            }

            // ----------------------------------
            // Verify extracted Maven project
            // ----------------------------------

            const extractedProjectRoot = path.resolve(
                projectDirectory,
                normalizedProjectRoot
            );

            if (!isPathInsideDirectory(
                projectDirectory,
                extractedProjectRoot
            )) {
                throw new Error("Invalid extracted project root.");
            }

            const extractedPomPath = path.join(
                extractedProjectRoot,
                "pom.xml"
            );

            const extractedPomStats = await fs.stat(
                extractedPomPath
            ).catch(() => null);

            if (
                !extractedPomStats ||
                !extractedPomStats.isFile()
            ) {
                throw new Error(
                    "The extracted Maven pom.xml file could not be verified."
                );
            }

            // ----------------------------------
            // Save project information
            // ----------------------------------

            const project = await Project.create({
                _id: projectId,
                name: name.trim(),
                description:
                    typeof description === "string"
                        ? description.trim()
                        : "",
                language: "Java",
                projectType: "Maven",
                status: "active",
                sourceType: "uploaded",
                originalFilename: req.file.originalname,
                workspacePath: projectId.toString(),
                projectRoot: normalizedProjectRoot,
                sourceFileCount: mainJavaEntries.length
            });

            projectSaved = true;

            return res.status(201).json({
                success: true,
                message: "Java Maven project imported successfully.",
                project,
                sourceFileCount: mainJavaEntries.length
            });

        } catch (error) {
            console.error("[JavTes] Project import error:", error);

            // Remove incomplete workspace when import fails.
            if (projectDirectory && !projectSaved) {
                await fs.rm(
                    projectDirectory,
                    {
                        recursive: true,
                        force: true
                    }
                ).catch(cleanupError => {
                    console.error(
                        "[JavTes] Workspace cleanup error:",
                        cleanupError
                    );
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to import Java Maven project.",
                error: error.message
            });
        }
    }
);


// ==========================================
// GET ALL PROJECTS
// GET /api/projects
// ==========================================

router.get("/", async (req, res) => {
    try {
        const projects = await Project.find()
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: projects.length,
            projects
        });

    } catch (error) {
        console.error("[JavTes] Get projects error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve projects.",
            error: error.message
        });
    }
});


// ==========================================
// END OF PART 2
// ==========================================


// ==========================================
// GET PROJECT FILES
// GET /api/projects/:id/files
// ==========================================

router.get("/:id/files", async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        const project = await Project.findById(id);

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        if (project.sourceType !== "uploaded") {
            return res.status(400).json({
                success: false,
                message: "This project does not contain uploaded source files."
            });
        }

        const { projectRoot } = await resolveImportedProject(
            project
        );

        const mainSourceDirectory = path.join(
            projectRoot,
            "src",
            "main",
            "java"
        );

        const testSourceDirectory = path.join(
            projectRoot,
            "src",
            "test",
            "java"
        );

        // ----------------------------------
        // Collect source files
        // ----------------------------------

        const mainFiles = await fs.access(
            mainSourceDirectory
        ).then(
            () => collectJavaFiles(
                mainSourceDirectory,
                projectRoot
            )
        ).catch(() => []);

        const testFiles = await fs.access(
            testSourceDirectory
        ).then(
            () => collectJavaFiles(
                testSourceDirectory,
                projectRoot
            )
        ).catch(() => []);

        // ----------------------------------
        // Check pom.xml
        // ----------------------------------

        const pomPath = path.join(
            projectRoot,
            "pom.xml"
        );

        const pomStats = await fs.lstat(
            pomPath
        ).catch(() => null);

        const pomExists = Boolean(
            pomStats &&
            pomStats.isFile() &&
            !pomStats.isSymbolicLink()
        );

        return res.status(200).json({
            success: true,
            projectId: id,
            files: {
                source: mainFiles,
                tests: testFiles,
                pom: pomExists
                    ? {
                        name: "pom.xml",
                        path: "pom.xml"
                    }
                    : null
            },
            totalSourceFiles: mainFiles.length,
            totalTestFiles: testFiles.length
        });

    } catch (error) {
        console.error("[JavTes] Get project files error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve project files.",
            error: error.message
        });
    }
});


// ==========================================
// GET PROJECT FILE CONTENT
// GET /api/projects/:id/files/content
// ==========================================

router.get(
    "/:id/files/content",
    async (req, res) => {
        try {
            const { id } = req.params;
            const requestedPath = req.query.path;

            if (!isValidObjectId(id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid project ID."
                });
            }

            if (
                typeof requestedPath !== "string" ||
                !requestedPath.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "A file path is required."
                });
            }

            const project = await Project.findById(id);

            if (!project) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            if (project.sourceType !== "uploaded") {
                return res.status(400).json({
                    success: false,
                    message: "This project does not contain uploaded source files."
                });
            }

            const { projectRoot } = await resolveImportedProject(
                project
            );

            // ----------------------------------
            // Normalize and restrict requested path
            // ----------------------------------

            let normalizedPath;

            try {
                normalizedPath = normalizeEntryName(
                    requestedPath
                );
            } catch (error) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid file path."
                });
            }

            const isPomFile = normalizedPath === "pom.xml";

            const isJavaSourceFile =
                normalizedPath.startsWith("src/main/java/") ||
                normalizedPath.startsWith("src/test/java/");

            if (
                !isPomFile &&
                !isJavaSourceFile
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Only pom.xml and Java source/test files can be viewed."
                });
            }

            if (
                isJavaSourceFile &&
                !normalizedPath.toLowerCase().endsWith(".java")
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Only Java files can be viewed."
                });
            }

            // ----------------------------------
            // Verify file and prevent symlink access
            // ----------------------------------

            const {
                fullPath,
                stats
            } = await verifyRegularFile(
                projectRoot,
                normalizedPath
            );

            if (stats.size > MAX_SOURCE_FILE_SIZE) {
                return res.status(413).json({
                    success: false,
                    message: "File exceeds the 200 KB viewing limit."
                });
            }

            // ----------------------------------
            // Read file
            // ----------------------------------

            const content = await fs.readFile(
                fullPath,
                "utf8"
            );

            return res.status(200).json({
                success: true,
                path: normalizedPath,
                name: path.basename(normalizedPath),
                content,
                size: stats.size
            });

        } catch (error) {
            console.error(
                "[JavTes] Get file content error:",
                error
            );

            if (error.code === "ENOENT") {
                return res.status(404).json({
                    success: false,
                    message: "File not found."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to read file content.",
                error: error.message
            });
        }
    }
);


// ==========================================
// END OF PART 3
// ==========================================



// ==========================================
// GENERATE AI TESTS
// POST /api/projects/:id/generate-tests
// ==========================================

router.post(
    "/:id/generate-tests",
    async (req, res) => {
        try {
            const { id } = req.params;
            const { filePath } = req.body;

            // ----------------------------------
            // Validate project ID
            // ----------------------------------

            if (!isValidObjectId(id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid project ID."
                });
            }

            if (
                typeof filePath !== "string" ||
                !filePath.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Java source file path is required."
                });
            }

            // ----------------------------------
            // Retrieve project
            // ----------------------------------

            const project = await Project.findById(id);

            if (!project) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            if (project.sourceType !== "uploaded") {
                return res.status(400).json({
                    success: false,
                    message: "Test generation requires an uploaded Java project."
                });
            }

            const { projectRoot } = await resolveImportedProject(
                project
            );

            // ----------------------------------
            // Validate source path
            // ----------------------------------

            let normalizedSourcePath;

            try {
                normalizedSourcePath = normalizeEntryName(
                    filePath
                );
            } catch (error) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid Java source file path."
                });
            }

            if (
                !normalizedSourcePath.startsWith("src/main/java/") ||
                !normalizedSourcePath.toLowerCase().endsWith(".java")
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Select a Java file inside src/main/java."
                });
            }

            const {
                fullPath: sourceFilePath,
                stats: sourceStats
            } = await verifyRegularFile(
                projectRoot,
                normalizedSourcePath
            );

            if (sourceStats.size > MAX_SOURCE_FILE_SIZE) {
                return res.status(413).json({
                    success: false,
                    message: "Source file exceeds the 200 KB limit."
                });
            }

            const sourceCode = await fs.readFile(
                sourceFilePath,
                "utf8"
            );

            if (!sourceCode.trim()) {
                return res.status(400).json({
                    success: false,
                    message: "The selected Java source file is empty."
                });
            }

            // ----------------------------------
            // Extract package and class name
            // ----------------------------------

            const packageMatch = sourceCode.match(
                /^\s*package\s+([\w.]+)\s*;/m
            );

            const packageName = packageMatch
                ? packageMatch[1]
                : "";

            const classMatch = sourceCode.match(
                /\b(?:public\s+)?(?:abstract\s+)?(?:final\s+)?class\s+([A-Za-z_$][\w$]*)\b/
            );

            if (!classMatch) {
                return res.status(400).json({
                    success: false,
                    message: "Could not identify a Java class in the selected source file."
                });
            }

            const className = classMatch[1];

            const testClassName = `${className}Test`;

            // ----------------------------------
            // Prepare expected test path
            // ----------------------------------

            const packagePath = packageName
                ? packageName.replace(/\./g, "/")
                : "";

            const testRelativePath = path.posix.join(
                "src/test/java",
                packagePath,
                `${testClassName}.java`
            );

            // ----------------------------------
            // Ollama configuration
            // ----------------------------------

            const ollamaBaseUrl = (
                process.env.OLLAMA_BASE_URL ||
                "http://127.0.0.1:11434"
            ).replace(/\/+$/, "");

            const ollamaModel =
                process.env.OLLAMA_MODEL ||
                "qwen2.5-coder:1.5b";

            // ----------------------------------
            // Test generation prompt
            // ----------------------------------

            const generationPrompt = `
You are an experienced Java software testing engineer.

Your task is to generate a reliable JUnit 5 test class for the supplied Java source code.

TARGET CLASS:
${className}

TARGET PACKAGE:
${packageName || "(default package)"}

REQUIRED TEST CLASS:
${testClassName}

SOURCE FILE:
${normalizedSourcePath}

JAVA SOURCE CODE:
${sourceCode}

STRICT REQUIREMENTS:

1. Generate a complete Java test class named ${testClassName}.

2. Preserve the original package:
${packageName
                    ? `package ${packageName};`
                    : "Do not add a package declaration."}

3. Use JUnit 5.

4. Include this explicit import:
import org.junit.jupiter.api.Test;

5. Include appropriate JUnit assertions, such as:
   - assertEquals
   - assertTrue
   - assertFalse
   - assertNull
   - assertNotNull
   - assertThrows

6. Test only methods and constructors that actually exist in the source code.

7. Do not invent methods, parameters, constructors, or fields.
8. Determine whether each target method is static or non-static
   by inspecting its actual method declaration.

   - For static methods, call them using the class name.
     Example: ClassName.methodName(...)

   - For non-static methods, create an instance of the target class
     and call the method using that instance.
     Example:
     ClassName object = new ClassName();
     object.methodName(...)

   - NEVER call a non-static method using the class name.

   - Use only constructors that actually exist and are accessible.

9. Before writing each test, trace the relevant execution path
   through the actual source implementation.

   - Calculate the expected result manually.
   - Follow the actual condition order.
   - Apply the correct arithmetic and return statements.
   - Check thresholds, operation order, rounding, and default values
     exactly as implemented.
   - Base expected values on executable source code, not method names,
     comments, or assumed business rules.
   - Do not assume behavior based only on method or variable names.
   - Do not invent expected values.

10. Ensure each test method checks a distinct meaningful scenario.
    Avoid duplicate tests with identical inputs and expected behavior.

11. Analyze the actual source implementation before choosing expected values.

12. Calculate expected results independently from the implementation logic.
   Do not simply call the method under test to obtain the expected result.

12. Cover meaningful execution paths:
    - normal inputs
    - boundary inputs
    - invalid inputs where applicable
    - conditional branches
    - important return values
    - exception behavior where applicable

14. Use approximately 5 to 8 meaningful test methods when the class complexity supports it.
    Do not create meaningless tests just to reach a number.

15. Use valid Java syntax and correct method signatures.

16. Use static imports for JUnit assertions if appropriate.

17. If testing double values, use a suitable delta with assertEquals.

18. Do not use Java's built-in assert keyword.

19. Do not include Markdown code fences.

20. Do not include explanations, comments, or text outside the Java code.

21. Do not generate duplicate test method names.

22. Do not use methods or fields that are not accessible from the test class.

23. Do not modify the production source code.

OUTPUT:
Return only the complete Java source code for ${testClassName}.
`;

            // ----------------------------------
            // Call Ollama
            // ----------------------------------

            let ollamaResponse;

            try {
                ollamaResponse = await axios.post(
                    `${ollamaBaseUrl}/api/generate`,
                    {
                        model: ollamaModel,
                        prompt: generationPrompt,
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
            } catch (error) {
                console.error(
                    "[JavTes] Ollama generation error:",
                    error.message
                );

                return res.status(502).json({
                    success: false,
                    message: "Failed to generate tests using the local AI model.",
                    error: error.message
                });
            }

            // ----------------------------------
            // Extract generated code
            // ----------------------------------

            let generatedTestCode =
                ollamaResponse.data?.response || "";

            generatedTestCode = generatedTestCode.trim();

            if (!generatedTestCode) {
                return res.status(422).json({
                    success: false,
                    message: "The AI model returned empty test code."
                });
            }



            // Ensure the JUnit 5 @Test annotation is explicitly imported.
            if (
                /@Test\b/.test(generatedTestCode) &&
                !/import\s+org\.junit\.jupiter\.api\.Test\s*;/.test(generatedTestCode)
            ) {
                const packageMatch = generatedTestCode.match(
                    /^package\s+[^;]+;\s*/m
                );

                if (packageMatch) {
                    const insertPosition =
                        packageMatch.index + packageMatch[0].length;

                    generatedTestCode =
                        generatedTestCode.slice(0, insertPosition) +
                        "\nimport org.junit.jupiter.api.Test;\n" +
                        generatedTestCode.slice(insertPosition);
                } else {
                    generatedTestCode =
                        "import org.junit.jupiter.api.Test;\n" +
                        generatedTestCode;
                }
            }

            // Remove Markdown fences if present.
            generatedTestCode = generatedTestCode
                .replace(/^```(?:java)?\s*/i, "")
                .replace(/\s*```$/, "")
                .trim();

            // ----------------------------------
            // Detect incomplete generation
            // ----------------------------------

            const generationDoneReason =
                ollamaResponse.data?.done_reason || "";

            const hasFinalClosingBrace =
                generatedTestCode.endsWith("}");

            if (
                !hasFinalClosingBrace ||
                generationDoneReason === "length"
            ) {
                return res.status(422).json({
                    success: false,
                    message: "The AI model returned incomplete Java test code.",
                    generationDoneReason,
                    generatedTestCode
                });
            }

            // ----------------------------------
            // Structural validation
            // ----------------------------------

            const structuralErrors = [];

            const expectedClassPattern = new RegExp(
                `\\bclass\\s+${testClassName}\\b`
            );

            if (!expectedClassPattern.test(generatedTestCode)) {
                structuralErrors.push(
                    `Expected test class declaration: ${testClassName}`
                );
            }

            if (
                !/@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(
                    generatedTestCode
                )
            ) {
                structuralErrors.push(
                    "No JUnit 5 @Test annotation was found."
                );
            }

            if (
                !/import\s+org\.junit\.jupiter\.api\.Test\s*;/.test(
                    generatedTestCode
                )
            ) {
                structuralErrors.push(
                    "Missing explicit JUnit 5 Test import."
                );
            }

            const assertionPattern =
                /\bassert(?:Equals|NotEquals|True|False|Null|NotNull|Throws|DoesNotThrow|Same|NotSame|ArrayEquals|IterableEquals|All|Timeout|InstanceOf)\s*\(/;

            if (!assertionPattern.test(generatedTestCode)) {
                structuralErrors.push(
                    "No recognized JUnit assertion was found."
                );
            }

            if (/\bassert\s*\(/.test(generatedTestCode)) {
                structuralErrors.push(
                    "Java assert statements are not allowed."
                );
            }

            const generatedPackageMatch =
                generatedTestCode.match(
                    /^\s*package\s+([\w.]+)\s*;/m
                );

            const generatedPackage = generatedPackageMatch
                ? generatedPackageMatch[1]
                : "";

            if (generatedPackage !== packageName) {
                structuralErrors.push(
                    "Generated test package does not match the source package."
                );
            }

            // ----------------------------------
            // Detect duplicate test methods
            // ----------------------------------

            function extractTestMethodNames(code) {
                const names = [];

                const methodPattern =
                    /@(?:org\.junit\.jupiter\.api\.)?Test\b[\s\S]{0,200}?\b(?:public|protected|private)?\s*(?:static\s+)?void\s+([A-Za-z_$][\w$]*)\s*\(/g;

                let match;

                while (
                    (match = methodPattern.exec(code)) !== null
                ) {
                    names.push(match[1]);
                }

                return names;
            }

            const testMethodNames =
                extractTestMethodNames(generatedTestCode);

            const duplicateTestMethods =
                testMethodNames.filter(
                    (methodName, index) =>
                        testMethodNames.indexOf(methodName) !== index
                );

            if (duplicateTestMethods.length > 0) {
                structuralErrors.push(
                    `Duplicate test methods: ${[
                        ...new Set(duplicateTestMethods)
                    ].join(", ")}`
                );
            }

            if (testMethodNames.length === 0) {
                structuralErrors.push(
                    "No valid JUnit test methods were detected."
                );
            }

            if (structuralErrors.length > 0) {
                return res.status(422).json({
                    success: false,
                    message: "Generated tests failed structural validation.",
                    structuralErrors,
                    generatedTestCode,
                    repairAttempted: false
                });
            }

            console.log(
                `[JavTes] Generated ${testClassName} with ${testMethodNames.length} test methods.`
            );

            // ----------------------------------
            // END OF PART 4
            // Maven validation and repair follow
            // in Part 5.
            // ----------------------------------


            // ==========================================
            // MAVEN VALIDATION
            // ==========================================

            let finalValidation = await validateGeneratedTests(
                projectRoot,
                testRelativePath,
                generatedTestCode
            );

            let repairAttempted = false;
            let repairError = null;

            console.log(
                `[JavTes] Initial Maven validation: ${finalValidation.passed ? "PASSED" : "FAILED"
                }`
            );


            // ==========================================
            // ONE-TIME AI REPAIR
            // ==========================================

            if (!finalValidation.passed) {
                repairAttempted = true;

                console.log(
                    "[JavTes] Generated tests failed Maven validation. Starting one repair attempt."
                );

                const validationDiagnostics = `
MAVEN EXIT CODE:
${finalValidation.exitCode}

SUREFIRE FAILURE REPORTS:
${(finalValidation.surefireDiagnostics || "No per-test Surefire report was produced.").slice(0, MAX_REPAIR_REPORT_CHARS)}

MAVEN STANDARD OUTPUT:
${(finalValidation.output || "").slice(-6000)}

MAVEN ERROR OUTPUT:
${(finalValidation.errorOutput || "").slice(-6000)}

TIMEOUT:
${finalValidation.timedOut ? "Yes" : "No"}

OUTPUT LIMIT EXCEEDED:
${finalValidation.outputExceeded ? "Yes" : "No"}
`;


                const repairPrompt = `
You are an expert Java developer and JUnit 5 test engineer.

Your task is to FIX the supplied test class using the actual production source code and Maven validation errors.

TARGET PRODUCTION CLASS:
${className}

REQUIRED TEST CLASS:
${testClassName}

PACKAGE:
${packageName || "(default package)"}

PRODUCTION SOURCE:
${sourceCode}

CURRENT GENERATED TEST CODE:
${generatedTestCode}

MAVEN VALIDATION DIAGNOSTICS:
${validationDiagnostics}

MANDATORY REPAIR INSTRUCTIONS:

1. Return one complete, compilable Java JUnit 5 test class.

2. Preserve the exact class name:
   ${testClassName}

3. Preserve the production package:
   ${packageName || "(default package)"}

4. Include:
   import org.junit.jupiter.api.Test;
   import static org.junit.jupiter.api.Assertions.*;

5. STATIC AND INSTANCE METHODS — MANDATORY COMPILATION FIX:

   Carefully inspect the production source code and the Maven
   validation diagnostics before modifying the test class.

   For every method mentioned in a Maven compilation error:

   a. Locate its actual declaration in the production source.
   b. Determine whether it is static or non-static.
   c. Check every occurrence of that method in the current test code.
   d. Correct every invalid invocation.

   STATIC METHODS:
   Call static methods using the declaring class name.

   NON-STATIC METHODS:
   Call non-static methods through an existing object instance.
   If no suitable instance exists, create one using an actual
   accessible production constructor.

   IMPORTANT COMPILER ERROR:

   If Maven reports:
   "non-static method ... cannot be referenced from a static context"

   You MUST:
   - Identify the exact method in the error.
   - Remove the invalid class-name method invocation.
   - Call the method through a valid object instance.
   - Check every test method for the same mistake.
   - Check assertThrows lambdas and other lambda expressions.
   - Preserve the existing test scenarios and meaningful assertions.

   Example:

   Production declaration:
   public double calculateFinalPrice(double price, boolean member)

   Incorrect:
   DiscountCalculator.calculateFinalPrice(price, member)

   Correct:
   calculator.calculateFinalPrice(price, member)

   Do not change the production method to static.
   Do not invent constructors or method signatures.
   Do not return the original faulty invocation.

   SPECIFIC "CANNOT FIND SYMBOL" COMPILATION ERROR:

   If Maven reports:
   "cannot find symbol: method methodName(...)"
   "location: class ${testClassName}"

   Check whether methodName is declared in the production source.
   If it is a non-static production method, this error can mean the
   test called it without an object receiver. Replace every unqualified
   invocation with a call through a valid production-class instance.
   Do not leave calls such as methodName(...) unqualified.

   Inspect the production constructors before choosing the instance.
   If the class declares no constructors, Java supplies an implicit
   no-argument constructor unless the source or build uses constructor-
   generating annotations. If constructors are declared, use only an
   accessible constructor that is actually available.

6. CONSTRUCTORS:
   - Use only constructors available in the production source.
   - Do not invent constructor parameters.

7. EXPECTED VALUES:
   - Read the actual production implementation before changing any
     expected value.
   - For each failed test method, match the method name and its input
     values from the Surefire report to that test in the current code.
   - Trace the called production method for those exact inputs,
     following conditional order, thresholds, arithmetic order,
     rounding, and returned values.
   - Independently calculate the result from executable source code;
     do not infer behavior from method names, comments, test names,
     or assumed business rules.
   - Maven assertion diagnostics commonly say
     "expected: <X> but was: <Y>". X is the current test's expected
     value and Y is the value returned during that run. Neither value
     is automatically the correct oracle.
   - NEVER blindly copy Y ("but was") into the expected assertion.
     Decide the correct expected value only after tracing the
     production implementation for the exact test inputs.
   - Correct failed assertions while preserving their test methods,
     inputs, scenario intent, and meaningful coverage. Retain tests
     that already pass and do not weaken or delete assertions merely
     to make Maven pass.
   - Correct incorrect expected values in the original tests. Do not
     modify production source code.

8. COMPILATION:
   - Fix every compilation error reported by Maven.
   - Use correct method names, parameters, return types and imports.
   - Do not use inaccessible fields or methods.

9. TEST COVERAGE:
   - Preserve meaningful existing test scenarios.
   - Do not remove valid test methods unnecessarily.
   - Do not create duplicate test method names.
   - Avoid redundant tests.
   - Cover meaningful branches and boundary conditions.

10. ASSERTIONS:
    - Use JUnit 5 assertions.
    - Use a suitable delta for double comparisons.
    - Use assertThrows for expected exceptions.
    - Never use Java's built-in assert keyword.

11. OUTPUT:
    - Return the complete Java source code.
    - Do not use Markdown code fences.
    - Do not include explanations.
    - Do not return partial code.
    - Do not modify production code.

FINAL CHECK BEFORE RESPONDING:
- Is the Java class complete?
- Are all braces closed?
- Are all method calls valid?
- Are static and instance calls correct?
- For every failed assertion, did I trace the exact test inputs through
  the production implementation and independently derive its expected
  value instead of copying Maven's actual value?
- Did I preserve passing tests and the failed tests' original scenarios?
- Are JUnit imports present?

Return ONLY the complete repaired Java source code.
`;


                try {
                    const repairResponse = await axios.post(
                        `${ollamaBaseUrl}/api/generate`,
                        {
                            model: ollamaModel,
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
                        repairResponse.data?.response || "";

                    repairedTestCode = repairedTestCode.trim();

                    repairedTestCode = repairedTestCode
                        .replace(/^```(?:java)?\s*/i, "")
                        .replace(/\s*```$/, "")
                        .trim();

                    if (!repairedTestCode) {
                        throw new Error(
                            "The AI repair response was empty."
                        );
                    }

                    if (
                        repairedTestCode.length > MAX_SOURCE_FILE_SIZE
                    ) {
                        throw new Error(
                            "The repaired test code exceeds the 200 KB limit."
                        );
                    }

                    if (
                        !repairedTestCode.endsWith("}") ||
                        repairResponse.data?.done_reason === "length"
                    ) {
                        throw new Error(
                            "The repaired Java code appears incomplete."
                        );
                    }

                    const invocationRepair =
                        repairUnqualifiedNonStaticInvocations({
                            productionSource: sourceCode,
                            testSource: repairedTestCode,
                            compilerOutput: [
                                finalValidation.output,
                                finalValidation.errorOutput
                            ].filter(Boolean).join("\n"),
                            productionClassName: className,
                            testClassName
                        });

                    for (const detected of invocationRepair.detected) {
                        console.log(
                            `[JavTes] Detected unqualified non-static method invocation: ${detected.methodName} (${detected.callCount} call(s)).`
                        );
                    }

                    for (const verified of invocationRepair.verified) {
                        console.log(
                            `[JavTes] Verified production method declaration: ${verified.methodName}.`
                        );
                    }

                    for (const skipped of invocationRepair.skipped) {
                        console.warn(
                            `[JavTes] Skipped deterministic correction for ${skipped.methodName}: ${skipped.reason}`
                        );
                    }

                    if (invocationRepair.corrections.length > 0) {
                        repairedTestCode = invocationRepair.code;

                        for (const correction of invocationRepair.corrections) {
                            console.log(
                                `[JavTes] Applied deterministic method invocation correction: ${correction.methodName} (${correction.callCount} call(s)).`
                            );
                        }
                    }

                    // ======================================
                    // VALIDATE REPAIRED CODE STRUCTURE
                    // ======================================

                    const repairStructuralErrors = [];

                    const repairedClassPattern = new RegExp(
                        `\\bclass\\s+${testClassName}\\b`
                    );

                    if (!repairedClassPattern.test(repairedTestCode)) {
                        repairStructuralErrors.push(
                            `Expected class declaration: ${testClassName}`
                        );
                    }

                    if (
                        !/@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(
                            repairedTestCode
                        )
                    ) {
                        repairStructuralErrors.push(
                            "No JUnit 5 @Test annotation was found."
                        );
                    }

                    if (
                        !/import\s+org\.junit\.jupiter\.api\.Test\s*;/.test(
                            repairedTestCode
                        )
                    ) {
                        repairStructuralErrors.push(
                            "Missing explicit JUnit 5 Test import."
                        );
                    }

                    if (!assertionPattern.test(repairedTestCode)) {
                        repairStructuralErrors.push(
                            "No recognized JUnit assertion was found."
                        );
                    }

                    if (/\bassert\s*\(/.test(repairedTestCode)) {
                        repairStructuralErrors.push(
                            "Java assert statements are not allowed."
                        );
                    }

                    const repairedPackageMatch =
                        repairedTestCode.match(
                            /^\s*package\s+([\w.]+)\s*;/m
                        );

                    const repairedPackage = repairedPackageMatch
                        ? repairedPackageMatch[1]
                        : "";

                    if (repairedPackage !== packageName) {
                        repairStructuralErrors.push(
                            "Repaired test package does not match the production package."
                        );
                    }


                    // ======================================
                    // CHECK TEST METHOD PRESERVATION
                    // ======================================

                    const originalTestMethods =
                        extractTestMethodNames(generatedTestCode);

                    const repairedTestMethods =
                        extractTestMethodNames(repairedTestCode);

                    const removedTestMethods =
                        originalTestMethods.filter(
                            methodName =>
                                !repairedTestMethods.includes(methodName)
                        );

                    if (removedTestMethods.length > 0) {
                        repairStructuralErrors.push(
                            `Repair removed existing test methods: ${removedTestMethods.join(", ")}`
                        );
                    }

                    const duplicateRepairedMethods =
                        repairedTestMethods.filter(
                            (methodName, index) =>
                                repairedTestMethods.indexOf(methodName) !== index
                        );

                    if (duplicateRepairedMethods.length > 0) {
                        repairStructuralErrors.push(
                            `Duplicate repaired test methods: ${[
                                ...new Set(duplicateRepairedMethods)
                            ].join(", ")}`
                        );
                    }

                    if (repairedTestMethods.length === 0) {
                        repairStructuralErrors.push(
                            "No valid test methods were detected in the repaired code."
                        );
                    }


                    // ======================================
                    // RUN MAVEN ON REPAIRED CODE
                    // ======================================

                    if (repairStructuralErrors.length > 0) {
                        throw new Error(
                            "Repaired test code failed structural validation: " +
                            repairStructuralErrors.join("; ")
                        );
                    }

                    console.log(
                        `[JavTes] Repair passed structural validation with ${repairedTestMethods.length} test methods.`
                    );

                    const repairedValidation =
                        await validateGeneratedTests(
                            projectRoot,
                            testRelativePath,
                            repairedTestCode
                        );

                    finalValidation = repairedValidation;

                    if (repairedValidation.passed) {
                        generatedTestCode = repairedTestCode;

                        console.log(
                            "[JavTes] Repaired tests passed Maven validation."
                        );
                    } else {
                        repairError =
                            "Repaired test code still failed Maven validation.";

                        generatedTestCode = repairedTestCode;

                        console.error(
                            "[JavTes] Repaired tests failed Maven validation.",
                            {
                                exitCode: repairedValidation.exitCode,
                                output: (repairedValidation.output || "").slice(-12000),
                                errorOutput: (repairedValidation.errorOutput || "").slice(-12000),
                                surefireDiagnostics:
                                    repairedValidation.surefireDiagnostics
                            }
                        );
                    }

                } catch (error) {
                    repairError = error.message;

                    console.error(
                        "[JavTes] Repair attempt failed:",
                        error.message
                    );
                }
            }


            // ==========================================
            // FINAL GENERATION RESULT
            // ==========================================

            if (!finalValidation.passed) {
                return res.status(422).json({
                    success: false,
                    message: "Generated tests failed validation after one repair attempt.",
                    repairAttempted,
                    repairError,
                    generatedTestCode,
                    model: ollamaModel,
                    validation: finalValidation
                });
            }

            return res.status(200).json({
                success: true,
                message: repairAttempted
                    ? "Generated tests were repaired and passed Maven validation."
                    : "Generated tests passed Maven validation.",
                generatedTestCode,
                testClassName,
                testFilePath: testRelativePath,
                model: ollamaModel,
                repairAttempted,
                validation: finalValidation
            });

        } catch (error) {
            console.error(
                "[JavTes] Generate tests route error:",
                error
            );

            return res.status(500).json({
                success: false,
                message: "An unexpected error occurred during test generation.",
                error: error.message
            });
        }
    });


// ==========================================
// END OF PART 5
// ==========================================



// ==========================================
// SAVE GENERATED TESTS
// POST /api/projects/:id/save-tests
// ==========================================

router.post(
    "/:id/save-tests",
    async (req, res) => {
        try {
            const { id } = req.params;

            const {
                filePath,
                generatedTestCode,
                overwrite = false
            } = req.body;

            // ----------------------------------
            // Validate project ID
            // ----------------------------------

            if (!isValidObjectId(id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid project ID."
                });
            }

            // ----------------------------------
            // Validate request data
            // ----------------------------------

            if (
                typeof filePath !== "string" ||
                !filePath.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Java source file path is required."
                });
            }

            if (
                typeof generatedTestCode !== "string" ||
                !generatedTestCode.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Generated test code is required."
                });
            }

            if (
                Buffer.byteLength(generatedTestCode, "utf8") >
                MAX_SOURCE_FILE_SIZE
            ) {
                return res.status(413).json({
                    success: false,
                    message: "Generated test code exceeds the 200 KB limit."
                });
            }

            if (typeof overwrite !== "boolean") {
                return res.status(400).json({
                    success: false,
                    message: "The overwrite value must be a boolean."
                });
            }

            // ----------------------------------
            // Retrieve project
            // ----------------------------------

            const project = await Project.findById(id);

            if (!project) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            if (project.sourceType !== "uploaded") {
                return res.status(400).json({
                    success: false,
                    message: "Saving generated tests requires an uploaded Java project."
                });
            }

            const { projectRoot } = await resolveImportedProject(
                project
            );

            // ----------------------------------
            // Validate source path
            // ----------------------------------

            let normalizedSourcePath;

            try {
                normalizedSourcePath = normalizeEntryName(
                    filePath
                );
            } catch (error) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid Java source file path."
                });
            }

            if (
                !normalizedSourcePath.startsWith("src/main/java/") ||
                !normalizedSourcePath.toLowerCase().endsWith(".java")
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Select a Java source file inside src/main/java."
                });
            }

            const {
                fullPath: sourceFullPath
            } = await verifyRegularFile(
                projectRoot,
                normalizedSourcePath
            );

            const sourceCode = await fs.readFile(
                sourceFullPath,
                "utf8"
            );

            if (
                Buffer.byteLength(sourceCode, "utf8") >
                MAX_SOURCE_FILE_SIZE
            ) {
                return res.status(413).json({
                    success: false,
                    message: "Source file exceeds the 200 KB limit."
                });
            }

            // ----------------------------------
            // Identify production class
            // ----------------------------------

            const packageMatch = sourceCode.match(
                /^\s*package\s+([\w.]+)\s*;/m
            );

            const packageName = packageMatch
                ? packageMatch[1]
                : "";

            const classMatch = sourceCode.match(
                /\b(?:public\s+)?(?:abstract\s+)?(?:final\s+)?class\s+([A-Za-z_$][\w$]*)\b/
            );

            if (!classMatch) {
                return res.status(400).json({
                    success: false,
                    message: "Could not identify the production class."
                });
            }

            const className = classMatch[1];
            const expectedTestClass = `${className}Test`;

            // ----------------------------------
            // Validate generated test class
            // ----------------------------------

            const expectedClassPattern = new RegExp(
                `\\bclass\\s+${expectedTestClass}\\b`
            );

            if (!expectedClassPattern.test(generatedTestCode)) {
                return res.status(400).json({
                    success: false,
                    message: `Generated code must declare class ${expectedTestClass}.`
                });
            }

            if (
                !/@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(
                    generatedTestCode
                )
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Generated code does not contain a JUnit 5 test annotation."
                });
            }

            if (
                !/import\s+org\.junit\.jupiter\.api\.Test\s*;/.test(
                    generatedTestCode
                )
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Generated code must explicitly import JUnit 5 Test."
                });
            }

            const generatedPackageMatch =
                generatedTestCode.match(
                    /^\s*package\s+([\w.]+)\s*;/m
                );

            const generatedPackage = generatedPackageMatch
                ? generatedPackageMatch[1]
                : "";

            if (generatedPackage !== packageName) {
                return res.status(400).json({
                    success: false,
                    message: "Generated test package does not match the production package."
                });
            }

            // ----------------------------------
            // Build test destination
            // ----------------------------------

            const packagePath = packageName
                ? packageName.replace(/\./g, "/")
                : "";

            const testRelativePath = path.posix.join(
                "src/test/java",
                packagePath,
                `${expectedTestClass}.java`
            );

            const testFullPath = getSafeDestination(
                projectRoot,
                testRelativePath
            );

            // ----------------------------------
            // Check existing test file
            // ----------------------------------

            const existingStats = await fs.lstat(
                testFullPath
            ).catch(error => {
                if (error.code === "ENOENT") {
                    return null;
                }

                throw error;
            });

            if (existingStats) {
                if (
                    existingStats.isSymbolicLink() ||
                    !existingStats.isFile()
                ) {
                    return res.status(400).json({
                        success: false,
                        message: "The test destination is not a regular file."
                    });
                }

                if (!overwrite) {
                    return res.status(409).json({
                        success: false,
                        message: "A test file already exists. Set overwrite to true to replace it.",
                        testFilePath: testRelativePath,
                        overwriteRequired: true
                    });
                }
            }

            // ----------------------------------
            // Create test directory
            // ----------------------------------

            await fs.mkdir(
                path.dirname(testFullPath),
                { recursive: true }
            );

            // ----------------------------------
            // Save generated test code
            // ----------------------------------

            await fs.writeFile(
                testFullPath,
                generatedTestCode,
                {
                    encoding: "utf8",
                    flag: overwrite ? "w" : "wx"
                }
            );

            console.log(
                `[JavTes] Saved generated tests: ${testRelativePath}`
            );

            return res.status(200).json({
                success: true,
                message: "Generated tests saved successfully.",
                testFilePath: testRelativePath,
                testClassName: expectedTestClass,
                overwritten: Boolean(existingStats)
            });

        } catch (error) {
            console.error(
                "[JavTes] Save generated tests error:",
                error
            );

            if (error.code === "EEXIST") {
                return res.status(409).json({
                    success: false,
                    message: "The test file already exists."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to save generated tests.",
                error: error.message
            });
        }
    }
);


// ==========================================
// RUN MAVEN TESTS
// POST /api/projects/:id/run-tests
// ==========================================

router.post(
    "/:id/run-tests",
    async (req, res) => {
        try {
            const { id } = req.params;

            const { filePath } = req.body || {};

            // ----------------------------------
            // Validate project ID
            // ----------------------------------

            if (!isValidObjectId(id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid project ID."
                });
            }

            // ----------------------------------
            // Retrieve project
            // ----------------------------------

            const project = await Project.findById(id);

            if (!project) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            if (project.sourceType !== "uploaded") {
                return res.status(400).json({
                    success: false,
                    message: "Running Maven tests requires an uploaded Java project."
                });
            }

            const { projectRoot } = await resolveImportedProject(
                project
            );

            // ----------------------------------
            // Validate optional source path
            // ----------------------------------

            let normalizedSourcePath = null;

            if (filePath !== undefined && filePath !== null) {
                if (
                    typeof filePath !== "string" ||
                    !filePath.trim()
                ) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid source file path."
                    });
                }

                try {
                    normalizedSourcePath = normalizeEntryName(
                        filePath
                    );
                } catch (error) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid source file path."
                    });
                }

                if (
                    !normalizedSourcePath.startsWith("src/main/java/") ||
                    !normalizedSourcePath.toLowerCase().endsWith(".java")
                ) {
                    return res.status(400).json({
                        success: false,
                        message: "Coverage selection must be a Java file inside src/main/java."
                    });
                }

                await verifyRegularFile(
                    projectRoot,
                    normalizedSourcePath
                );
            }

            // ----------------------------------
            // Execute Maven test suite
            // ----------------------------------

            console.log(
                `[JavTes] Running Maven tests for project ${id}`
            );

            const testResult = await runMavenTests(
                projectRoot
            );

            // ----------------------------------
            // Retrieve JaCoCo report
            // ----------------------------------

            let coverage = null;
            let coverageWarning = null;

            const jacocoReportPath = path.join(
                projectRoot,
                "target",
                "site",
                "jacoco",
                "jacoco.xml"
            );

            try {
                const jacocoStats = await fs.stat(
                    jacocoReportPath
                );

                if (!jacocoStats.isFile()) {
                    throw new Error("JaCoCo report is not a regular file.");
                }

                const jacocoXml = await fs.readFile(
                    jacocoReportPath,
                    "utf8"
                );

                coverage = extractJacocoCoverage(
                    jacocoXml,
                    normalizedSourcePath
                );

                if (!coverage) {
                    coverageWarning =
                        "JaCoCo report could not be processed.";
                } else if (
                    normalizedSourcePath &&
                    !coverage.selectedClass
                ) {
                    coverageWarning =
                        "No coverage data was found for the selected source class.";
                }

            } catch (error) {
                coverageWarning =
                    "JaCoCo coverage report is unavailable. Ensure the project has JaCoCo configured and tests have executed successfully.";

                console.warn(
                    "[JavTes] JaCoCo report unavailable:",
                    error.message
                );
            }

            // ----------------------------------
            // Return test execution result
            // ----------------------------------

            return res.status(200).json({
                success: true,
                message: testResult.passed
                    ? "Maven tests completed successfully."
                    : "Maven tests completed with failures.",
                passed: testResult.passed,
                exitCode: testResult.exitCode,
                output: testResult.stdout,
                errorOutput: testResult.stderr,
                timedOut: testResult.timedOut,
                outputExceeded: testResult.outputExceeded,
                coverage,
                coverageWarning
            });

        } catch (error) {
            console.error(
                "[JavTes] Run Maven tests error:",
                error
            );

            return res.status(500).json({
                success: false,
                message: "Failed to execute Maven tests.",
                error: error.message
            });
        }
    }
);


// ==========================================
// END OF PART 6
// ==========================================


// ==========================================
// REFINE EXISTING TESTS
// POST /api/projects/:id/refine-tests
// ==========================================

router.post(
    "/:id/refine-tests",
    async (req, res) => {
        try {
            const { id } = req.params;
            const { filePath } = req.body || {};

            // ----------------------------------
            // Validate project ID
            // ----------------------------------

            if (!isValidObjectId(id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid project ID."
                });
            }

            if (
                typeof filePath !== "string" ||
                !filePath.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Java source file path is required."
                });
            }

            // ----------------------------------
            // Retrieve project
            // ----------------------------------

            const project = await Project.findById(id);

            if (!project) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            if (project.sourceType !== "uploaded") {
                return res.status(400).json({
                    success: false,
                    message: "Test refinement requires an uploaded Java project."
                });
            }

            const { projectRoot } = await resolveImportedProject(
                project
            );

            // ----------------------------------
            // Validate source path
            // ----------------------------------

            let normalizedSourcePath;

            try {
                normalizedSourcePath = normalizeEntryName(
                    filePath
                );
            } catch (error) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid Java source file path."
                });
            }

            if (
                !normalizedSourcePath.startsWith("src/main/java/") ||
                !normalizedSourcePath.toLowerCase().endsWith(".java")
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Select a Java source file inside src/main/java."
                });
            }

            const {
                fullPath: sourceFullPath,
                stats: sourceStats
            } = await verifyRegularFile(
                projectRoot,
                normalizedSourcePath
            );

            if (sourceStats.size > 50 * 1024) {
                return res.status(413).json({
                    success: false,
                    message: "Source file exceeds the 50 KB refinement limit."
                });
            }

            const sourceCode = await fs.readFile(
                sourceFullPath,
                "utf8"
            );

            // ----------------------------------
            // Identify production class
            // ----------------------------------

            const packageMatch = sourceCode.match(
                /^\s*package\s+([\w.]+)\s*;/m
            );

            const packageName = packageMatch
                ? packageMatch[1]
                : "";

            const classMatch = sourceCode.match(
                /\b(?:public\s+)?(?:abstract\s+)?(?:final\s+)?class\s+([A-Za-z_$][\w$]*)\b/
            );

            if (!classMatch) {
                return res.status(400).json({
                    success: false,
                    message: "Could not identify the production Java class."
                });
            }

            const className = classMatch[1];
            const testClassName = `${className}Test`;

            // ----------------------------------
            // Locate existing test file
            // ----------------------------------

            const packagePath = packageName
                ? packageName.replace(/\./g, "/")
                : "";

            const testRelativePath = path.posix.join(
                "src/test/java",
                packagePath,
                `${testClassName}.java`
            );

            const {
                fullPath: testFullPath,
                stats: testStats
            } = await verifyRegularFile(
                projectRoot,
                testRelativePath
            );

            if (testStats.size > 50 * 1024) {
                return res.status(413).json({
                    success: false,
                    message: "Existing test file exceeds the 50 KB refinement limit."
                });
            }

            const existingTestCode = await fs.readFile(
                testFullPath,
                "utf8"
            );

            if (!existingTestCode.trim()) {
                return res.status(400).json({
                    success: false,
                    message: "The existing test file is empty."
                });
            }

            // ----------------------------------
            // Ollama configuration
            // ----------------------------------

            const ollamaBaseUrl = (
                process.env.OLLAMA_BASE_URL ||
                "http://127.0.0.1:11434"
            ).replace(/\/+$/, "");

            const ollamaModel =
                process.env.OLLAMA_MODEL ||
                "qwen2.5-coder:1.5b";

            // ----------------------------------
            // Run existing Maven tests
            // ----------------------------------

            console.log(
                `[JavTes] Running existing tests before refinement: ${testClassName}`
            );

            const testResult = await runMavenTests(
                projectRoot,
                testClassName
            );

            if (!testResult.passed) {
                return res.status(422).json({
                    success: false,
                    message: "Existing tests must pass before refinement can continue.",
                    validation: {
                        passed: false,
                        exitCode: testResult.exitCode,
                        output: testResult.stdout,
                        errorOutput: testResult.stderr,
                        timedOut: testResult.timedOut
                    }
                });
            }

            // ----------------------------------
            // Read JaCoCo coverage report
            // ----------------------------------

            const jacocoReportPath = path.join(
                projectRoot,
                "target",
                "site",
                "jacoco",
                "jacoco.xml"
            );

            let jacocoXml;

            try {
                jacocoXml = await fs.readFile(
                    jacocoReportPath,
                    "utf8"
                );
            } catch (error) {
                return res.status(422).json({
                    success: false,
                    message: "JaCoCo report is unavailable. Configure JaCoCo and run the tests before refining them.",
                    error: error.message
                });
            }

            const coverage = extractJacocoCoverage(
                jacocoXml,
                normalizedSourcePath
            );

            if (!coverage || !coverage.selectedClass) {
                return res.status(422).json({
                    success: false,
                    message: "Coverage data for the selected production class could not be found."
                });
            }

            const classCoverage =
                coverage.selectedClass.counters;

            // ----------------------------------
            // Extract uncovered methods
            // ----------------------------------

            const classPattern =
                /<class\s+([^>]+)>([\s\S]*?)<\/class>/g;

            let selectedClassXml = null;
            let classMatchInReport;

            while (
                (classMatchInReport =
                    classPattern.exec(jacocoXml)) !== null
            ) {
                const attributes = parseXmlAttributes(
                    classMatchInReport[1]
                );

                const reportClassName = (
                    attributes.name || ""
                ).split("/").pop();

                if (reportClassName === className) {
                    selectedClassXml = classMatchInReport[2];
                    break;
                }
            }

            const uncoveredMethods = [];
            const uncoveredLines = [];

            if (selectedClassXml) {
                const methodPattern =
                    /<method\s+([^>]+)>([\s\S]*?)<\/method>/g;

                let methodMatch;

                while (
                    (methodMatch =
                        methodPattern.exec(selectedClassXml)) !== null
                ) {
                    const methodAttributes = parseXmlAttributes(
                        methodMatch[1]
                    );

                    const methodName =
                        methodAttributes.name || "";

                    const methodDescriptor =
                        methodAttributes.desc || "";

                    const methodCounters = {};

                    const methodCounterPattern =
                        /<counter\s+([^>]+?)\/>/g;

                    let methodCounterMatch;

                    while (
                        (methodCounterMatch =
                            methodCounterPattern.exec(methodMatch[2])) !== null
                    ) {
                        const attributes = parseXmlAttributes(
                            methodCounterMatch[1]
                        );

                        const counterType = (
                            attributes.type || ""
                        ).toLowerCase();

                        methodCounters[counterType] =
                            createCoverageMetric(
                                attributes.covered,
                                attributes.missed
                            );
                    }

                    const lineMetric =
                        methodCounters.line || null;

                    const instructionMetric =
                        methodCounters.instruction || null;

                    const hasUncoveredLines =
                        lineMetric && lineMetric.missed > 0;

                    const hasUncoveredInstructions =
                        instructionMetric &&
                        instructionMetric.missed > 0;

                    if (
                        hasUncoveredLines ||
                        hasUncoveredInstructions
                    ) {
                        uncoveredMethods.push({
                            name: methodName,
                            descriptor: methodDescriptor,
                            lines: lineMetric,
                            instructions: instructionMetric
                        });
                    }
                }

                // ----------------------------------
                // Extract uncovered source lines
                // ----------------------------------

                const sourceFileName = path.basename(
                    normalizedSourcePath
                );

                const sourceFilePattern = new RegExp(
                    `<sourcefile\\\\s+name="${sourceFileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>([\\\\s\\\\S]*?)<\\\\/sourcefile>`
                );

                const sourceFileMatch =
                    selectedClassXml.match(sourceFilePattern);

                if (sourceFileMatch) {
                    const linePattern =
                        /<line\s+([^>]+?)\/>/g;

                    let lineMatch;

                    while (
                        (lineMatch =
                            linePattern.exec(sourceFileMatch[1])) !== null
                    ) {
                        const attributes = parseXmlAttributes(
                            lineMatch[1]
                        );

                        const missedInstructions = Number(
                            attributes.mi || 0
                        );

                        const missedBranches = Number(
                            attributes.mb || 0
                        );

                        if (
                            missedInstructions > 0 ||
                            missedBranches > 0
                        ) {
                            uncoveredLines.push({
                                line: Number(attributes.nr),
                                missedInstructions,
                                missedBranches
                            });
                        }
                    }
                }
            }

            // ----------------------------------
            // Check whether refinement is needed
            // ----------------------------------

            const hasUncoveredMethods =
                uncoveredMethods.length > 0;

            const hasUncoveredLines =
                uncoveredLines.length > 0;

            if (
                !hasUncoveredMethods &&
                !hasUncoveredLines
            ) {
                return res.status(200).json({
                    success: true,
                    message: "No uncovered methods or lines were identified. No refinement is necessary.",
                    refinementNeeded: false,
                    coverage,
                    uncoveredMethods,
                    uncoveredLines,
                    existingTestCode
                });
            }

            // ----------------------------------
            // Prepare refinement context
            // ----------------------------------

            const refinementContext = `
PRODUCTION CLASS:
${className}

PRODUCTION PACKAGE:
${packageName || "(default package)"}

SOURCE FILE:
${normalizedSourcePath}

CURRENT COVERAGE:
${JSON.stringify(classCoverage, null, 2)}

UNCOVERED METHODS:
${JSON.stringify(uncoveredMethods, null, 2)}

UNCOVERED SOURCE LINES:
${JSON.stringify(uncoveredLines, null, 2)}

PRODUCTION SOURCE CODE:
${sourceCode}

EXISTING TEST CODE:
${existingTestCode}
`;

            // ==================================
            // STAGE 1: GENERATE REFINEMENT PLAN
            // ==================================

            const planningPrompt = `
You are a Java software testing engineer.

Analyze the supplied production source code, existing JUnit 5 tests, and JaCoCo coverage information.

Your task is to create a concise, technically accurate test refinement plan.

${refinementContext}

REQUIREMENTS:

1. Focus on uncovered production methods and source lines.
2. Identify meaningful input conditions and execution paths.
3. Consider boundary values and conditional branches.
4. Do not invent methods or parameters.
5. Do not propose tests for code that cannot be reached through the public API unless it is legitimately testable.
6. Preserve existing passing test methods.
7. Avoid redundant test cases.
8. Do not claim that a test will cover a line without a clear reason.
9. Do not invent coverage percentages.
10. Provide a practical plan suitable for JUnit 5.

OUTPUT FORMAT:

REFINEMENT PLAN:

1. ...
2. ...
3. ...

EXPECTED COVERAGE IMPROVEMENTS:

- ...
`;

            const planningResponse = await axios.post(
                `${ollamaBaseUrl}/api/generate`,
                {
                    model: ollamaModel,
                    prompt: planningPrompt,
                    stream: false,
                    options: {
                        temperature: 0,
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

            const refinementPlan = (
                planningResponse.data?.response || ""
            ).trim();

            if (
                !refinementPlan ||
                planningResponse.data?.done_reason === "length"
            ) {
                return res.status(422).json({
                    success: false,
                    message: "The AI model returned an incomplete refinement plan."
                });
            }

            // ==================================
            // STAGE 2: REVIEW REFINEMENT PLAN
            // ==================================

            const reviewPrompt = `
You are reviewing a proposed Java JUnit 5 test refinement plan.

Review the plan against the actual production source, existing tests, and JaCoCo information.

${refinementContext}

PROPOSED REFINEMENT PLAN:
${refinementPlan}

REVIEW REQUIREMENTS:

1. Check that proposed method calls exist.
2. Check that proposed parameters match actual method signatures.
3. Check that expected results are consistent with the production implementation.
4. Check that the plan targets uncovered methods or lines.
5. Check that existing passing tests are preserved.
6. Reject invented methods, parameters, or fields.
7. Reject redundant or meaningless tests.
8. Reject unsupported claims about coverage.

If the plan is technically reasonable, return exactly:

STATUS: PASS

REASON: [Brief explanation]

If the plan has important technical problems, return exactly:

STATUS: FAIL

REASON: [Brief explanation]

Do not generate Java code.
`;

            const reviewResponse = await axios.post(
                `${ollamaBaseUrl}/api/generate`,
                {
                    model: ollamaModel,
                    prompt: reviewPrompt,
                    stream: false,
                    options: {
                        temperature: 0,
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

            const planReview = (
                reviewResponse.data?.response || ""
            ).trim();

            if (
                !/^STATUS:\s*PASS\b/im.test(planReview) ||
                /^STATUS:\s*FAIL\b/im.test(planReview)
            ) {
                return res.status(422).json({
                    success: false,
                    message: "The refinement plan did not pass the AI review.",
                    refinementPlan,
                    planReview
                });
            }

            // ==================================
            // STAGE 3: GENERATE REFINED TESTS
            // ==================================

            const refinementGenerationPrompt = `
You are an experienced Java JUnit 5 test engineer.

Generate an improved complete test class using the approved refinement plan.

${refinementContext}

APPROVED REFINEMENT PLAN:
${refinementPlan}

PLAN REVIEW:
${planReview}

STRICT REQUIREMENTS:

1. Return a complete Java class named ${testClassName}.
2. Preserve the original package declaration exactly.
3. Use JUnit 5.
4. Include:
   import org.junit.jupiter.api.Test;
   import static org.junit.jupiter.api.Assertions.*;

5. Preserve every existing test method name.
6. Preserve the purpose and meaningful assertions of existing tests.
7. Add useful tests for uncovered methods, branches and lines.
8. Do not remove existing passing tests.
9. Do not invent production methods, fields or constructors.
10. Use actual method signatures from the production source.

11. STATIC AND NON-STATIC METHOD INVOCATION:
    - Inspect each actual production method declaration.
    - If the method is static, call it using the class name.
    - If the method is non-static, create an instance using an
      existing accessible constructor and call it through that instance.
    - Never call a non-static method using the class name.
    - Apply this rule to all assertions and assertThrows lambdas.

12. Calculate expected values independently.
13. Do not call the production method to calculate its own expected result.
14. Use meaningful JUnit assertions.
15. Use a suitable delta for double comparisons.
16. Avoid duplicate test method names.
17. Do not use Java's built-in assert keyword.
18. Do not modify production code.
19. Do not include explanations or Markdown fences.
20. Return only complete Java source code.

FINAL CHECK:
- All original test method names are preserved.
- Existing passing test scenarios are retained.
- All method calls match their actual static/non-static declarations.
- All constructors exist and are accessible.
- Expected values are independently calculated.
- The Java class is complete and syntactically valid.
EXPECTED CLASS:
${testClassName}
`;

            const refinementResponse = await axios.post(
                `${ollamaBaseUrl}/api/generate`,
                {
                    model: ollamaModel,
                    prompt: refinementGenerationPrompt,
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

            let refinedTestCode = (
                refinementResponse.data?.response || ""
            ).trim();

            refinedTestCode = refinedTestCode
                .replace(/^```(?:java)?\s*/i, "")
                .replace(/\s*```$/, "")
                .trim();

            // ----------------------------------
            // Validate refinement output
            // ----------------------------------

            const refinementErrors = [];

            if (!refinedTestCode) {
                refinementErrors.push(
                    "The AI model returned empty refined test code."
                );
            }

            if (
                refinedTestCode &&
                (
                    !refinedTestCode.endsWith("}") ||
                    refinementResponse.data?.done_reason === "length"
                )
            ) {
                refinementErrors.push(
                    "The refined test code appears incomplete."
                );
            }

            const refinedClassPattern = new RegExp(
                `\\bclass\\s+${testClassName}\\b`
            );

            if (
                refinedTestCode &&
                !refinedClassPattern.test(refinedTestCode)
            ) {
                refinementErrors.push(
                    `Expected test class declaration: ${testClassName}`
                );
            }

            if (
                refinedTestCode &&
                !/import\s+org\.junit\.jupiter\.api\.Test\s*;/.test(
                    refinedTestCode
                )
            ) {
                refinementErrors.push(
                    "Missing explicit JUnit 5 Test import."
                );
            }

            if (
                refinedTestCode &&
                !/@(?:org\.junit\.jupiter\.api\.)?Test\b/.test(
                    refinedTestCode
                )
            ) {
                refinementErrors.push(
                    "No JUnit 5 test annotation was found."
                );
            }

            if (
                refinedTestCode &&
                !assertionPattern.test(refinedTestCode)
            ) {
                refinementErrors.push(
                    "No recognized JUnit assertion was found."
                );
            }

            const refinedPackageMatch =
                refinedTestCode.match(
                    /^\s*package\s+([\w.]+)\s*;/m
                );

            const refinedPackage = refinedPackageMatch
                ? refinedPackageMatch[1]
                : "";

            if (
                refinedTestCode &&
                refinedPackage !== packageName
            ) {
                refinementErrors.push(
                    "Refined test package does not match the production package."
                );
            }

            if (
                refinedTestCode &&
                /\bassert\s*\(/.test(refinedTestCode)
            ) {
                refinementErrors.push(
                    "Java assert statements are not allowed."
                );
            }

            // ----------------------------------
            // Verify existing test methods remain
            // ----------------------------------

            const originalTestMethodPattern =
                /@(?:org\.junit\.jupiter\.api\.)?Test\b[\s\S]{0,200}?\b(?:public|protected|private)?\s*(?:static\s+)?void\s+([A-Za-z_$][\w$]*)\s*\(/g;

            const originalTestMethodNames = [
                ...new Set(
                    [...existingTestCode.matchAll(
                        originalTestMethodPattern
                    )].map(match => match[1])
                )
            ];

            const refinedTestMethodPattern =
                /@(?:org\.junit\.jupiter\.api\.)?Test\b[\s\S]{0,200}?\b(?:public|protected|private)?\s*(?:static\s+)?void\s+([A-Za-z_$][\w$]*)\s*\(/g;

            const refinedTestMethodNames = [
                ...new Set(
                    [...refinedTestCode.matchAll(
                        refinedTestMethodPattern
                    )].map(match => match[1])
                )
            ];

            const removedMethods =
                originalTestMethodNames.filter(
                    methodName =>
                        !refinedTestMethodNames.includes(methodName)
                );

            if (removedMethods.length > 0) {
                refinementErrors.push(
                    `Refinement removed existing test methods: ${removedMethods.join(", ")}`
                );
            }

            const duplicateRefinedMethods =
                [...refinedTestCode.matchAll(
                    refinedTestMethodPattern
                )].map(match => match[1]).filter(
                    (methodName, index, allMethods) =>
                        allMethods.indexOf(methodName) !== index
                );

            if (duplicateRefinedMethods.length > 0) {
                refinementErrors.push(
                    `Duplicate refined test methods: ${[
                        ...new Set(duplicateRefinedMethods)
                    ].join(", ")}`
                );
            }

            if (refinedTestMethodNames.length === 0) {
                refinementErrors.push(
                    "No valid test methods were detected."
                );
            }

            if (refinementErrors.length > 0) {
                return res.status(422).json({
                    success: false,
                    message: "Refined tests failed structural validation.",
                    refinementErrors,
                    refinementPlan,
                    planReview,
                    refinedTestCode
                });
            }

            // ----------------------------------
            // Return refinement preview
            // ----------------------------------

            return res.status(200).json({
                success: true,
                message: "Refined test code generated successfully. Review it before saving.",
                refinementNeeded: true,
                testClassName,
                testFilePath: testRelativePath,
                refinedTestCode,
                originalTestCode: existingTestCode,
                refinementPlan,
                planReview,
                coverage,
                uncoveredMethods,
                uncoveredLines,
                validation: {
                    passed: true,
                    message: "Existing tests passed before refinement. The refined preview has passed structural validation but has not yet been Maven-tested."
                },
                saved: false
            });

        } catch (error) {
            console.error(
                "[JavTes] Refine tests error:",
                error
            );

            return res.status(500).json({
                success: false,
                message: "Failed to refine existing tests.",
                error: error.message
            });
        }
    }
);


// ==========================================
// END OF PART 7
// ==========================================


// ==========================================
// GET SINGLE PROJECT
// GET /api/projects/:id
// ==========================================

router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid project ID."
            });
        }

        const project = await Project.findById(id);

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        return res.status(200).json({
            success: true,
            project
        });

    } catch (error) {
        console.error(
            "[JavTes] Get single project error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve project.",
            error: error.message
        });
    }
});


// ==========================================
// EXPORT ROUTER
// ==========================================

export default router;
