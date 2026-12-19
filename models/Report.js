import mongoose from "mongoose";

const reportSchema = new mongoose.Schema(
    {
        targetType: {
            type: String,
            enum: ["listing", "host", "guest"],
            default: "listing",
        },
        listingCategory: {
            type: String,
            enum: ["property", "experience", "service", null],
            default: null,
        },
        listingId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            index: true,
        },
        legacyHomeId: {
            type: String,
            default: null,
        },
        listingTitle: {
            type: String,
            trim: true,
            default: "",
        },
        reportedHost: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
            index: true,
        },
        reporter: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        reporterName: {
            type: String,
            trim: true,
            default: "StayNest Guest",
        },
        reporterEmail: {
            type: String,
            trim: true,
            lowercase: true,
            default: "",
        },
        reasonCategory: {
            type: String,
            enum: [
                "INACCURATE_LISTING",
                "SAFETY_CONCERN",
                "SCAM_OR_FRAUD",
                "OFFENSIVE_CONTENT",
                "MISCONDUCT",
                "POLICY_VIOLATION",
                "OTHER",
            ],
            required: true,
        },
        severity: {
            type: String,
            enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
            default: "MEDIUM",
            index: true,
        },
        description: {
            type: String,
            required: [true, "Report details are required"],
            trim: true,
            maxlength: 2000,
        },
        status: {
            type: String,
            enum: ["OPEN", "INVESTIGATING", "RESOLVED", "DISMISSED"],
            default: "OPEN",
            index: true,
        },
        resolutionAction: {
            type: String,
            enum: ["NONE", "WARNING_ISSUED", "LISTING_SUSPENDED", "HOST_FLAGGED", "DISMISSED"],
            default: "NONE",
        },
        resolutionNotes: {
            type: String,
            trim: true,
            default: "",
        },
        handledBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        handledAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true }
);

reportSchema.index({ status: 1, createdAt: -1 });

const Report = mongoose.models.Report || mongoose.model("Report", reportSchema);
export default Report;
