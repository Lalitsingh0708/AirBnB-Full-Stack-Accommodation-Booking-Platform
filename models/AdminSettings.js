import mongoose from "mongoose";

const adminSettingsSchema = new mongoose.Schema(
    {
        key: {
            type: String,
            default: "global",
            unique: true,
        },
        requireDocumentVerificationBeforeApproval: {
            type: Boolean,
            default: false,
        },
        reReviewOnSignificantPropertyEdit: {
            type: Boolean,
            default: true,
        },
        reReviewOnSignificantExperienceEdit: {
            type: Boolean,
            default: true,
        },
        reReviewOnSignificantServiceEdit: {
            type: Boolean,
            default: true,
        },
        autoFlagReportsThreshold: {
            type: Number,
            min: 1,
            max: 50,
            default: 3,
        },
        emailNotificationsEnabled: {
            type: Boolean,
            default: true,
        },
        moderationGuidelinesNote: {
            type: String,
            trim: true,
            default: "Verify listing accuracy, location safety, authentic photography, and host credentials before approval.",
        },
        updatedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
    },
    { timestamps: true }
);

const AdminSettings = mongoose.models.AdminSettings || mongoose.model("AdminSettings", adminSettingsSchema);

export async function getGlobalAdminSettings() {
    let settings = await AdminSettings.findOne({ key: "global" });
    if (!settings) {
        settings = await AdminSettings.create({ key: "global" });
    }
    return settings;
}

export default AdminSettings;
