import nodemailer from "nodemailer";

// Lazy-create transporter so env variables are loaded
let transporter = null;

function getCleanEmailCredentials() {
    const user = String(process.env.EMAIL_USER || "").trim();
    const pass = String(process.env.EMAIL_PASS || "").replace(/\s+/g, "");
    return { user, pass };
}

export function isEmailConfigured() {
    const { user, pass } = getCleanEmailCredentials();
    return {
        configured: Boolean(user && pass),
        emailUser: user ? user.replace(/(.{2}).*(@.+)/, "$1***$2") : "",
    };
}

function getAppBaseUrl() {
    return String(process.env.APP_URL || "http://localhost:3001").trim().replace(/\/+$/, "");
}

const getTransporter = () => {
    if (!transporter) {
        const { user, pass } = getCleanEmailCredentials();
        transporter = nodemailer.createTransport({
            service: "gmail",
            auth: { user, pass },
        });
    }
    return transporter;
};

const RESERVED_TEST_DOMAINS = [".test", ".example", ".invalid", ".localhost"];

function shouldSkipOutboundEmail(toEmail) {
    if (process.env.DISABLE_OUTBOUND_EMAIL === "true") return true;
    const lower = String(toEmail || "").trim().toLowerCase();
    if (!lower || !lower.includes("@")) return true;
    return RESERVED_TEST_DOMAINS.some((tld) => lower.endsWith(tld) || lower.includes("@example."));
}

/**
 * Shared 6-digit OTP email sender for verification & password reset
 */
