
import {
    FiArrowLeft,
    FiFolder,
    FiCode
} from "react-icons/fi";

import ProjectExplorer from "../components/ProjectExplorer";

function ProjectDetails({ project, onClose }) {

    if (!project) {
        return (
            <div className="bg-[#252B36] rounded-xl p-8 text-center text-[#F8FAFC]">
                <FiFolder className="text-4xl mx-auto text-[#94A3B8] mb-4" />

                <h2 className="text-xl font-bold">
                    No Project Selected
                </h2>

                <button
                    onClick={onClose}
                    className="btn btn-primary btn-sm mt-5"
                >
                    Back to Projects
                </button>
            </div>
        );
    }

    return (
        <div className="space-y-6 text-[#F8FAFC]">

            {/* Project Header */}
            <section className="bg-[#252B36] border border-white/10 rounded-xl p-6">

                <button
                    onClick={onClose}
                    className="btn btn-ghost btn-sm text-[#CBD5E1] mb-5"
                >
                    <FiArrowLeft />
                    Back
                </button>

                <div className="flex flex-wrap justify-between items-start gap-5">

                    <div>
                        <div className="flex items-center gap-3">
                            <FiCode className="text-3xl text-orange-400" />

                            <h2 className="text-2xl font-bold">
                                {project.name}
                            </h2>
                        </div>

                        <p className="text-[#CBD5E1] mt-3">
                            {project.description ||
                                "No project description provided."}
                        </p>
                    </div>

                    <span className="badge badge-success badge-lg">
                        {project.status}
                    </span>
                </div>

                <div className="flex flex-wrap gap-3 mt-6">
                    <span className="badge badge-outline">
                        {project.language}
                    </span>

                    <span className="badge badge-outline">
                        {project.projectType}
                    </span>

                    <span className="badge badge-outline">
                        {project.sourceFileCount || 0} Java Files
                    </span>
                </div>
            </section>

            {/* Existing Project Explorer */}
            <section>
                <ProjectExplorer
                    project={project}
                    onClose={onClose}
                />
            </section>

        </div>
    );
}

export default ProjectDetails;
