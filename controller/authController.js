import User from "../models/User.js" ;
import { generateToken } from "../middleware/auth.js" ;
import { sendOtpEmail, sendPasswordResetOtpEmail } from "../utils/emailService.js" ;

// GET /auth/register
export const getRegister = (req, res) => {
    const returnUrl = req.query.returnUrl || "";
    if (req.cookies?.staynest_token) return res.redirect(returnUrl || "/");
    res.render("auth/auth", {
        title: "Create Account | StayNest",
        mode: "register",
        error: null,
        formData: {},
        returnUrl: returnUrl,
    });
};

// GET /auth/login
export const getLogin = (req, res) => {
    const returnUrl = req.query.returnUrl || "";
    if (req.cookies?.staynest_token && req.user) {
        if (req.user.role === "admin") return res.redirect("/admin");
        return res.redirect(returnUrl || "/");
    }
    res.render("auth/auth", {
        title: "Sign In | StayNest",
        mode: "login",
        error: null,
        successMessage: req.query.reset === "success" ? "Your password has been updated. Please sign in." : null,
        formData: {},
        returnUrl: returnUrl,
    });
};

// POST /auth/register
export const postRegister = async (req, res) => {
    const { name, email, password, role, returnUrl } = req.body;

    if (!name || !email || !password) {
        return res.render("auth/auth", {
            title: "Create Account | StayNest",
            mode: "register",
            error: "All fields are required.",
            formData: { name, email, role },
            returnUrl: returnUrl || "",
        });
    }

    if (password.length < 6) {
        return res.render("auth/auth", {
            title: "Create Account | StayNest",
            mode: "register",
            error: "Password must be at least 6 characters.",
            formData: { name, email, role },
            returnUrl: returnUrl || "",
        });
    }

    try {
        const cleanEmail = email.trim().toLowerCase();
        const existing = await User.findOne({ email: cleanEmail });
        if (existing) {
            return res.render("auth/auth", {
                title: "Create Account | StayNest",
                mode: "register",
                error: "An account with this email already exists.",
                formData: { name, email: cleanEmail, role },
                returnUrl: returnUrl || "",
            });
        }

        // Security: self-registration can NEVER assign admin role regardless of email or form input
        const allowedRole = role === "host" ? "host" : "guest";

        // Generate 6-digit OTP code & 10-minute expiry
        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        const otpExpires = new Date(Date.now() + 10 * 60 * 1000);

        let user;
        if (allowedRole === "host") {
            user = await User.create({
                name,
                email: email.toLowerCase(),
                password,
                role: "host",
                userType: "host",
                isApproved: true,
                isEmailVerified: false,
                emailOtp: {
                    code: otpCode,
                    expiresAt: otpExpires,
                },
                hostProfile: {
                    isApproved: true,
                    hostingSince: new Date(),
                    responseRate: 100,
                },
            });
        } else {
            user = await User.create({
                name,
                email: email.toLowerCase(),
                password,
                role: "guest",
                userType: "customer",
                isEmailVerified: false,
                emailOtp: {
                    code: otpCode,
                    expiresAt: otpExpires,
                },
                customerProfile: {
                    savedProperties: [],
                    preferredCurrency: "INR",
                    tripsCount: 0,
                },
            });
        }

        // Send OTP email
        await sendOtpEmail(user.email, otpCode, user.name);

        // Redirect to Verification Page
        return res.redirect(`/auth/verify-email?email=${encodeURIComponent(user.email)}&returnUrl=${encodeURIComponent(returnUrl || '')}&sent=true`);
    } catch (err) {
        console.error("Registration error:", err);
        return res.render("auth/auth", {
            title: "Create Account | StayNest",
            mode: "register",
            error: "Something went wrong. Please try again.",
            formData: { name, email, role },
            returnUrl: returnUrl || "",
        });
    }
};