async function sendOtpCodeEmail({ toEmail, otp, userName = "Valued Guest", purpose = "verify" }) {
    const isReset = purpose === "reset";
    const headline = isReset ? "Reset your StayNest password" : "Verify your email address";
    const intro = isReset
        ? `Namaste <strong>${escapeEmailHtml(userName)}</strong>,<br>We received a request to reset your StayNest password. Use the 6-digit security code below to choose a new password:`
        : `Namaste <strong>${escapeEmailHtml(userName)}</strong>,<br>Thank you for choosing StayNest. Please use the following 6-digit verification code to complete your account registration and secure your access:`;
    const subject = isReset ? `StayNest Password Reset Code: ${otp}` : `StayNest Verification Code: ${otp}`;
    const plainText = isReset
        ? `Your StayNest password reset code is: ${otp}. It is valid for 10 minutes. If you did not request a password reset, please ignore this email.`
        : `Your StayNest verification code is: ${otp}. It is valid for 10 minutes. Please do not share this code with anyone.`;

    try {
        if (shouldSkipOutboundEmail(toEmail)) {
            return { success: true, skipped: true };
        }
        const { user: smtpUser, pass: smtpPass } = getCleanEmailCredentials();
        if (!smtpUser || !smtpPass) {
            return { success: false, skipped: true, reason: "Email credentials missing" };
        }
        const mailClient = getTransporter();

        const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>${headline}</title>
        </head>
        <body style="margin: 0; padding: 0; background-color: #FAF8F5; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1F2937;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #FAF8F5; padding: 40px 16px;">
                <tr>
                    <td align="center">
                        <table role="presentation" width="100%" style="max-width: 560px; background-color: #FFFFFF; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 30px rgba(16, 52, 37, 0.08); border: 1px solid #EAE5D9;">
                            <tr>
                                <td style="background: linear-gradient(135deg, #103425 0%, #164E39 100%); padding: 36px 40px; text-align: center;">
                                    <div style="display: inline-block;">
                                        <span style="font-size: 26px; font-weight: 800; color: #FAF8F5; letter-spacing: -0.5px;">
                                            Stay<span style="color: #D4AF6A;">Nest</span>
                                        </span>
                                    </div>
                                    <p style="margin: 8px 0 0 0; font-size: 13px; color: #D4AF6A; letter-spacing: 2px; text-transform: uppercase; font-weight: 600;">Luxury Living &bull; Handcrafted Stays</p>
                                </td>
                            </tr>
                            <tr>
                                <td style="padding: 40px 40px 32px 40px;">
                                    <h2 style="margin: 0 0 12px 0; font-size: 22px; font-weight: 700; color: #103425; letter-spacing: -0.3px;">
                                        ${headline}
                                    </h2>
                                    <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #4B5563;">
                                        ${intro}
                                    </p>
                                    <div style="background: #F4F8F5; border: 1.8px dashed #D4AF6A; border-radius: 14px; padding: 22px; text-align: center; margin: 28px 0;">
                                        <span style="font-size: 11.5px; text-transform: uppercase; letter-spacing: 1.5px; color: #164E39; font-weight: 700; display: block; margin-bottom: 8px;">Your One-Time Code</span>
                                        <div style="font-size: 38px; font-weight: 800; letter-spacing: 10px; color: #103425; font-family: 'Courier New', Courier, monospace;">
                                            ${escapeEmailHtml(otp)}
                                        </div>
                                        <span style="font-size: 12.5px; color: #6B7280; display: block; margin-top: 8px;">
                                            Valid for <strong>10 minutes</strong> only
                                        </span>
                                    </div>
                                    <p style="margin: 0 0 20px 0; font-size: 13.5px; line-height: 1.5; color: #6B7280;">
                                        If you did not request this code, please ignore this email or reach out to our security team immediately.
                                    </p>
                                    <div style="border-top: 1px solid #F0ECE1; padding-top: 20px; margin-top: 24px;">
                                        <p style="margin: 0; font-size: 12px; color: #9CA3AF; line-height: 1.4;">
                                            <strong>Security Notice:</strong> StayNest support representatives will never ask you for your password or OTP under any circumstance.
                                        </p>
                                    </div>
                                </td>
                            </tr>
                            <tr>
                                <td style="background-color: #FAF8F5; padding: 24px 40px; text-align: center; border-top: 1px solid #EAE5D9;">
                                    <p style="margin: 0 0 6px 0; font-size: 12px; color: #717171;">
                                        &copy; ${new Date().getFullYear()} StayNest, Inc. All rights reserved.
                                    </p>
                                    <p style="margin: 0; font-size: 11px; color: #9CA3AF;">
                                        Crafted with luxury &amp; security for exceptional hosts and travellers worldwide.
                                    </p>
                                </td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>
        </body>
        </html>
        `;

        const info = await mailClient.sendMail({
            from: `"StayNest Security" <${smtpUser}>`,
            to: toEmail,
            subject,
            text: plainText,
            html: htmlContent,
        });
        console.log(`[EmailService] ${isReset ? "Password reset " : ""}OTP sent to ${toEmail}. Message ID: ${info.messageId}`);
        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error("[EmailService] Error sending OTP email:", error);
        return { success: false, error: error.message };
    }
}

export const sendOtpEmail = async (toEmail, otp, userName = "Valued Guest") =>
    sendOtpCodeEmail({ toEmail, otp, userName, purpose: "verify" });

export const sendPasswordResetOtpEmail = async (toEmail, otp, userName = "Valued Guest") =>
    sendOtpCodeEmail({ toEmail, otp, userName, purpose: "reset" });

/**
 * Send booking confirmation email with detailed reservation summary
 * @param {string} toEmail 
 * @param {object} booking 
 * @param {string} userName 
 */
export const sendBookingConfirmationEmail = async (toEmail, booking, userName = "Valued Guest", extra = {}) => {
    try {
        if (shouldSkipOutboundEmail(toEmail)) {
            return { success: true, skipped: true };
        }
        const { user: smtpUser, pass: smtpPass } = getCleanEmailCredentials();
        if (!smtpUser || !smtpPass) {
            return { success: false, skipped: true, reason: "Email credentials missing" };
        }
        const mailClient = getTransporter();
        const appUrl = getAppBaseUrl();

        const checkInDate = new Date(booking.checkIn).toLocaleDateString("en-IN", {
            weekday: "short",
            day: "numeric",
            month: "short",
            year: "numeric",
        });
        const checkOutDate = new Date(booking.checkOut).toLocaleDateString("en-IN", {
            weekday: "short",
            day: "numeric",
            month: "short",
            year: "numeric",
        });

        const formattedAmount = Number(booking.totalAmount || 0).toLocaleString("en-IN");
        const bookingRef = String(booking._id).slice(-8).toUpperCase();
        const payMethodLabel = String(booking.paymentMethod || "Razorpay").replace(/_/g, " ");
        const guestPhone = String(extra?.guestPhone || "").trim();
        const hostName = String(extra?.hostName || "").trim();
        const hostEmail = String(extra?.hostEmail || "").trim();
        const specialReq = String(booking.specialRequests || "").trim();
        const listingCategory = String(booking.listingType || "property").toUpperCase();

        const extraRows = [
            `<tr><td style="padding:5px 0;color:#6B7280;">Full Booking ID</td><td align="right" style="padding:5px 0;font-family:monospace;color:#143528;">${escapeEmailHtml(String(booking._id))}</td></tr>`,
            `<tr><td style="padding:5px 0;color:#6B7280;">Category</td><td align="right" style="padding:5px 0;font-weight:600;color:#143528;">${escapeEmailHtml(listingCategory)}</td></tr>`,
            `<tr><td style="padding:5px 0;color:#6B7280;">Guest Email</td><td align="right" style="padding:5px 0;font-weight:600;color:#143528;">${escapeEmailHtml(toEmail)}</td></tr>`,
            guestPhone ? `<tr><td style="padding:5px 0;color:#6B7280;">Guest Phone</td><td align="right" style="padding:5px 0;font-weight:600;color:#143528;">${escapeEmailHtml(guestPhone)}</td></tr>` : "",
            hostName ? `<tr><td style="padding:5px 0;color:#6B7280;">Host</td><td align="right" style="padding:5px 0;font-weight:600;color:#143528;">${escapeEmailHtml(hostName)}${hostEmail ? ` (${escapeEmailHtml(hostEmail)})` : ""}</td></tr>` : "",
            specialReq ? `<tr><td style="padding:5px 0;color:#6B7280;">Notes / Special Requests</td><td align="right" style="padding:5px 0;color:#374151;">${escapeEmailHtml(specialReq)}</td></tr>` : "",
        ].filter(Boolean).join("");

        const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Your StayNest Reservation Confirmation</title>
        </head>
        <body style="margin: 0; padding: 0; background-color: #FAF8F5; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1F2937;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #FAF8F5; padding: 36px 16px;">
                <tr>
                    <td align="center">
                        <table role="presentation" width="100%" style="max-width: 600px; background-color: #FFFFFF; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 30px rgba(16, 52, 37, 0.08); border: 1px solid #EAE5D9;">
                            
                            <!-- Brand Header -->
                            <tr>
                                <td style="background: linear-gradient(135deg, #0B1C14 0%, #143528 100%); padding: 34px 40px; text-align: center;">
                                    <div style="display: inline-block;">
                                        <span style="font-size: 26px; font-weight: 800; color: #FAF8F5; letter-spacing: -0.5px;">
                                            Stay<span style="color: #D4AF6A;">Nest</span>
                                        </span>
                                    </div>
                                    <p style="margin: 6px 0 0 0; font-size: 12px; color: #D4AF6A; letter-spacing: 2.5px; text-transform: uppercase; font-weight: 600;">Verified Luxury Accommodation</p>
                                </td>
                            </tr>

                            <!-- Hero Confirmation Banner -->
                            <tr>
                                <td style="padding: 32px 40px 20px 40px; text-align: center; border-bottom: 1px solid #F0ECE1;">
                                    <div style="display: inline-block; background: #EBF7EE; color: #0E7044; padding: 6px 14px; border-radius: 9999px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 12px; border: 1px solid #C3E9CD;">
                                        &bull; Reservation Confirmed &bull;
                                    </div>
                                    <h1 style="margin: 0 0 8px 0; font-size: 24px; font-weight: 700; color: #143528; letter-spacing: -0.4px;">
                                        You're all set, ${escapeEmailHtml(userName)}!
                                    </h1>
                                    <p style="margin: 0; font-size: 14.5px; color: #6B7280;">
                                        Booking Reference: <strong style="color: #143528; font-family: monospace;">#STAY-${bookingRef}</strong>
                                    </p>
                                </td>
                            </tr>

                            <!-- Property Overview -->
                            <tr>
                                <td style="padding: 28px 40px 10px 40px;">
                                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background: #FAF8F5; border: 1px solid #EAE5D9; border-radius: 14px; overflow: hidden;">
                                        ${booking.propertyPhoto ? `
                                        <tr>
                                            <td>
                                                <img src="${escapeEmailHtml(booking.propertyPhoto)}" alt="${escapeEmailHtml(booking.propertyTitle)}" style="width: 100%; height: 200px; object-fit: cover; display: block;" />
                                            </td>
                                        </tr>` : ''}
                                        <tr>
                                            <td style="padding: 18px 20px;">
                                                <h3 style="margin: 0 0 6px 0; font-size: 18px; font-weight: 700; color: #143528;">
                                                    ${escapeEmailHtml(booking.propertyTitle)}
                                                </h3>
                                                <p style="margin: 0; font-size: 13.5px; color: #6B7770;">
                                                    ${escapeEmailHtml(booking.propertyCity || "India")}
                                                </p>
                                            </td>
                                        </tr>
                                    </table>
                                </td>
                            </tr>

                            <!-- Reservation Details Grid -->
                            <tr>
                                <td style="padding: 20px 40px;">
                                    <h4 style="margin: 0 0 14px 0; font-size: 15px; font-weight: 700; color: #143528; text-transform: uppercase; letter-spacing: 0.05em;">
                                        Reservation Schedule
                                    </h4>
                                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border: 1px solid #EAE5D9; border-radius: 12px; overflow: hidden;">
                                        <tr>
                                            <td style="padding: 14px 18px; width: 50%; border-right: 1px solid #EAE5D9; border-bottom: 1px solid #EAE5D9; background: #FFFFFF;">
                                                <span style="font-size: 11px; text-transform: uppercase; color: #6B7770; font-weight: 700; display: block; margin-bottom: 4px;">Check-In</span>
                                                <strong style="font-size: 14.5px; color: #143528;">${checkInDate}</strong>
                                                <span style="font-size: 12px; color: #6B7770; display: block; margin-top: 2px;">After 3:00 PM</span>
                                            </td>
                                            <td style="padding: 14px 18px; width: 50%; border-bottom: 1px solid #EAE5D9; background: #FFFFFF;">
                                                <span style="font-size: 11px; text-transform: uppercase; color: #6B7770; font-weight: 700; display: block; margin-bottom: 4px;">Check-Out</span>
                                                <strong style="font-size: 14.5px; color: #143528;">${checkOutDate}</strong>
                                                <span style="font-size: 12px; color: #6B7770; display: block; margin-top: 2px;">Before 11:00 AM</span>
                                            </td>
                                        </tr>
                                        <tr>
                                            <td style="padding: 14px 18px; width: 50%; border-right: 1px solid #EAE5D9; background: #FFFFFF;">
                                                <span style="font-size: 11px; text-transform: uppercase; color: #6B7770; font-weight: 700; display: block; margin-bottom: 4px;">Guests</span>
                                                <strong style="font-size: 14.5px; color: #143528;">${booking.guests} Guest${booking.guests > 1 ? 's' : ''}</strong>
                                            </td>
                                            <td style="padding: 14px 18px; width: 50%; background: #FFFFFF;">
                                                <span style="font-size: 11px; text-transform: uppercase; color: #6B7770; font-weight: 700; display: block; margin-bottom: 4px;">Length of Stay</span>
                                                <strong style="font-size: 14.5px; color: #143528;">${booking.totalNights} Night${booking.totalNights > 1 ? 's' : ''}</strong>
                                            </td>
                                        </tr>
                                    </table>
                                </td>
                            </tr>

                            <!-- Guest & Host Details -->
                            <tr>
                                <td style="padding: 0 40px 20px 40px;">
                                    <h4 style="margin: 0 0 10px 0; font-size: 15px; font-weight: 700; color: #143528; text-transform: uppercase; letter-spacing: 0.05em;">
                                        Booking &amp; Contact Details
                                    </h4>
                                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background: #FAF8F5; border: 1px solid #EAE5D9; border-radius: 12px; padding: 12px 16px; font-size: 13px;">
                                        ${extraRows}
                                    </table>
                                </td>
                            </tr>

                            <!-- Price Breakdown Table -->
                            <tr>
                                <td style="padding: 0 40px 20px 40px;">
                                    <h4 style="margin: 0 0 12px 0; font-size: 15px; font-weight: 700; color: #143528; text-transform: uppercase; letter-spacing: 0.05em;">
                                        Payment Summary
                                    </h4>
                                    <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="font-size: 14px; color: #374151;">
                                        <tr>
                                            <td style="padding: 6px 0;">₹${Number(booking.pricePerNight || 0).toLocaleString('en-IN')} &times; ${booking.totalNights} unit(s)</td>
                                            <td align="right" style="padding: 6px 0; font-weight: 600;">₹${(Number(booking.pricePerNight || 0) * Number(booking.totalNights || 1)).toLocaleString('en-IN')}</td>
                                        </tr>
                                        <tr>
                                            <td style="padding: 6px 0;">StayNest Luxury Service Fee</td>
                                            <td align="right" style="padding: 6px 0; font-weight: 600;">₹${Number(booking.serviceFee || 450).toLocaleString('en-IN')}</td>
                                        </tr>
                                        <tr>
                                            <td style="padding: 6px 0;">Payment Method</td>
                                            <td align="right" style="padding: 6px 0; font-weight: 600; text-transform: uppercase; color: #143528;">${escapeEmailHtml(payMethodLabel)}</td>
                                        </tr>
                                        <tr style="border-top: 2px solid #143528;">
                                            <td style="padding: 12px 0 0 0; font-size: 16px; font-weight: 800; color: #143528;">Total Amount (${booking.paymentStatus === 'paid' ? 'Paid' : 'Due on Arrival'})</td>
                                            <td align="right" style="padding: 12px 0 0 0; font-size: 18px; font-weight: 800; color: #143528;">₹${formattedAmount}</td>
                                        </tr>
                                    </table>
                                </td>
                            </tr>

                            <!-- Action CTA Button -->
                            <tr>
                                <td style="padding: 10px 40px 30px 40px; text-align: center;">
                                    <a href="${escapeEmailHtml(appUrl)}/bookings" style="display: inline-block; background: linear-gradient(135deg, #143528 0%, #0B1C14 100%); color: #FAF8F5; text-decoration: none; padding: 14px 32px; border-radius: 12px; font-size: 15px; font-weight: 700; letter-spacing: 0.3px; box-shadow: 0 4px 16px rgba(20, 53, 40, 0.25);">
                                        View Full Reservation in StayNest &rarr;
                                    </a>
                                </td>
                            </tr>

                            <!-- Footer -->
                            <tr>
                                <td style="background-color: #FAF8F5; padding: 24px 40px; text-align: center; border-top: 1px solid #EAE5D9;">
                                    <p style="margin: 0 0 6px 0; font-size: 12px; color: #717171;">
                                        Need help with your stay? Reply directly to this email or message your host in StayNest.
                                    </p>
                                    <p style="margin: 0; font-size: 11px; color: #9CA3AF;">
                                        &copy; ${new Date().getFullYear()} StayNest Luxury Accommodations. All rights reserved.
                                    </p>
                                </td>
                            </tr>

                        </table>
                    </td>
                </tr>
            </table>
        </body>
        </html>
        `;

        const mailOptions = {
            from: `"StayNest Concierge" <${smtpUser}>`,
            to: toEmail,
            ...(hostEmail ? { replyTo: hostEmail } : {}),
            subject: `Reservation Confirmed: ${booking.propertyTitle} (#STAY-${bookingRef})`,
            text: [
                `Namaste ${userName}! Your StayNest reservation is confirmed.`,
                `Booking Reference: #STAY-${bookingRef} (ID: ${booking._id})`,
                `Listing: ${booking.propertyTitle} (${booking.propertyCity || "India"}) [${listingCategory}]`,
                `Check-in: ${checkInDate} | Check-out: ${checkOutDate}`,
                `Guests: ${booking.guests} | Nights/Units: ${booking.totalNights}`,
                `Payment: ₹${formattedAmount} (${payMethodLabel} - ${booking.paymentStatus === "paid" ? "Paid" : "Due on Arrival"})`,
                guestPhone ? `Guest Phone: ${guestPhone}` : "",
                hostName ? `Host: ${hostName}${hostEmail ? ` (${hostEmail})` : ""}` : "",
                specialReq ? `Notes: ${specialReq}` : "",
                `View booking: ${appUrl}/bookings`,
            ].filter(Boolean).join("\n"),
            html: htmlContent,
        };

        const info = await mailClient.sendMail(mailOptions);
        console.log(`[EmailService] Booking confirmation email sent to ${toEmail}. Message ID: ${info.messageId}`);
        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error("[EmailService] Error sending booking confirmation email:", error);
        return { success: false, error: error.message };
    }
};

