
import { FiMenu, FiBell } from "react-icons/fi";

function Navbar({ title, subtitle }) {

    return (
        <header className="navbar bg-white border-b border-gray-200 px-6 min-h-20">

            <div className="flex-1">

                <div>
                    <h2 className="text-xl font-bold text-gray-800">
                        {title}
                    </h2>

                    <p className="text-sm text-gray-500">
                        {subtitle}
                    </p>
                </div>

            </div>

            <div className="flex-none flex items-center gap-4">

                <div className="tooltip tooltip-bottom" data-tip="Notifications">
                    <button
                        type="button"
                        className="btn btn-ghost btn-circle"
                        aria-label="Notifications"
                    >
                        <FiBell className="text-xl text-[#2d3349]" />
                    </button>
                </div>

                <div className="avatar placeholder">
                    <div className="bg-violet-100 text-violet-700 rounded-full w-10 h-10 text-center ">
                        <span className="font-semibold">JT</span>
                    </div>
                </div>

            </div>

        </header>
    );
}

export default Navbar;