// POST /auth/login
export const postLogin = async (req, res) => {
    const { email, password, returnUrl } = req.body;

    if (!email || !password) {
        return res.render("auth/auth", {
            title: "Sign In | StayNest",
            mode: "login",
            error: "Email and password are required.",
            formData: { email },
            returnUrl: returnUrl || "",
        });
    }

    try {
        const cleanEmail = email.trim().toLowerCase();
        const user = await User.findOne({ email: cleanEmail }).select("+password");

        if (!user || user.isActive === false || !(await user.comparePassword(password))) {
            return res.render("auth/auth", {
                title: "Sign In | StayNest",
                mode: "login",
                error: user && user.isActive === false
                    ? "This account has been deactivated. Contact support."
                    : "Incorrect email or password.",
                formData: { email: cleanEmail },
                returnUrl: returnUrl || "",
            });
        }

        // Check if user email requires verification
        if (user.isEmailVerified === false && user.emailOtp && user.emailOtp.code) {
            const newOtp = Math.floor(100000 + Math.random() * 900000).toString();
            user.emailOtp = {
                code: newOtp,
                expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            };
            await user.save();
            await sendOtpEmail(user.email, newOtp, user.name);
            return res.redirect(`/auth/verify-email?email=${encodeURIComponent(user.email)}&returnUrl=${encodeURIComponent(returnUrl || '')}&sent=true`);
        }

        await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
        generateToken(user._id, res);

        if (user.role === "admin") {
            const adminDest = returnUrl && returnUrl.startsWith("/admin") && !returnUrl.startsWith("//")
                ? returnUrl
                : "/admin";
            return res.redirect(adminDest);
        }

        if (returnUrl && returnUrl.startsWith("/") && !returnUrl.startsWith("//")) {
            return res.redirect(returnUrl);
        }

        if (user.role === "host")   return user.isApproved ? res.redirect("/host") : res.redirect("/host/pending");
        return res.redirect("/");
    } catch (err) {
        console.error("Login error:", err);
        return res.render("auth/auth", {
            title: "Sign In | StayNest",
            mode: "login",
            error: "Something went wrong. Please try again.",
            formData: { email },
            returnUrl: returnUrl || "",
        });
    }
};

// POST /auth/logout
export const postLogout = (req, res) => {
    res.clearCookie("staynest_token");
    res.redirect("/");
};

// GET /auth/verify-email
export const getVerifyEmail = async (req, res) => {
    const email = (req.query.email || "").trim().toLowerCase();
    const returnUrl = req.query.returnUrl || "";
    const sent = req.query.sent === "true";

    if (!email) {
        return res.redirect("/auth/register");
    }

    try {
        const user = await User.findOne({ email });
        if (!user) {
            return res.redirect("/auth/register");
        }

        if (user.isEmailVerified) {
            generateToken(user._id, res);
            return res.redirect(returnUrl || "/");
        }

        res.render("auth/verifyOtp", {
            email,
            returnUrl,
            errorMessage: null,
            successMessage: sent ? "A 6-digit verification code has been sent to your email." : null,
        });
    } catch (err) {
        console.error("getVerifyEmail error:", err);
        res.redirect("/auth/register");
    }
};

// POST /auth/verify-email
export const postVerifyEmail = async (req, res) => {
    const { email, otp, returnUrl } = req.body;
    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanOtp = (otp || "").trim();

    if (!cleanEmail || !cleanOtp || cleanOtp.length < 6) {
        return res.render("auth/verifyOtp", {
            email: cleanEmail,
            returnUrl: returnUrl || "",
            errorMessage: "Please enter the full 6-digit code.",
            successMessage: null,
        });
    }

    try {
        const user = await User.findOne({ email: cleanEmail });
        if (!user) {
            return res.render("auth/verifyOtp", {
                email: cleanEmail,
                returnUrl: returnUrl || "",
                errorMessage: "Account not found. Please sign up again.",
                successMessage: null,
            });
        }

        if (user.isEmailVerified) {
            generateToken(user._id, res);
            return res.redirect(returnUrl || "/");
        }

        // Validate OTP code
        if (!user.emailOtp || !user.emailOtp.code || user.emailOtp.code !== cleanOtp) {
            return res.render("auth/verifyOtp", {
                email: cleanEmail,
                returnUrl: returnUrl || "",
                errorMessage: "Incorrect verification code. Please check your email and try again.",
                successMessage: null,
            });
        }

        // Validate expiration
        if (new Date() > new Date(user.emailOtp.expiresAt)) {
            return res.render("auth/verifyOtp", {
                email: cleanEmail,
                returnUrl: returnUrl || "",
                errorMessage: "This code has expired. Please click 'Resend code' to get a fresh code.",
                successMessage: null,
            });
        }

        // Mark as verified and clear OTP
        user.isEmailVerified = true;
        user.emailOtp = { code: null, expiresAt: null };
        await user.save();

        // Sign in user
        generateToken(user._id, res);

        if (returnUrl && returnUrl.startsWith("/") && !returnUrl.startsWith("//") && returnUrl !== "/auth/login") {
            return res.redirect(returnUrl);
        }

        if (user.role === "admin") return res.redirect("/admin");
        if (user.role === "host") return user.isApproved ? res.redirect("/host") : res.redirect("/host/pending");
        return res.redirect("/");
    } catch (err) {
        console.error("Verification error:", err);
        return res.render("auth/verifyOtp", {
            email: cleanEmail,
            returnUrl: returnUrl || "",
            errorMessage: "Verification failed due to a server error. Please try again.",
            successMessage: null,
        });
    }
};

