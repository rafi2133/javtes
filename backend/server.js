
import express from "express";
import cors from "cors";
import axios from "axios";
import mongoose from "mongoose";
import "dotenv/config";
import projectRoutes from "./routes/projectRoutes.js";

const app = express();

const PORT = process.env.PORT || 5000;
const OLLAMA_URL = process.env.OLLAMA_BASE_URL;

// Middleware
app.use(
    cors({
        origin: "http://localhost:5173"
    })
);

app.use(express.json());
app.use("/api/projects", projectRoutes);

// 1. Backend health check
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "JavTes backend is running!",
        database:
            mongoose.connection.readyState === 1
                ? "Connected"
                : "Disconnected"
    });
});

// 2. Check Ollama connection
app.get("/api/ai/models", async (req, res) => {
    try {
        const response = await axios.get(
            `${OLLAMA_URL}/api/tags`,
            { timeout: 10000 }
        );

        res.json({
            success: true,
            models: response.data.models
        });

    } catch (error) {
        console.error("Ollama connection error:", error.message);

        res.status(503).json({
            success: false,
            message: "Unable to connect to Ollama."
        });
    }
});

// 3. Start server and connect MongoDB
const startServer = async () => {
    try {
        if (!process.env.MONGO_URI) {
            throw new Error("MONGO_URI is missing from backend/.env");
        }

        await mongoose.connect(process.env.MONGO_URI, {
            dbName: "javtes",
            serverSelectionTimeoutMS: 10000
        });

        console.log("MongoDB Atlas connected successfully!");

        app.listen(PORT, () => {
            console.log(`JavTes backend running on port ${PORT}`);
        });

    } catch (error) {
        console.error("Server startup failed:", error.message);
        process.exit(1);
    }
};

startServer();
