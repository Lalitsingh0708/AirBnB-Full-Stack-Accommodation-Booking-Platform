import mongoose from "mongoose";
import { LEGACY_AND_CANONICAL_STATUSES, LISTING_STATUS, normalizeListingStatus } from "../../utils/listingStatus.js";

export const verificationDocumentSubSchema = new mongoose.Schema(
    {
        docId: {
            type: String,
            required: true,
        },
        docType: {
            type: String,
            enum: ["PROPERTY_DEED", "SAFETY_CERTIFICATE", "LICENSE_PERMIT", "IDENTITY_PROOF", "INSURANCE", "QUALIFICATION", "OTHER"],
            default: "OTHER",
        },
        label: {
            type: String,
            trim: true,
            default: "Supporting Document",
        },
        originalName: {
            type: String,
            required: true,
        },
        mimeType: {
            type: String,
            required: true,
        },
        sizeBytes: {
            type: Number,
            default: 0,
        },
        storageKey: {
            type: String,
            required: true,
        },
        uploadedAt: {
            type: Date,
            default: Date.now,
        },
        uploadedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        status: {
            type: String,
            enum: ["PENDING", "VERIFIED", "REQUIRES_ATTENTION"],
            default: "PENDING",
        },
        verifiedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        verifiedAt: {
            type: Date,
            default: null,
        },
        adminNote: {
            type: String,
            trim: true,
            default: "",
        },
    },
    { _id: false }
);

export const requestedChangeSubSchema = new mongoose.Schema(
    {
        field: {
            type: String,
            trim: true,
            default: "General",
        },
        message: {
            type: String,
            required: true,
            trim: true,
        },
        resolved: {
            type: Boolean,
            default: false,
        },
    },
    { _id: false }
);

export function createModerationFields(defaultStatus = LISTING_STATUS.DRAFT) {
    return {
        status: {
            type: String,
            enum: LEGACY_AND_CANONICAL_STATUSES,
            default: defaultStatus,
            index: true,
        },
        submittedAt: {
            type: Date,
            default: null,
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
        approvedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        approvedAt: {
            type: Date,
            default: null,
        },
        publishedAt: {
            type: Date,
            default: null,
        },
        rejectionReason: {
            type: String,
            trim: true,
            default: null,
        },
        adminNotes: {
            type: String,
            trim: true,
            default: "",
        },
        requestedChanges: {
            type: [requestedChangeSubSchema],
            default: [],
        },
        suspensionReason: {
            type: String,
            trim: true,
            default: null,
        },
        suspendedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        suspendedAt: {
            type: Date,
            default: null,
        },
        preSuspensionStatus: {
            type: String,
            default: null,
        },
        restoredBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        restoredAt: {
            type: Date,
            default: null,
        },
        reviewVersion: {
            type: Number,
            default: 1,
        },
        verificationDocs: {
            type: [verificationDocumentSubSchema],
            default: [],
        },
    };
}

export function attachStatusNormalization(schema) {
    schema.pre("save", function () {
        if (this.status) {
            this.status = normalizeListingStatus(this.status);
        }
    });
}
