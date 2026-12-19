import "dotenv/config";
import nodemailer from "nodemailer";
import { isEmailConfigured, sendHostGuestMessageEmail } from "../utils/emailService.js";

function parseArg(name, fallback = "") {
    const prefix = `--${name}=`;
    const hit = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
    return hit ? hit.slice(prefix.length).trim() : fallback;
}

async function run() {
    const cfg = isEmailConfigured();
    console.log("[Email Test] Config status:", cfg);

    if (!cfg.configured) {
        console.log("\nEMAIL_USER / EMAIL_PASS not configured in .env.");
        process.exitCode = 1;
        return;
    }

    const user = String(process.env.EMAIL_USER || "").trim();
    const pass = String(process.env.EMAIL_PASS || "").replace(/\s+/g, "");
    const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: { user, pass },
    });

    try {
        await transporter.verify();
        console.log("[Email Test] Gmail SMTP connection verified OK!");
    } catch (err) {
        console.error("[Email Test] Gmail SMTP verify failed:", err.message);
        console.log("\nFix: Generate a new 16-char Gmail App Password (myaccount.google.com/apppasswords) and save it in .env under EMAIL_PASS=");
        process.exitCode = 1;
        return;
    }

    const to = parseArg("to", user);
    console.log(`[Email Test] Sending sample booking details email to ${to}...`);
    const result = await sendHostGuestMessageEmail({
        toEmail: to,
        guestName: "StayNest Guest",
        hostName: "StayNest Host",
        hostEmail: user,
        propertyTitle: "Diplomatic Enclave Green Retreat",
        propertyCity: "New Delhi",
        bookingId: "67a1b2c3d4e5f67890123456",
        checkIn: new Date(),
        checkOut: new Date(Date.now() + 2 * 86400000),
        guests: 2,
        totalAmount: 14500,
        paymentMethod: "pay_on_arrival",
        paymentStatus: "pending",
        guestPhone: "+91 8630040694",
        messageText: "Welcome to StayNest! Your check-in instructions and full reservation summary are included below.",
    });

    console.log("[Email Test] Result:", JSON.stringify(result, null, 2));
    process.exitCode = result.success ? 0 : 1;
}

run();