// POST /auth/resend-otp
export const postResendOtp = async (req, res) => {
    const { email } = req.body;
    const cleanEmail = (email || "").trim().toLowerCase();

    if (!cleanEmail) {
        return res.status(400).json({ success: false, message: "Email is required." });
    }

    try {
        const user = await User.findOne({ email: cleanEmail });
        if (!user) {
            return res.status(404).json({ success: false, message: "No account found with this email." });
        }

        if (user.isEmailVerified) {
            return res.json({ success: true, message: "Email is already verified. Please sign in." });
        }

        const newOtp = Math.floor(100000 + Math.random() * 900000).toString();
        user.emailOtp = {
            code: newOtp,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        };
        await user.save();

        const sendResult = await sendOtpEmail(user.email, newOtp, user.name);
        if (!sendResult.success) {
            return res.status(500).json({ success: false, message: "Failed to send email. Please try again later." });
        }

        return res.json({ success: true, message: "A fresh 6-digit code has been sent to your email." });
    } catch (err) {
        console.error("Resend OTP error:", err);
        return res.status(500).json({ success: false, message: "Server error resending code." });
    }
};

// GET /auth/google - Initiate Google OAuth flow
export const getGoogleAuth = (req, res) => {
    const returnUrl = req.query.returnUrl || "";
    const clientId = process.env.GOOGLE_CLIENT_ID;

    if (!clientId) {
        return res.render("auth/auth", {
            title: "Sign In | StayNest",
            mode: "login",
            error: "Google Client ID is not configured. Please add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to your .env file.",
            formData: {},
            returnUrl: returnUrl,
        });
    }

    const redirectUri = process.env.GOOGLE_CALLBACK_URL || `${req.protocol}://${req.get("host")}/auth/google/callback`;
    const state = Buffer.from(JSON.stringify({ returnUrl })).toString("base64");

    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        access_type: "offline",
        prompt: "select_account",
        state: state,
    });

    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
};

// GET /auth/google/callback - Handle Google OAuth redirect and code exchange
export const getGoogleCallback = async (req, res) => {
    const { code, state, error } = req.query;

    let returnUrl = "/";
    if (state) {
        try {
            const decoded = JSON.parse(Buffer.from(state, "base64").toString("utf-8"));
            if (decoded.returnUrl) returnUrl = decoded.returnUrl;
        } catch (e) {
            console.error("Error decoding state param:", e);
        }
    }

    if (error || !code) {
        console.error("Google OAuth error or cancelled:", error);
        return res.render("auth/auth", {
            title: "Sign In | StayNest",
            mode: "login",
            error: error === "access_denied" ? "Google sign-in was cancelled." : "Google sign-in failed. Please try again.",
            formData: {},
            returnUrl: returnUrl,
        });
    }

    try {
        const clientId = process.env.GOOGLE_CLIENT_ID;
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
        const redirectUri = process.env.GOOGLE_CALLBACK_URL || `${req.protocol}://${req.get("host")}/auth/google/callback`;

        // 1. Exchange authorization code for tokens
        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
                code: String(code),
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: redirectUri,
                grant_type: "authorization_code",
            }),
        });

        const tokenData = await tokenResponse.json();

        if (!tokenResponse.ok || !tokenData.access_token) {
            console.error("Google token exchange error:", tokenData);
            return res.render("auth/auth", {
                title: "Sign In | StayNest",
                mode: "login",
                error: tokenData.error_description || "Google authorization failed.",
                formData: {},
                returnUrl: returnUrl,
            });
        }

        // 2. Fetch user profile from Google UserInfo API
        const userInfoResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: {
                Authorization: `Bearer ${tokenData.access_token}`,
            },
        });

        const googleUser = await userInfoResponse.json();

        if (!userInfoResponse.ok || !googleUser.email) {
            console.error("Failed to fetch userinfo from Google:", googleUser);
            return res.render("auth/auth", {
                title: "Sign In | StayNest",
                mode: "login",
                error: "Unable to retrieve Google profile information.",
                formData: {},
                returnUrl: returnUrl,
            });
        }

        const { sub: googleId, email, name, picture } = googleUser;

        // 3. Find existing user by googleId or email
        let user = await User.findOne({
            $or: [{ googleId }, { email: email.toLowerCase() }],
        });

        if (user) {
            let needsSave = false;
            if (!user.isEmailVerified) {
                user.isEmailVerified = true;
                needsSave = true;
            }
            if (!user.googleId) {
                user.googleId = googleId;
                needsSave = true;
            }
            if (picture && !user.profilePhoto) {
                user.profilePhoto = picture;
                needsSave = true;
            }
            if (needsSave) {
                await user.save();
            }
        } else {
            // Create a new guest customer user (Google emails are already pre-verified)
            user = await User.create({
                name: name || email.split("@")[0],
                email: email.toLowerCase(),
                googleId: googleId,
                profilePhoto: picture || null,
                role: "guest",
                userType: "customer",
                isEmailVerified: true,
                customerProfile: {
                    savedProperties: [],
                    preferredCurrency: "INR",
                    tripsCount: 0,
                },
            });
        }

        // 4. Generate JWT session cookie
        generateToken(user._id, res);

        // 5. Redirect user to destination
        if (returnUrl && returnUrl.startsWith("/") && !returnUrl.startsWith("//") && returnUrl !== "/auth/login") {
            return res.redirect(returnUrl);
        }

        if (user.role === "admin") return res.redirect("/admin");
        if (user.role === "host") return user.isApproved ? res.redirect("/host") : res.redirect("/host/pending");
        return res.redirect("/");
    } catch (err) {
        console.error("Google callback exception:", err);
        return res.render("auth/auth", {
            title: "Sign In | StayNest",
            mode: "login",
            error: "An unexpected error occurred during Google sign-in.",
            formData: {},
            returnUrl: returnUrl,
        });
    }
};

