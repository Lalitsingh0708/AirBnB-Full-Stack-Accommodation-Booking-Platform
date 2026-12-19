import mongoose from "mongoose";

const approvalHistorySchema = new mongoose.Schema(
    {
        listingId: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
            index: true,
        },
        listingCategory: {
            type: String,
            enum: ["property", "experience", "service"],
            required: true,
            index: true,
        },
        listingTitle: {
            type: String,
            trim: true,
            default: "Untitled Listing",
        },
        host: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        admin: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        actor: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        actorRole: {
            type: String,
            enum: ["admin", "host", "system"],
            required: true,
        },
        action: {
            type: String,
            enum: [
                "SUBMITTED",
                "UNDER_REVIEW",
                "APPROVED",
                "REJECTED",
                "CHANGES_REQUIRED",
                "RESUBMITTED",
                "PUBLISHED",
                "SUSPENDED",
                "RESTORED",
                "RE_REVIEW_TRIGGERED",
                "DOC_VERIFIED",
                "DOC_FLAGGED",
            ],
            required: true,
            index: true,
        },
        fromStatus: {
            type: String,
            default: null,
        },
        toStatus: {
            type: String,
            required: true,
        },
        reason: {
            type: String,
            trim: true,
            default: "",
        },
        adminNotes: {
            type: String,
            trim: true,
            default: "",
        },
        requestedChanges: {
            type: [mongoose.Schema.Types.Mixed],
            default: [],
        },
        reviewVersion: {
            type: Number,
            default: 1,
        },
    },
    { timestamps: true }
);

approvalHistorySchema.index({ listingCategory: 1, listingId: 1, createdAt: -1 });

const ApprovalHistory =
    mongoose.models.ApprovalHistory || mongoose.model("ApprovalHistory", approvalHistorySchema);

export default ApprovalHistory;
