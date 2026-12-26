
import { FiBell } from "react-icons/fi";

function Navbar({ title, subtitle }) {
    return (
        <header className="navbar bg-[#252B36] border-b border-white/10 px-5 md:px-8 min-h-20">

            <div className="flex-1 min-w-0">
                <div>
                    <h2 className="text-xl font-bold text-[#F8FAFC]">
                        {title}
                    </h2>

                    <p className="text-sm text-[#94A3B8]">
                        {subtitle}
                    </p>
                </div>
            </div>

            <div className="flex-none flex items-center gap-4">

                <div className="tooltip tooltip-bottom" data-tip="Notifications">
                    <button
                        type="button"
                        className="btn btn-ghost btn-circle text-[#CBD5E1]"
                        aria-label="Notifications"
                    >
                        <FiBell className="text-xl" />
                    </button>
                </div>

                <div className="avatar placeholder">
                    <div className="bg-violet-500/20 text-violet-300 rounded-full w-10 h-10">
                        <span className="font-semibold">JT</span>
                    </div>
                </div>

            </div>

        </header>
    );
}

export default Navbar;