// GET /forgot-password & /auth/forgot-password
export const getForgotPassword = (req, res) => {
    const email = String(req.query.email || "").trim().toLowerCase();
    const step = email ? "reset" : "request";
    res.render("auth/forgotPassword", {
        step,
        email,
        errorMessage: null,
        successMessage: req.query.sent === "true"
            ? "If an account exists for that email, a 6-digit password reset code has been sent."
            : null,
    });
};

// POST /forgot-password & /auth/forgot-password
export const postForgotPassword = async (req, res) => {
    const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
    if (!cleanEmail || !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
        return res.status(400).render("auth/forgotPassword", {
            step: "request",
            email: cleanEmail,
            errorMessage: "Please enter a valid email address.",
            successMessage: null,
        });
    }

    try {
        const user = await User.findOne({ email: cleanEmail });
        if (user && user.isActive !== false) {
            const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
            user.resetPasswordOtp = {
                code: otpCode,
                expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            };
            await user.save();
            await sendPasswordResetOtpEmail(user.email, otpCode, user.name || "StayNest Guest");
        }

        return res.render("auth/forgotPassword", {
            step: "reset",
            email: cleanEmail,
            errorMessage: null,
            successMessage: "If an account exists for that email, a 6-digit password reset code has been sent.",
        });
    } catch (err) {
        console.error("Forgot password error:", err);
        return res.status(500).render("auth/forgotPassword", {
            step: "request",
            email: cleanEmail,
            errorMessage: "Unable to send reset code right now. Please try again.",
            successMessage: null,
        });
    }
};

// GET /reset-password & /auth/reset-password
export const getResetPassword = (req, res) => {
    const email = String(req.query.email || "").trim().toLowerCase();
    return res.render("auth/forgotPassword", {
        step: "reset",
        email,
        errorMessage: null,
        successMessage: null,
    });
};

// POST /reset-password & /auth/reset-password
export const postResetPassword = async (req, res) => {
    const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
    const cleanOtp = String(req.body?.otp || "").trim();
    const newPassword = String(req.body?.newPassword || "");
    const confirmPassword = String(req.body?.confirmPassword || "");

    const renderResetError = (statusCode, errorMessage) =>
        res.status(statusCode).render("auth/forgotPassword", {
            step: "reset",
            email: cleanEmail,
            errorMessage,
            successMessage: null,
        });

    if (!cleanEmail || cleanOtp.length < 6) {
        return renderResetError(400, "Please enter your email and the 6-digit reset code.");
    }
    if (newPassword.length < 6) {
        return renderResetError(400, "New password must be at least 6 characters.");
    }
    if (newPassword !== confirmPassword) {
        return renderResetError(400, "New password and confirmation do not match.");
    }

    try {
        const user = await User.findOne({ email: cleanEmail }).select("+password");
        if (
            !user ||
            !user.resetPasswordOtp?.code ||
            user.resetPasswordOtp.code !== cleanOtp
        ) {
            return renderResetError(400, "Invalid email or password reset code.");
        }

        if (new Date() > new Date(user.resetPasswordOtp.expiresAt)) {
            return renderResetError(400, "This reset code has expired. Please request a fresh code.");
        }

        user.password = newPassword;
        user.resetPasswordOtp = { code: null, expiresAt: null };
        user.isEmailVerified = true;
        await user.save();

        return res.redirect("/auth/login?reset=success");
    } catch (err) {
        console.error("Reset password error:", err);
        return renderResetError(500, "Failed to update password. Please try again.");
    }
};
