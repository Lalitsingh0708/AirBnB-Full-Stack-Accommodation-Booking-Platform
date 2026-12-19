import mongoose from "mongoose";

const auditLogSchema = new mongoose.Schema(
    {
        actor: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        actorEmail: {
            type: String,
            required: true,
            lowercase: true,
            trim: true,
        },
        actorRole: {
            type: String,
            default: "admin",
        },
        action: {
            type: String,
            required: true,
            index: true,
        },
        targetType: {
            type: String,
            enum: ["property", "experience", "service", "host_verification", "report", "document", "settings", "user"],
            required: true,
            index: true,
        },
        targetId: {
            type: String,
            required: true,
        },
        targetLabel: {
            type: String,
            trim: true,
            default: "",
        },
        summary: {
            type: String,
            required: true,
            trim: true,
        },
        details: {
            type: mongoose.Schema.Types.Mixed,
            default: {},
        },
        ipAddress: {
            type: String,
            default: "",
        },
        userAgent: {
            type: String,
            default: "",
        },
    },
    { timestamps: true }
);

auditLogSchema.index({ createdAt: -1 });

const AuditLog = mongoose.models.AuditLog || mongoose.model("AuditLog", auditLogSchema);
export default AuditLog;
