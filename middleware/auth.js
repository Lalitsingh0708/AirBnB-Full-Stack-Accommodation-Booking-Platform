import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { sendOtpEmail } from "../utils/emailService.js";

// Generate JWT and set in HTTP-only cookie
export const generateToken = (userId, res) => {
    const token = jwt.sign({ id: userId }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN,
    });

    res.cookie("staynest_token", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
    });

    return token;
};

function isJsonOrApiRequest(req) {
    return Boolean(
        req.originalUrl?.startsWith("/api/") ||
        req.path?.startsWith("/api/") ||
        req.originalUrl?.startsWith("/admin/api/") ||
        req.path?.startsWith("/admin/api/") ||
        req.xhr ||
        req.headers["accept"]?.includes("application/json")
    );
}

// Middleware: protect routes — user must be logged in
export const protect = async (req, res, next) => {
    const token = req.cookies?.staynest_token;
    const isApiRequest = isJsonOrApiRequest(req);

    if (!token) {
        if (isApiRequest) {
            return res.status(401).json({ success: false, message: "Authentication required. Please log in.", redirectUrl: "/auth/login" });
        }
        const returnUrl = encodeURIComponent(req.originalUrl || "/");
        return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const user = await User.findById(decoded.id).select("-password");

        if (!user || user.isActive === false) {
            res.clearCookie("staynest_token");
            if (isApiRequest) {
                return res.status(401).json({ success: false, message: "User account unavailable. Please log in again.", redirectUrl: "/auth/login" });
            }
            const returnUrl = encodeURIComponent(req.originalUrl || "/");
            return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
        }

        req.user = user;
        res.locals.user = user; // available in all EJS templates
        next();
    } catch (err) {
        res.clearCookie("staynest_token");
        if (isApiRequest) {
            return res.status(401).json({ success: false, message: "Session expired. Please log in again.", redirectUrl: "/auth/login" });
        }
        const returnUrl = encodeURIComponent(req.originalUrl || "/");
        return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
    }
};

// Middleware: optionally attach user if logged in (for public pages)
export const optionalAuth = async (req, res, next) => {
    const token = req.cookies?.staynest_token;
    res.locals.user = null;

    if (!token) return next();

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const user = await User.findById(decoded.id).select("-password");
        if (user && user.isActive !== false) {
            req.user = user;
            res.locals.user = user;
        } else if (user && user.isActive === false) {
            res.clearCookie("staynest_token");
        }
    } catch (err) {
        // Token invalid — just continue as guest
        res.clearCookie("staynest_token");
    }

    next();
};

// Strict Administrator authorization middleware (never auto-promotes, always verifies DB role)
export const requireAdmin = async (req, res, next) => {
    const isApiRequest = isJsonOrApiRequest(req);

    if (!req.user) {
        if (isApiRequest) {
            return res.status(401).json({ success: false, message: "Administrator authentication required." });
        }
        return res.redirect(`/auth/login?returnUrl=${encodeURIComponent(req.originalUrl || "/admin")}`);
    }

    try {
        const freshUser = await User.findById(req.user._id).select("role isActive isEmailVerified name email");
        if (!freshUser || freshUser.isActive === false || freshUser.role !== "admin") {
            if (isApiRequest) {
                return res.status(403).json({ success: false, message: "Forbidden: Administrator privileges required." });
            }
            return res.status(403).render("01_404.ejs", {
                message: "Access denied. Administrator privileges are required to view this resource.",
            });
        }

        req.user.role = freshUser.role;
        next();
    } catch (err) {
        console.error("Admin authorization error:", err);
        if (isApiRequest) {
            return res.status(500).json({ success: false, message: "Authorization verification failed." });
        }
        return res.status(500).render("01_404.ejs", {
            message: "Unable to verify administrator privileges.",
        });
    }
};

// Middleware: restrict to specific roles (with auto-upgrade for host role)
export const restrictTo = (...roles) => {
    return async (req, res, next) => {
        if (!req.user) {
            const returnUrl = encodeURIComponent(req.originalUrl || "/host/today");
            return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
        }

        // If a logged-in user wants to access host features, auto-upgrade them to host
        if (roles.includes("host") && req.user.role === "guest") {
            try {
                await User.findByIdAndUpdate(req.user._id, { role: "host", isApproved: true });
                req.user.role = "host";
                req.user.isApproved = true;
                res.locals.user = req.user;
            } catch (err) {
                console.error("Auto promote to host error:", err);
            }
        }

        if (!roles.includes(req.user.role)) {
            return res.status(403).render("01_404.ejs", {
                message: "You do not have permission to access this page.",
            });
        }
        next();
    };
};

// Middleware: host must be approved by admin (auto-approves in dev & production)
export const requireApproved = async (req, res, next) => {
    if (req.user && req.user.role === "host" && !req.user.isApproved) {
        try {
            await User.findByIdAndUpdate(req.user._id, { isApproved: true });
            req.user.isApproved = true;
            res.locals.user = req.user;
        } catch (err) {
            console.error("Auto approve host error:", err);
        }
    }
    next();
};

// Middleware: Strict Host Security Gate - Email OTP Verification required before listing
export const requireEmailVerified = async (req, res, next) => {
    if (!req.user) {
        const returnUrl = encodeURIComponent(req.originalUrl || "/host/add-home");
        return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
    }

    if (!req.user.isEmailVerified) {
        console.log(`[SecurityGate] Unverified host attempted to access ${req.originalUrl}. Sending OTP to ${req.user.email}...`);
        
        // Generate new OTP if missing or expired
        try {
            const newOtp = Math.floor(100000 + Math.random() * 900000).toString();
            req.user.emailOtp = {
                code: newOtp,
                expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            };
            await req.user.save();
            await sendOtpEmail(req.user.email, newOtp, req.user.name);
        } catch (err) {
            console.error("Error triggering OTP for unverified host:", err);
        }

        const isApi = req.originalUrl?.startsWith("/api/") || req.path?.startsWith("/api/") || req.headers["accept"]?.includes("application/json");
        if (isApi) {
            return res.status(403).json({
                success: false,
                requiresVerification: true,
                message: "Email verification required before listing a property on StayNest.",
                redirectUrl: `/auth/verify-email?email=${encodeURIComponent(req.user.email)}`
            });
        }

        const returnUrl = encodeURIComponent(req.originalUrl || "/host/add-home");
        return res.redirect(`/auth/verify-email?email=${encodeURIComponent(req.user.email)}&returnUrl=${returnUrl}&sent=true`);
    }

    next();
};
