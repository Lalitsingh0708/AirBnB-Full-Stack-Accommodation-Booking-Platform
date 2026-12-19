import mongoose from "mongoose";
import { verificationDocumentSubSchema } from "./shared/moderationFields.js";

const previousAttemptSchema = new mongoose.Schema(
    {
        attemptNumber: { type: Number, required: true },
        submittedAt: { type: Date, default: null },
        reviewedAt: { type: Date, default: null },
        reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        status: { type: String, required: true },
        reason: { type: String, default: "" },
        notes: { type: String, default: "" },
    },
    { _id: false }
);

const hostVerificationSchema = new mongoose.Schema(
    {
        host: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            unique: true,
            index: true,
        },
        status: {
            type: String,
            enum: ["PENDING", "UNDER_REVIEW", "VERIFIED", "REJECTED", "ADDITIONAL_DOCS_REQUIRED"],
            default: "PENDING",
            index: true,
        },
        fullLegalName: {
            type: String,
            trim: true,
            default: "",
        },
        documentType: {
            type: String,
            enum: ["PASSPORT", "AADHAAR", "DRIVING_LICENSE", "PAN", "BUSINESS_REGISTRATION", "OTHER"],
            default: "PASSPORT",
        },
        documentNumberMasked: {
            type: String,
            trim: true,
            default: "",
        },
        documents: {
            type: [verificationDocumentSubSchema],
            default: [],
        },
        attemptNumber: {
            type: Number,
            default: 1,
        },
        submittedAt: {
            type: Date,
            default: Date.now,
        },
        reviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        reviewedAt: {
            type: Date,
            default: null,
        },
        rejectionReason: {
            type: String,
            trim: true,
            default: "",
        },
        requestedDocumentsNote: {
            type: String,
            trim: true,
            default: "",
        },
        adminNotes: {
            type: String,
            trim: true,
            default: "",
        },
        previousAttempts: {
            type: [previousAttemptSchema],
            default: [],
        },
    },
    { timestamps: true }
);

const HostVerification =
    mongoose.models.HostVerification || mongoose.model("HostVerification", hostVerificationSchema);

export default HostVerification;
