
import mongoose from "mongoose";

const projectSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100
        },

        description: {
            type: String,
            default: "",
            maxlength: 500
        },

        language: {
            type: String,
            enum: ["Java"],
            default: "Java"
        },

        projectType: {
            type: String,
            enum: ["Maven"],
            default: "Maven"
        },

        status: {
            type: String,
            enum: ["active", "archived"],
            default: "active"
        },

        sourceType: {
            type: String,
            enum: ["created", "uploaded"],
            default: "created"
        },

        originalFilename: {
            type: String,
            default: null
        },

        workspacePath: {
            type: String,
            default: null
        },

        projectRoot: {
            type: String,
            default: "."
        },

        sourceFileCount: {
            type: Number,
            default: 0
        }
    },
    {
        timestamps: true
    }
);

const Project = mongoose.model("Project", projectSchema);

export default Project;
