
import { RiJavaFill } from "react-icons/ri";
import {
    FiCode,
    FiPlayCircle,
    FiBarChart2,
    FiArrowRight,
    FiUploadCloud,
    FiCheckCircle
} from "react-icons/fi";

import backgroundImage from "../assets/images/bg.jpeg";

function Landing({ onGetStarted }) {
    const features = [
        {
            icon: <FiCode />,
            title: "AI Test Generation",
            description:
                "Generate Java unit tests automatically with AI assistance and JUnit 5."
        },
        {
            icon: <FiPlayCircle />,
            title: "Automated Test Execution",
            description:
                "Execute generated tests using Maven and inspect the results."
        },
        {
            icon: <FiBarChart2 />,
            title: "Code Coverage Analysis",
            description:
                "Evaluate instruction, branch, and line coverage using JaCoCo."
        }
    ];

    const steps = [
        {
            number: "01",
            title: "Import Your Project",
            description:
                "Upload an existing Java Maven project as a ZIP archive."
        },
        {
            number: "02",
            title: "Generate Test Cases",
            description:
                "Let the AI analyze your Java source code and generate JUnit tests."
        },
        {
            number: "03",
            title: "Run and Validate",
            description:
                "Execute generated test cases and check whether they pass."
        },
        {
            number: "04",
            title: "Analyze Coverage",
            description:
                "Review coverage reports and understand how thoroughly your code is tested."
        }
    ];

    return (
        <div className="min-h-screen bg-[#1D232A] text-[#F8FAFC]">

            {/* Navigation */}
            <nav className="navbar px-6 md:px-12 bg-[#1D232A]/95 border-b border-white/10">
                <div className="flex-1">
                    <div className="flex items-center gap-2">
                        <RiJavaFill className="text-3xl text-orange-400" />
                        <span className="text-2xl font-bold">JavTes</span>
                    </div>
                </div>

                <div className="hidden md:flex items-center gap-8">
                    <a href="#home" className="text-[#CBD5E1] hover:text-white">
                        Home
                    </a>
                    <a href="#features" className="text-[#CBD5E1] hover:text-white">
                        Features
                    </a>
                    <a href="#workflow" className="text-[#CBD5E1] hover:text-white">
                        How It Works
                    </a>
                </div>

                <div className="flex-none ml-4">
                    <button
                        onClick={onGetStarted}
                        className="btn btn-primary"
                    >
                        Get Started <FiArrowRight />
                    </button>
                </div>
            </nav>

            {/* Hero */}
            <section
                id="home"
                className="relative min-h-[580px] flex items-center"
                style={{
                    backgroundImage: `linear-gradient(90deg, rgba(15,18,28,0.96), rgba(15,18,28,0.72), rgba(15,18,28,0.45)), url(${backgroundImage})`,
                    backgroundSize: "cover",
                    backgroundPosition: "center"
                }}
            >
                <div className="max-w-7xl mx-auto w-full px-6 md:px-12 py-24">
                    <div className="max-w-3xl">

                        <div className="badge badge-primary badge-outline mb-6 p-4">
                            AI-ASSISTED JAVA TESTING PLATFORM
                        </div>


                        <div className="aura text-[#781c8f]">
                            <div className="card  text-base-content">
                                <div className="card-body">
                                    <h1 className="text-4xl md:text-6xl font-bold leading-tight ">
                                        Make Java Testing
                                        <span className="text-violet-400">
                                            {" "}Smarter and Easier.
                                        </span>
                                    </h1>
                                </div>
                            </div>
                        </div>






                        <p className="text-lg md:text-xl text-[#CBD5E1] mt-6 leading-relaxed max-w-2xl">
                            JavTes helps developers generate, execute,
                            and evaluate Java unit tests using AI.
                            Simplify your testing workflow and gain
                            insights into your code coverage.
                        </p>

                        <div className="flex flex-wrap gap-4 mt-9">
                            <button
                                onClick={onGetStarted}
                                className="btn btn-primary btn-lg"
                            >
                                Get Started <FiArrowRight />
                            </button>

                            <a
                                href="#features"
                                className="btn btn-outline btn-lg text-white border-white/30 hover:bg-white/10"
                            >
                                Explore Features
                            </a>
                        </div>

                        <div className="flex flex-wrap gap-6 mt-10 text-sm text-[#CBD5E1]">


                            <div className="aura text-[#1b8034]">
                                <div className="card   text-base-content">
                                    <div className="card-body">
                                        <span className="flex items-center gap-2 text-2xl ">
                                            <FiCheckCircle className="text-green-400" />
                                            JUnit 5
                                        </span>
                                    </div>
                                </div>
                            </div>
                            <div className="aura text-[#1b8034]">
                                <div className="card   text-base-content">
                                    <div className="card-body">
                                        <span className="flex items-center gap-2 text-2xl">
                                            <FiCheckCircle className="text-green-400" />
                                            JaCoCo
                                        </span>
                                    </div>
                                </div>
                            </div>
                            <div className="aura text-[#1b8034]">
                                <div className="card   text-base-content">
                                    <div className="card-body">
                                        <span className="flex items-center gap-2 text-2xl">
                                            <FiCheckCircle className="text-green-400" />
                                            Maven
                                        </span>
                                    </div>
                                </div>
                            </div>






                        </div>
                    </div>
                </div>
            </section>

            {/* Features */}
            <section id="features" className="max-w-7xl mx-auto px-6 md:px-12 py-24">
                <div className="text-center max-w-2xl mx-auto mb-14">
                    <p className="text-violet-400 font-semibold uppercase tracking-wider text-sm">
                        Core Features
                    </p>

                    <h2 className="text-3xl md:text-4xl font-bold mt-3">
                        Everything You Need for Java Testing
                    </h2>

                    <p className="text-[#AEBBCB] mt-4">
                        A streamlined workflow for generating,
                        executing, and evaluating Java unit tests.
                    </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {features.map((feature) => (
                        <div
                            key={feature.title}
                            className="card bg-[#252B36] border border-white/10 shadow-xl"
                        >
                            <div className="card-body p-8">
                                <div className="text-3xl text-violet-400 mb-3">
                                    {feature.icon}
                                </div>

                                <h3 className="card-title text-xl text-white">
                                    {feature.title}
                                </h3>

                                <p className="text-[#CBD5E1] leading-relaxed">
                                    {feature.description}
                                </p>
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            {/* Workflow */}
            <section
                id="workflow"
                className="bg-[#252B36] border-y border-white/5"
            >
                <div className="max-w-7xl mx-auto px-6 md:px-12 py-24">

                    <div className="text-center mb-14">
                        <p className="text-violet-400 font-semibold uppercase tracking-wider text-sm">
                            Simple Workflow
                        </p>

                        <h2 className="text-3xl md:text-4xl font-bold mt-3">
                            How JavTes Works
                        </h2>

                        <p className="text-[#CBD5E1] mt-4">
                            Four steps from your Java source code to
                            measurable testing results.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                        {steps.map((step) => (
                            <div
                                key={step.number}
                                className="bg-[#1D232A] rounded-xl p-7 border border-white/10"
                            >
                                <span className="text-3xl font-bold text-violet-400">
                                    {step.number}
                                </span>

                                <h3 className="text-lg font-bold mt-5">
                                    {step.title}
                                </h3>

                                <p className="text-[#CBD5E1] text-sm leading-relaxed mt-3">
                                    {step.description}
                                </p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Call to Action */}
            <section className="max-w-5xl mx-auto px-6 py-24 text-center">
                <FiUploadCloud className="text-5xl text-violet-400 mx-auto mb-5" />

                <h2 className="text-3xl md:text-4xl font-bold">
                    Start Testing Your Java Projects
                </h2>

                <p className="text-[#CBD5E1] mt-5 max-w-2xl mx-auto">
                    Bring your Maven project into JavTes and
                    explore AI-assisted Java test generation.
                </p>

                <button
                    onClick={onGetStarted}
                    className="btn btn-primary btn-lg mt-8"
                >
                    Enter JavTes <FiArrowRight />
                </button>
            </section>

            {/* Footer */}
            <footer className="border-t border-white/10 px-6 py-8 text-center">
                <p className="font-bold text-lg">JavTes</p>
                <p className="text-sm text-[#94A3B8] mt-2">
                    AI-Assisted Java Testing Platform
                </p>
                <p className="text-xs text-[#64748B] mt-4">
                    © 2026 JavTes. All rights reserved.
                </p>
            </footer>
        </div>
    );
}

export default Landing;
