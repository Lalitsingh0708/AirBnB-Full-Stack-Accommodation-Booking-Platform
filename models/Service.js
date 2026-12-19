import mongoose from "mongoose";
import { attachStatusNormalization, createModerationFields } from "./shared/moderationFields.js";
import { LISTING_STATUS } from "../utils/listingStatus.js";

const serviceSchema = new mongoose.Schema(
    {
        host: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        category: {
            type: String,
            required: [true, "Service category is required"],
            enum: [
                "Catering",
                "Chef",
                "Hairstyling",
                "Make-up",
                "Massage",
                "Personal training",
                "Photography",
                "Prepared meals",
                "Spa treatments"
            ],
        },
        title: {
            type: String,
            trim: true,
            default: "",
        },
        description: {
            type: String,
            trim: true,
            default: "",
        },
        price: {
            type: Number,
            min: 0,
            default: 999,
        },
        photos: {
            type: [String],
            default: [],
        },
        location: {
            city: { type: String, default: "" },
            state: { type: String, default: "" },
            country: { type: String, default: "India" },
            address: { type: String, default: "" },
            lat: { type: Number, default: null },
            lng: { type: Number, default: null },
        },
        serviceProvisionType: {
            travelToGuests: { type: Boolean, default: false },
            guestsComeToYou: { type: Boolean, default: false },
        },
        serviceArea: {
            startingLocation: { type: String, default: "" },
            maxDriveTimeMinutes: { type: Number, default: 30 },
            lat: { type: Number, default: null },
            lng: { type: Number, default: null },
        },
        meetingPlace: {
            address: { type: String, default: "" },
            lat: { type: Number, default: null },
            lng: { type: Number, default: null },
        },
        yearsOfExperience: {
            type: Number,
            default: 10,
            min: 0,
            max: 100,
        },
        qualifications: {
            type: [String],
            default: [],
        },
        hostExperience: {
            type: String,
            default: "",
            trim: true,
        },
        hostDegree: {
            type: String,
            default: "",
            trim: true,
        },
        hostCareerHighlight: {
            type: String,
            default: "",
            trim: true,
        },
        onlineProfiles: [
            {
                platform: { type: String, default: "" },
                url: { type: String, default: "" },
            }
        ],
        businessType: {
            type: String,
            default: "",
        },
        hostResidentialAddress: {
            country: { type: String, default: "India" },
            flatHouse: { type: String, default: "" },
            streetAddress: { type: String, default: "" },
            landmark: { type: String, default: "" },
            locality: { type: String, default: "" },
            city: { type: String, default: "" },
            state: { type: String, default: "" },
            pinCode: { type: String, default: "" },
        },
        isBusinessHosting: {
            type: Boolean,
            default: null,
        },
        offerings: [
            {
                title: { type: String, trim: true, default: "" },
                description: { type: String, trim: true, default: "" },
                duration: { type: String, trim: true, default: "" },
                photo: { type: String, trim: true, default: "" },
            },
        ],
        maxGroupSize: {
            type: Number,
            min: 1,
            max: 50,
            default: 5,
        },
        pricePerGuest: {
            type: Number,
            min: 0,
            default: 999,
        },
        privateGroupMinimum: {
            type: Number,
            min: 0,
            default: 0,
        },
        itemsProvided: {
            type: [String],
            default: [],
        },
        languages: {
            type: [String],
            default: ["English", "Hindi"],
        },
        discounts: {
            limitedTime: {
                enabled: { type: Boolean, default: false },
                percentage: { type: Number, min: 0, max: 100, default: 20 },
            },
            earlyBird: {
                enabled: { type: Boolean, default: false },
                percentage: { type: Number, min: 0, max: 100, default: 20 },
            },
            largeGroup: {
                enabled: { type: Boolean, default: false },
                minGuests: { type: Number, min: 1, default: 4 },
                percentage: { type: Number, min: 0, max: 100, default: 10 },
            },
        },
        legalQuestions: {
            hasLicenseOrPermit: { type: String, default: "" },
            certificationTypes: { type: [String], default: [] },
            bringsEquipmentOrConsumables: { type: String, default: "" },
            agreedToTerms: { type: Boolean, default: false },
        },
        currentStep: {
            type: Number,
            default: 1,
        },
        availabilitySummary: {
            type: String,
            trim: true,
            default: "Available daily by appointment",
        },
        ...createModerationFields(LISTING_STATUS.DRAFT),
    },
    {
        timestamps: true,
    }
);

attachStatusNormalization(serviceSchema);

serviceSchema.index({ host: 1, status: 1 });
serviceSchema.index({ category: 1 });

const Service = mongoose.models.Service || mongoose.model("Service", serviceSchema);
export default Service;
