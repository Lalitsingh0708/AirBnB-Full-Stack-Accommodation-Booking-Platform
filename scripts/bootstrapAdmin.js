/**
 * Secure One-Time Admin Bootstrap Script
 *
 * Establishes or promotes the designated StayNest administrator account in MongoDB
 * without hardcoding credentials in source code.
 *
 * Usage:
 *   Interactive prompt:
 *     node scripts/bootstrapAdmin.js
 *
 *   Non-interactive via environment variable:
 *     ADMIN_BOOTSTRAP_EMAIL=lalitbaghel2508@gmail.com ADMIN_BOOTSTRAP_PASSWORD="YourStrongPassword" node scripts/bootstrapAdmin.js
 */
import dotenv from "dotenv";
import readline from "readline";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import connectDB from "../config/db.js";
import User from "../models/User.js";

dotenv.config();

const DEFAULT_ADMIN_EMAIL = "lalitbaghel2508@gmail.com";

function promptHidden(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
            terminal: true,
        });
        const origWrite = rl._writeToOutput;
        rl._writeToOutput = function (str) {
            if (rl.stdoutMuted) {
                rl.output.write("*");
            } else {
                origWrite.call(rl, str);
            }
        };
        rl.stdoutMuted = false;
        rl.question(question, (answer) => {
            rl.stdoutMuted = false;
            rl.output.write("\n");
            rl.close();
            resolve(answer);
        });
        rl.stdoutMuted = true;
    });
}

async function waitForConnection(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) {
            throw new Error("Timed out waiting for MongoDB connection.");
        }
        await new Promise((r) => setTimeout(r, 250));
    }
}

async function bootstrapAdmin() {
    await connectDB();
    await waitForConnection();

    const targetEmail = (process.env.ADMIN_BOOTSTRAP_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
    const adminName = (process.env.ADMIN_BOOTSTRAP_NAME || "Lalit Baghel").trim();

    let existing = await User.findOne({ email: targetEmail }).select("+password");

    if (existing) {
        const updateFields = {
            role: "admin",
            userType: "admin",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
            emailOtp: { code: null, expiresAt: null },
        };

        if (process.env.ADMIN_BOOTSTRAP_PASSWORD) {
            if (process.env.ADMIN_BOOTSTRAP_PASSWORD.length < 8) {
                throw new Error("ADMIN_BOOTSTRAP_PASSWORD must be at least 8 characters.");
            }
            updateFields.password = await bcrypt.hash(process.env.ADMIN_BOOTSTRAP_PASSWORD, 12);
        } else if (!existing.password) {
            const pwd = await promptHidden(`Account ${targetEmail} has no local password (OAuth-only). Enter an admin password (min 8 chars): `);
            if (!pwd || pwd.length < 8) {
                throw new Error("Password must be at least 8 characters.");
            }
            updateFields.password = await bcrypt.hash(pwd, 12);
        }

        await User.collection.updateOne({ _id: existing._id }, { $set: updateFields });
        console.log(`[AdminBootstrap] Promoted existing account ${targetEmail} to role='admin' (id=${existing._id}).`);
    } else {
        let password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
        if (!password) {
            password = await promptHidden(`Create password for new admin ${targetEmail} (min 8 chars): `);
        }
        if (!password || password.length < 8) {
            throw new Error("A password of at least 8 characters is required to create the initial admin account.");
        }

        const adminUser = await User.create({
            name: adminName,
            email: targetEmail,
            password,
            role: "admin",
            userType: "admin",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        console.log(`[AdminBootstrap] Created initial administrator ${targetEmail} (id=${adminUser._id}).`);
    }

    await mongoose.disconnect();
    process.exit(0);
}

bootstrapAdmin().catch(async (err) => {
    console.error("[AdminBootstrap] Failed:", err.message);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
