
import { useState } from "react";
import {
    FiFolder,
    FiUploadCloud,
    FiPlus,
    FiCode
} from "react-icons/fi";

function Projects({
    projects = [],
    loading,
    onCreateProject,
    onImportProject,
    onOpenProject
}) {
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");

    const [zipFile, setZipFile] = useState(null);
    const [importName, setImportName] = useState("");
    const [importDescription, setImportDescription] = useState("");

    const [submitting, setSubmitting] = useState(false);
    const [importing, setImporting] = useState(false);

    const handleCreate = async (e) => {
        e.preventDefault();

        setSubmitting(true);

        try {
            const success = await onCreateProject({
                name,
                description
            });

            if (success) {
                setName("");
                setDescription("");
            }
        } finally {
            setSubmitting(false);
        }
    };

    const handleImport = async (e) => {
        e.preventDefault();

        if (!zipFile) return;

        const formData = new FormData();

        formData.append("projectZip", zipFile);
        formData.append("name", importName);
        formData.append("description", importDescription);

        setImporting(true);

        try {
            const success = await onImportProject(formData);

            if (success) {
                setZipFile(null);
                setImportName("");
                setImportDescription("");
                e.target.reset();
            }
        } finally {
            setImporting(false);
        }
    };

    return (
        <div className="space-y-8 text-[#F8FAFC]">

            {/* Header */}
            <section>
                <h2 className="text-3xl font-bold">
                    Project Management
                </h2>

                <p className="text-[#192c44] mt-2">
                    Create, import, and organize your Java projects.
                </p>
            </section>

            {/* Forms */}
            <section className="">

                {/* Create Project */}
                {/* <div className="bg-[#252B36] border border-white/10 rounded-xl p-6">

                    <div className="flex items-center gap-3 mb-5">
                        <div className="p-3 rounded-lg bg-violet-500/10 text-violet-400">
                            <FiPlus className="text-xl" />
                        </div>

                        <div>
                            <h3 className="text-xl font-bold">
                                Create New Project
                            </h3>

                            <p className="text-sm text-[#94A3B8]">
                                Register a Java project.
                            </p>
                        </div>
                    </div>

                    <form onSubmit={handleCreate} className="space-y-4">

                        <div>
                            <label className="label text-[#CBD5E1]">
                                Project Name
                            </label>

                            <input
                                type="text"
                                className="input input-bordered w-full bg-[#1D232A] text-white border-white/20"
                                placeholder="Enter project name"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                required
                            />
                        </div>

                        <div>
                            <label className="label text-[#CBD5E1]">
                                Description
                            </label>

                            <textarea
                                className="textarea textarea-bordered w-full bg-[#1D232A] text-white border-white/20"
                                placeholder="Describe your project"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                            />
                        </div>

                        <button
                            type="submit"
                            className="btn btn-primary w-full"
                            disabled={submitting}
                        >
                            {submitting ? "Creating..." : "Create Project"}
                        </button>
                    </form>
                </div> */}

                {/* Import Project */}
                <div className="bg-[#252B36] border border-white/10 rounded-xl p-6">

                    <div className="flex items-center gap-3 mb-5">
                        <div className="p-3 rounded-lg bg-blue-500/10 text-blue-400">
                            <FiUploadCloud className="text-xl" />
                        </div>

                        <div>
                            <h3 className="text-xl font-bold">
                                Import Maven Project
                            </h3>

                            <p className="text-sm text-[#94A3B8]">
                                Upload an existing Java project.
                            </p>
                        </div>
                    </div>

                    <form onSubmit={handleImport} className="space-y-4">

                        <div>
                            <label className="label text-[#CBD5E1]">
                                Project ZIP File
                            </label>

                            <input
                                type="file"
                                className="file-input   file-input-bordered w-full bg-[#28384b] text-white border-white/20"
                                accept=".zip,application/zip"
                                onChange={(e) =>
                                    setZipFile(e.target.files[0] || null)
                                }
                                required
                            />
                        </div>

                        <div>
                            <label className="label text-[#CBD5E1]">
                                Project Name
                            </label>

                            <input
                                type="text"
                                className="input input-bordered w-full bg-[#1D232A] text-white border-white/20"
                                placeholder="Enter project name"
                                value={importName}
                                onChange={(e) => setImportName(e.target.value)}
                                required
                            />
                        </div>

                        <div>
                            <label className="label text-[#CBD5E1]">
                                Description
                            </label>

                            <textarea
                                className="textarea textarea-bordered w-full bg-[#1D232A] text-white border-white/20"
                                placeholder="Describe your project"
                                value={importDescription}
                                onChange={(e) =>
                                    setImportDescription(e.target.value)
                                }
                            />
                        </div>

                        <button
                            type="submit"
                            className="btn btn-secondary w-full"
                            disabled={importing || !zipFile}
                        >
                            {importing ? "Importing..." : "Import Maven Project"}
                        </button>
                    </form>

                    <p className="text-xs text-[#94A3B8] mt-4">
                        ZIP archive only · Maximum size: 20 MB
                    </p>
                </div>
            </section>

            {/* Project List */}
            <section className="bg-[#252B36] border border-white/10 rounded-xl p-6">

                <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
                    <div>
                        <h3 className="text-xl font-bold">
                            Your Projects
                        </h3>

                        <p className="text-sm text-[#94A3B8] mt-1">
                            All registered projects in your workspace.
                        </p>
                    </div>

                    <span className="badge badge-primary badge-lg">
                        {projects.length} Projects
                    </span>
                </div>

                {loading ? (
                    <div className="text-center py-10 text-[#CBD5E1]">
                        Loading projects...
                    </div>
                ) : projects.length === 0 ? (
                    <div className="text-center py-12">
                        <FiFolder className="text-5xl text-[#64748B] mx-auto mb-4" />

                        <h4 className="font-bold text-lg">
                            No Projects Yet
                        </h4>

                        <p className="text-[#94A3B8] mt-2">
                            Create a project or import an existing Maven project.
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                        {projects.map((project) => (
                            <article
                                key={project._id}
                                className="bg-[#1D232A] border border-white/10 rounded-xl p-5 hover:border-violet-500/50 transition"
                            >
                                <div className="flex items-start justify-between">
                                    <FiCode className="text-2xl text-orange-400" />

                                    <span className="badge badge-success badge-outline">
                                        {project.status}
                                    </span>
                                </div>

                                <h4 className="text-lg font-bold mt-4">
                                    {project.name}
                                </h4>

                                <p className="text-sm text-[#CBD5E1] mt-2 min-h-10">
                                    {project.description ||
                                        "No description provided."}
                                </p>

                                <div className="flex flex-wrap gap-2 mt-4">
                                    <span className="badge badge-outline">
                                        {project.language}
                                    </span>

                                    <span className="badge badge-outline">
                                        {project.projectType}
                                    </span>
                                </div>

                                {project.sourceType === "uploaded" && (
                                    <>
                                        <p className="text-xs text-[#94A3B8] mt-4">
                                            {project.sourceFileCount} Java files
                                        </p>

                                        <button
                                            className="btn btn-primary btn-sm w-full mt-4"
                                            onClick={() => onOpenProject(project)}
                                        >
                                            Open Project
                                        </button>
                                    </>
                                )}
                            </article>
                        ))}
                    </div>
                )}
            </section>
        </div>
    );
}

export default Projects;