/**
 * Send new booking alert email to the host with full guest & reservation details
 */
export const sendHostNewBookingAlertEmail = async ({
    toEmail,
    hostName = "StayNest Host",
    guestName = "Guest",
    guestEmail = "",
    guestPhone = "",
    booking,
}) => {
    try {
        if (!toEmail || shouldSkipOutboundEmail(toEmail)) {
            return { success: true, skipped: true };
        }
        const { user: smtpUser, pass: smtpPass } = getCleanEmailCredentials();
        if (!smtpUser || !smtpPass) {
            return { success: false, skipped: true, reason: "Email credentials missing" };
        }

        const mailClient = getTransporter();
        const appUrl = getAppBaseUrl();
        const checkInStr = booking?.checkIn
            ? new Date(booking.checkIn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "";
        const checkOutStr = booking?.checkOut
            ? new Date(booking.checkOut).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "";
        const bookingRef = String(booking?._id || "").slice(-8).toUpperCase();
        const formattedAmt = Number(booking?.totalAmount || 0).toLocaleString("en-IN");
        const payLabel = String(booking?.paymentMethod || "Pay on Arrival").replace(/_/g, " ");

        const info = await mailClient.sendMail({
            from: `"StayNest Host Hub" <${smtpUser}>`,
            to: toEmail,
            ...(guestEmail ? { replyTo: guestEmail } : {}),
            subject: `New Booking Received: ${booking?.propertyTitle || "StayNest"} (#STAY-${bookingRef})`,
            text: [
                `Namaste ${hostName}, you have a new StayNest booking!`,
                `Booking Reference: #STAY-${bookingRef} (${booking?._id || ""})`,
                `Listing: ${booking?.propertyTitle || "StayNest"} (${booking?.propertyCity || "India"})`,
                `Dates: ${checkInStr} - ${checkOutStr} (${booking?.totalNights || 1} unit(s), ${booking?.guests || 1} guest(s))`,
                `Total: ₹${formattedAmt} (${payLabel} - ${booking?.paymentStatus || "pending"})`,
                `Guest: ${guestName}${guestEmail ? ` | Email: ${guestEmail}` : ""}${guestPhone ? ` | Phone: ${guestPhone}` : ""}`,
                booking?.specialRequests ? `Guest Notes: ${booking.specialRequests}` : "",
                `Manage bookings: ${appUrl}/host/bookings`,
            ].filter(Boolean).join("\n"),
            html: `
            <!DOCTYPE html>
            <html>
            <body style="margin:0;padding:24px;background:#FAF8F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1F2937;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #EAE5D9;border-radius:18px;overflow:hidden;">
                    <tr>
                        <td style="background:linear-gradient(135deg,#0B1C14 0%,#143528 100%);padding:26px 34px;text-align:center;">
                            <span style="font-size:24px;font-weight:800;color:#FAF8F5;">Stay<span style="color:#D4AF6A;">Nest</span></span>
                            <p style="margin:6px 0 0;font-size:11.5px;color:#D4AF6A;letter-spacing:1.6px;text-transform:uppercase;font-weight:700;">New Host Reservation Alert</p>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:30px 34px;">
                            <h2 style="margin:0 0 8px;font-size:21px;color:#143528;">New booking for ${escapeEmailHtml(booking?.propertyTitle || "your listing")}</h2>
                            <p style="margin:0 0 18px;font-size:14px;color:#4B5563;">Namaste <strong>${escapeEmailHtml(hostName)}</strong>, here are the complete guest and reservation details:</p>
                            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#FAF8F5;border:1px solid #EAE5D9;border-radius:12px;padding:14px 16px;font-size:13.5px;">
                                <tr><td style="padding:4px 0;color:#6B7280;">Booking Ref</td><td align="right" style="padding:4px 0;font-family:monospace;font-weight:700;">#STAY-${bookingRef}</td></tr>
                                <tr><td style="padding:4px 0;color:#6B7280;">Guest Name</td><td align="right" style="padding:4px 0;font-weight:600;">${escapeEmailHtml(guestName)}</td></tr>
                                ${guestEmail ? `<tr><td style="padding:4px 0;color:#6B7280;">Guest Email</td><td align="right" style="padding:4px 0;font-weight:600;">${escapeEmailHtml(guestEmail)}</td></tr>` : ""}
                                ${guestPhone ? `<tr><td style="padding:4px 0;color:#6B7280;">Guest Phone</td><td align="right" style="padding:4px 0;font-weight:600;">${escapeEmailHtml(guestPhone)}</td></tr>` : ""}
                                <tr><td style="padding:4px 0;color:#6B7280;">Schedule</td><td align="right" style="padding:4px 0;font-weight:600;">${escapeEmailHtml(checkInStr)} &ndash; ${escapeEmailHtml(checkOutStr)}</td></tr>
                                <tr><td style="padding:4px 0;color:#6B7280;">Guests / Units</td><td align="right" style="padding:4px 0;font-weight:600;">${Number(booking?.guests || 1)} Guest(s) &bull; ${Number(booking?.totalNights || 1)} Night(s)</td></tr>
                                <tr><td style="padding:4px 0;color:#6B7280;">Total Amount</td><td align="right" style="padding:4px 0;font-weight:700;color:#143528;">&#8377;${formattedAmt} (${escapeEmailHtml(payLabel)} &bull; ${escapeEmailHtml(String(booking?.paymentStatus || "pending").toUpperCase())})</td></tr>
                                ${booking?.specialRequests ? `<tr><td style="padding:4px 0;color:#6B7280;">Special Notes</td><td align="right" style="padding:4px 0;">${escapeEmailHtml(booking.specialRequests)}</td></tr>` : ""}
                            </table>
                            <div style="margin-top:22px;text-align:center;">
                                <a href="${escapeEmailHtml(appUrl)}/host/bookings" style="display:inline-block;background:#143528;color:#FAF8F5;text-decoration:none;padding:12px 24px;border-radius:10px;font-size:13.5px;font-weight:700;">Manage in Host Bookings &rarr;</a>
                            </div>
                        </td>
                    </tr>
                </table>
            </body>
            </html>`,
        });
        console.log(`[EmailService] Host booking alert email sent to ${toEmail}. Message ID: ${info.messageId}`);
        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error("[EmailService] Host booking alert email failed (non-fatal):", error.message);
        return { success: false, error: error.message };
    }
};

/**
 * Send listing or host verification moderation update email (fail-safe)
 */
export const sendModerationEmail = async ({
    toEmail,
    userName = "Host",
    subject,
    headline,
    bodyText,
    reason = "",
    requestedChanges = [],
}) => {
    try {
        if (!toEmail || !process.env.EMAIL_USER || !process.env.EMAIL_PASS || shouldSkipOutboundEmail(toEmail)) {
            return { success: false, skipped: true };
        }
        const mailClient = getTransporter();
        const changeItemsHtml = Array.isArray(requestedChanges) && requestedChanges.length > 0
            ? `<ul style="margin: 12px 0; padding-left: 20px; color: #374151;">${requestedChanges
                .map((c) => `<li style="margin-bottom: 6px;"><strong>${String(c.field || "General")}:</strong> ${String(c.message || c)}</li>`)
                .join("")}</ul>`
            : "";

        const reasonHtml = reason
            ? `<div style="background: #FAF8F5; border-left: 3px solid #B8935A; padding: 12px 16px; margin: 16px 0; color: #1F2937;"><strong>Notes:</strong> ${reason}</div>`
            : "";

        const htmlContent = `
        <!DOCTYPE html>
        <html>
        <body style="margin:0;padding:24px;background:#FAF8F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#18181B;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E7E2D8;border-radius:10px;overflow:hidden;">
                <tr>
                    <td style="background:#141518;padding:24px 32px;color:#FAF8F5;">
                        <span style="font-size:20px;font-weight:700;letter-spacing:0.3px;">Stay<span style="color:#C9A86A;">Nest</span> Trust &amp; Curation</span>
                    </td>
                </tr>
                <tr>
                    <td style="padding:32px;">
                        <h2 style="margin:0 0 12px 0;font-size:20px;color:#141518;">${headline}</h2>
                        <p style="margin:0 0 16px 0;font-size:14.5px;line-height:1.6;color:#3F3F46;">Hello ${userName},<br><br>${bodyText}</p>
                        ${reasonHtml}
                        ${changeItemsHtml}
                        <p style="margin:24px 0 0 0;font-size:13px;color:#71717A;">Visit your StayNest Host Listings dashboard to review details or take next steps.</p>
                    </td>
                </tr>
            </table>
        </body>
        </html>`;

        const info = await mailClient.sendMail({
            from: `"StayNest Moderation" <${process.env.EMAIL_USER}>`,
            to: toEmail,
            subject,
            text: `${headline}\n\n${bodyText}${reason ? `\n\nNotes: ${reason}` : ""}`,
            html: htmlContent,
        });
        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error("[EmailService] Moderation email failed (non-fatal):", error.message);
        return { success: false, error: error.message };
    }
};

function escapeEmailHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

/**
 * Send "Your booking is cancelled" email to guest with host's cancellation reason
 */
export const sendBookingCancellationEmail = async ({
    toEmail,
    recipientRole = "guest",
    cancelledBy = "host",
    guestName = "Valued Guest",
    hostName = "Your StayNest Host",
    propertyTitle = "StayNest Accommodation",
    propertyCity = "",
    checkIn,
    checkOut,
    guests = 1,
    totalAmount = 0,
    paymentMethod = "",
    refunded = false,
    reason = "",
    bookingId = "",
    guestPhone = "",
}) => {
    try {
        if (!toEmail || shouldSkipOutboundEmail(toEmail)) {
            return { success: true, skipped: true };
        }
        const { user: smtpUser, pass: smtpPass } = getCleanEmailCredentials();
        if (!smtpUser || !smtpPass) {
            return { success: false, skipped: true, reason: "Email credentials missing" };
        }

        const mailClient = getTransporter();
        const appUrl = getAppBaseUrl();
        const checkInStr = checkIn
            ? new Date(checkIn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "";
        const checkOutStr = checkOut
            ? new Date(checkOut).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "";

        const safeGuest = escapeEmailHtml(guestName);
        const safeHost = escapeEmailHtml(hostName);
        const safeTitle = escapeEmailHtml(propertyTitle);
        const safeCity = escapeEmailHtml(propertyCity);
        const safeReason = escapeEmailHtml(reason || (cancelledBy === "guest" ? "Cancelled by guest" : "Cancelled by host"));
        const formattedAmt = Number(totalAmount || 0).toLocaleString("en-IN");
        const payLabel = String(paymentMethod || "Pay on Arrival").replace(/_/g, " ");
        const isHostAlert = recipientRole === "host";
        const recipientGreeting = isHostAlert ? safeHost : safeGuest;
        const cancelSentence = isHostAlert
            ? `Guest <strong>${safeGuest}</strong> has cancelled their reservation at <strong>${safeTitle}</strong>${safeCity ? ` (${safeCity})` : ""}.`
            : cancelledBy === "guest"
                ? `Your reservation at <strong>${safeTitle}</strong>${safeCity ? ` (${safeCity})` : ""} has been cancelled as requested.`
                : `Your reservation at <strong>${safeTitle}</strong>${safeCity ? ` (${safeCity})` : ""} has been cancelled by host <strong>${safeHost}</strong>.`;
        const ctaPath = isHostAlert ? "/host/bookings" : "/bookings";
        const ctaLabel = isHostAlert ? "Open Host Bookings &rarr;" : "View My Bookings &rarr;";

        const htmlContent = `
        <!DOCTYPE html>
        <html>
        <body style="margin:0;padding:24px;background:#FAF8F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1F2937;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #EAE5D9;border-radius:18px;overflow:hidden;">
                <tr>
                    <td style="background:linear-gradient(135deg,#103425 0%,#164E39 100%);padding:28px 34px;text-align:center;">
                        <span style="font-size:24px;font-weight:800;color:#FAF8F5;">Stay<span style="color:#D4AF6A;">Nest</span></span>
                        <p style="margin:6px 0 0;font-size:12px;color:#FCA5A5;letter-spacing:1.4px;text-transform:uppercase;font-weight:700;">Booking Cancellation Notice</p>
                    </td>
                </tr>
                <tr>
                    <td style="padding:32px 34px;">
                        <h2 style="margin:0 0 10px;font-size:21px;color:#991B1B;">${isHostAlert ? "Guest cancelled a booking" : "Your booking is cancelled"}</h2>
                        <p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:#374151;">
                            Namaste <strong>${recipientGreeting}</strong>,<br>
                            ${cancelSentence}
                        </p>

                        <div style="background:#FEF2F2;border-left:4px solid #DC2626;border-radius:8px;padding:14px 16px;margin:18px 0;">
                            <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#991B1B;margin-bottom:4px;">Cancellation Details</div>
                            <div style="font-size:14px;line-height:1.55;color:#1F2937;">${safeReason}</div>
                        </div>

                        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#FAF8F5;border:1px solid #EAE5D9;border-radius:12px;padding:14px 16px;margin:18px 0;font-size:13.5px;">
                            <tr><td style="padding:4px 0;color:#6B7280;">Booking ID</td><td align="right" style="padding:4px 0;font-weight:600;color:#111827;font-family:monospace;">${escapeEmailHtml(bookingId)}</td></tr>
                            <tr><td style="padding:4px 0;color:#6B7280;">Dates</td><td align="right" style="padding:4px 0;font-weight:600;color:#111827;">${escapeEmailHtml(checkInStr)} &ndash; ${escapeEmailHtml(checkOutStr)}</td></tr>
                            <tr><td style="padding:4px 0;color:#6B7280;">Guests</td><td align="right" style="padding:4px 0;font-weight:600;color:#111827;">${Number(guests || 1)} Guest(s)</td></tr>
                            ${guestPhone ? `<tr><td style="padding:4px 0;color:#6B7280;">Guest Phone</td><td align="right" style="padding:4px 0;font-weight:600;color:#111827;">${escapeEmailHtml(guestPhone)}</td></tr>` : ""}
                            <tr><td style="padding:4px 0;color:#6B7280;">Booking Total</td><td align="right" style="padding:4px 0;font-weight:600;color:#111827;">&#8377;${formattedAmt} (${escapeEmailHtml(payLabel)})</td></tr>
                            <tr><td style="padding:4px 0;color:#6B7280;">Payment Status</td><td align="right" style="padding:4px 0;font-weight:700;color:#143528;">${refunded ? "Refunded" : "Cancelled"}</td></tr>
                        </table>

                        <div style="margin-top:18px;text-align:center;">
                            <a href="${escapeEmailHtml(appUrl)}${ctaPath}" style="display:inline-block;background:#143528;color:#FAF8F5;text-decoration:none;padding:11px 22px;border-radius:10px;font-size:13.5px;font-weight:700;">${ctaLabel}</a>
                        </div>

                        <p style="margin:18px 0 0;font-size:13px;line-height:1.55;color:#6B7280;">
                            You can review reservation history anytime on StayNest or check your Messages inbox for updates.
                        </p>
                    </td>
                </tr>
            </table>
        </body>
        </html>`;

        const info = await mailClient.sendMail({
            from: `"StayNest Bookings" <${smtpUser}>`,
            to: toEmail,
            subject: isHostAlert
                ? `Booking cancelled by guest — ${propertyTitle}`
                : `Your booking is cancelled — ${propertyTitle}`,
            text: `Hello ${isHostAlert ? hostName : guestName},\n\nBooking (${bookingId}) for ${propertyTitle} (${checkInStr} to ${checkOutStr}, ${guests} guest(s)) has been cancelled (${cancelledBy === "guest" ? "cancelled by guest" : `by host ${hostName}`}).\n\nDetails: ${reason || "Cancelled"}\nTotal: ₹${formattedAmt} (${payLabel}) - ${refunded ? "Refunded" : "Cancelled"}\n\nView bookings: ${appUrl}${ctaPath}\nThank you,\nStayNest`,
            html: htmlContent,
        });
        console.log(`[EmailService] Cancellation email sent to ${toEmail}. Message ID: ${info.messageId}`);
        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error("[EmailService] Cancellation email failed (non-fatal):", error.message);
        return { success: false, error: error.message };
    }
};

/**
 * Send direct host-to-guest message email with complete booking details (fail-safe)
 */
export const sendHostGuestMessageEmail = async ({
    toEmail,
    guestName = "Valued Guest",
    hostName = "Your StayNest Host",
    hostEmail = "",
    propertyTitle = "StayNest Stay",
    propertyCity = "",
    bookingId = "",
    checkIn = null,
    checkOut = null,
    guests = 1,
    totalAmount = 0,
    paymentMethod = "",
    paymentStatus = "",
    guestPhone = "",
    messageText = "",
}) => {
    try {
        if (!toEmail || shouldSkipOutboundEmail(toEmail)) {
            return { success: true, skipped: true };
        }
        const { user: smtpUser, pass: smtpPass } = getCleanEmailCredentials();
        if (!smtpUser || !smtpPass) {
            return { success: false, skipped: true, reason: "Email credentials missing" };
        }

        const mailClient = getTransporter();
        const appUrl = getAppBaseUrl();
        const safeGuest = escapeEmailHtml(guestName);
        const safeHost = escapeEmailHtml(hostName);
        const safeTitle = escapeEmailHtml(propertyTitle);
        const safeCity = escapeEmailHtml(propertyCity);
        const safeMsg = escapeEmailHtml(messageText).replace(/\n/g, "<br>");
        const bookingRef = bookingId ? `#STAY-${String(bookingId).slice(-8).toUpperCase()}` : "";
        const checkInStr = checkIn
            ? new Date(checkIn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "";
        const checkOutStr = checkOut
            ? new Date(checkOut).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "";
        const formattedAmt = Number(totalAmount || 0).toLocaleString("en-IN");
        const payLabel = String(paymentMethod || "Pay on Arrival").replace(/_/g, " ");

        const detailRows = [
            bookingRef ? `<tr><td style="padding:4px 0;color:#6B7280;">Booking Ref</td><td align="right" style="padding:4px 0;font-family:monospace;font-weight:700;">${escapeEmailHtml(bookingRef)}</td></tr>` : "",
            `<tr><td style="padding:4px 0;color:#6B7280;">Listing</td><td align="right" style="padding:4px 0;font-weight:600;">${safeTitle}${safeCity ? ` (${safeCity})` : ""}</td></tr>`,
            checkInStr && checkOutStr ? `<tr><td style="padding:4px 0;color:#6B7280;">Dates</td><td align="right" style="padding:4px 0;font-weight:600;">${escapeEmailHtml(checkInStr)} &ndash; ${escapeEmailHtml(checkOutStr)}</td></tr>` : "",
            guests ? `<tr><td style="padding:4px 0;color:#6B7280;">Guests</td><td align="right" style="padding:4px 0;font-weight:600;">${Number(guests)} Guest(s)</td></tr>` : "",
            totalAmount ? `<tr><td style="padding:4px 0;color:#6B7280;">Booking Total</td><td align="right" style="padding:4px 0;font-weight:600;">&#8377;${formattedAmt} (${escapeEmailHtml(payLabel)}${paymentStatus ? ` &bull; ${escapeEmailHtml(String(paymentStatus).toUpperCase())}` : ""})</td></tr>` : "",
            guestPhone ? `<tr><td style="padding:4px 0;color:#6B7280;">Contact Phone</td><td align="right" style="padding:4px 0;font-weight:600;">${escapeEmailHtml(guestPhone)}</td></tr>` : "",
            hostEmail ? `<tr><td style="padding:4px 0;color:#6B7280;">Host Email</td><td align="right" style="padding:4px 0;font-weight:600;">${escapeEmailHtml(hostEmail)}</td></tr>` : "",
        ].filter(Boolean).join("");

        const info = await mailClient.sendMail({
            from: `"StayNest Messages" <${smtpUser}>`,
            to: toEmail,
            ...(hostEmail ? { replyTo: hostEmail } : {}),
            subject: `Message from ${hostName} — ${propertyTitle}${bookingRef ? ` (${bookingRef})` : ""}`,
            text: [
                `Namaste ${guestName},`,
                ``,
                `Your host ${hostName} sent you a message regarding ${propertyTitle}:`,
                `"${messageText}"`,
                ``,
                bookingRef ? `Booking Ref: ${bookingRef} (ID: ${bookingId})` : "",
                checkInStr && checkOutStr ? `Dates: ${checkInStr} - ${checkOutStr}` : "",
                guests ? `Guests: ${guests}` : "",
                totalAmount ? `Total: ₹${formattedAmt} (${payLabel}${paymentStatus ? ` - ${paymentStatus}` : ""})` : "",
                guestPhone ? `Guest Phone: ${guestPhone}` : "",
                hostEmail ? `Host Email: ${hostEmail}` : "",
                `Reply anytime in your StayNest Messages inbox: ${appUrl}/messages`,
            ].filter(Boolean).join("\n"),
            html: `
            <!DOCTYPE html>
            <html>
            <body style="margin:0;padding:24px;background:#FAF8F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1F2937;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #EAE5D9;border-radius:18px;overflow:hidden;">
                    <tr>
                        <td style="background:linear-gradient(135deg,#0B1C14 0%,#143528 100%);padding:24px 32px;text-align:center;">
                            <span style="font-size:23px;font-weight:800;color:#FAF8F5;">Stay<span style="color:#D4AF6A;">Nest</span></span>
                            <p style="margin:5px 0 0;font-size:11.5px;color:#D4AF6A;letter-spacing:1.4px;text-transform:uppercase;font-weight:700;">Host Message &amp; Booking Details</p>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:28px 32px;">
                            <h3 style="margin:0 0 8px;font-size:20px;color:#143528;">New message from ${safeHost}</h3>
                            <p style="margin:0 0 14px;color:#4B5563;font-size:14px;">Namaste ${safeGuest}, here is a message regarding your booking at <strong>${safeTitle}</strong>:</p>
                            <div style="background:#F4F8F5;border-left:4px solid #143528;padding:14px 16px;border-radius:8px;color:#111827;font-size:14.5px;line-height:1.6;margin-bottom:20px;">${safeMsg}</div>
                            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#FAF8F5;border:1px solid #EAE5D9;border-radius:12px;padding:12px 16px;font-size:13px;">
                                ${detailRows}
                            </table>
                            <div style="margin-top:20px;text-align:center;">
                                <a href="${escapeEmailHtml(appUrl)}/messages" style="display:inline-block;background:#143528;color:#FAF8F5;text-decoration:none;padding:11px 24px;border-radius:10px;font-size:13.5px;font-weight:700;">Reply in StayNest Inbox &rarr;</a>
                            </div>
                        </td>
                    </tr>
                </table>
            </body>
            </html>`,
        });
        console.log(`[EmailService] Host-guest email sent to ${toEmail}. Message ID: ${info.messageId}`);
        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error("[EmailService] Host-guest message email failed (non-fatal):", error.message);
        return { success: false, error: error.message };
    }
};


