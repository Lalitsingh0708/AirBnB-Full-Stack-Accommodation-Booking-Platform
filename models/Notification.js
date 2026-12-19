import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
    {
        recipient: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        recipientRole: {
            type: String,
            enum: ["admin", "host", "guest"],
            default: "host",
        },
        type: {
            type: String,
            enum: [
                "LISTING_SUBMITTED",
                "LISTING_APPROVED",
                "LISTING_REJECTED",
                "CHANGES_REQUIRED",
                "LISTING_PUBLISHED",
                "LISTING_SUSPENDED",
                "LISTING_RESTORED",
                "VERIFICATION_SUBMITTED",
                "VERIFICATION_APPROVED",
                "VERIFICATION_REJECTED",
                "VERIFICATION_DOCS_REQUIRED",
                "REPORT_CREATED",
                "REPORT_RESOLVED",
                "BOOKING_CONFIRMED",
                "BOOKING_CANCELLED",
                "NEW_MESSAGE",
            ],
            required: true,
        },
        title: {
            type: String,
            required: true,
            trim: true,
        },
        message: {
            type: String,
            required: true,
            trim: true,
        },
        link: {
            type: String,
            default: "",
        },
        meta: {
            type: mongoose.Schema.Types.Mixed,
            default: {},
        },
        read: {
            type: Boolean,
            default: false,
            index: true,
        },
        readAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true }
);

notificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });

const Notification = mongoose.models.Notification || mongoose.model("Notification", notificationSchema);
export default Notification;
