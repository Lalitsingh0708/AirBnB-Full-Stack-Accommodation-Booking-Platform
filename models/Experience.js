import mongoose from "mongoose";
import { attachStatusNormalization, createModerationFields } from "./shared/moderationFields.js";
import { LISTING_STATUS } from "../utils/listingStatus.js";

const experienceSchema = new mongoose.Schema(
    {
        host: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        category: {
            type: String,
            required: [true, "Experience category is required"],
            enum: [
                "Art and design",
                "Fitness and wellness",
                "Food and drink",
                "History and culture",
                "Nature and outdoors",
            ],
        },
        subCategory: {
            type: String,
            trim: true,
            default: "",
        },
        yearsOfExperience: {
            type: Number,
            default: 5,
            min: 0,
            max: 75,
        },
        currentStep: {
            type: Number,
            default: 1,
            min: 1,
            max: 7,
        },
        hostIntroTitle: {
            type: String,
            trim: true,
            maxlength: [40, "Professional title cannot exceed 40 characters"],
            default: "",
        },
        hostQualifications: {
            type: String,
            trim: true,
            default: "",
        },
        hostRecognition: {
            type: String,
            trim: true,
            maxlength: [90, "Career highlight cannot exceed 90 characters"],
            default: "",
        },
        onlineProfiles: [
            {
                platform: {
                    type: String,
                    default: "website",
                },
                url: {
                    type: String,
                    trim: true,
                    default: "",
                },
            },
        ],
        hostResidentialAddress: {
            country: { type: String, default: "India" },
            flatHouse: { type: String, trim: true, default: "" },
            streetAddress: { type: String, trim: true, default: "" },
            landmark: { type: String, trim: true, default: "" },
            locality: { type: String, trim: true, default: "" },
            city: { type: String, trim: true, default: "" },
            state: { type: String, trim: true, default: "" },
            pinCode: { type: String, trim: true, default: "" },
        },
        isBusinessHosting: {
            type: Boolean,
            default: null,
        },
        title: {
            type: String,
            trim: true,
            maxlength: [100, "Title cannot exceed 100 characters"],
            default: "",
        },
        description: {
            type: String,
            trim: true,
            maxlength: [2000, "Description cannot exceed 2000 characters"],
            default: "",
        },
        location: {
            address: { type: String, default: "" },
            flatHouse: { type: String, trim: true, default: "" },
            streetAddress: { type: String, trim: true, default: "" },
            landmark: { type: String, trim: true, default: "" },
            locality: { type: String, trim: true, default: "" },
            city: { type: String, default: "" },
            state: { type: String, default: "" },
            pinCode: { type: String, trim: true, default: "" },
            country: { type: String, default: "India" },
            latitude: { type: Number, default: 28.6139 },
            longitude: { type: Number, default: 77.209 },
        },
        durationHours: {
            type: Number,
            min: 0.5,
            max: 24,
            default: 2,
        },
        maxGroupSize: {
            type: Number,
            min: 1,
            max: 50,
            default: 10,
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
        photos: {
            type: [String],
            default: [],
        },
        itinerary: [
            {
                title: { type: String, trim: true, default: "" },
                duration: { type: String, trim: true, default: "" },
                description: { type: String, trim: true, default: "" },
                photo: { type: String, trim: true, default: "" },
            },
        ],
        languages: {
            type: [String],
            default: ["English", "Hindi"],
        },
        itemsProvided: {
            type: [String],
            default: [],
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
            operatesVehicle: {
                type: String,
                enum: ["yes", "no", ""],
                default: "",
            },
            vehicleTypes: {
                type: [String],
                default: [],
            },
            thirdPartyTransport: {
                type: String,
                enum: ["yes", "no", ""],
                default: "",
            },
            agreedToTerms: {
                type: Boolean,
                default: false,
            },
        },
        whatToBring: {
            type: [String],
            default: [],
        },
        safetyInformation: {
            type: String,
            trim: true,
            default: "",
        },
        ...createModerationFields(LISTING_STATUS.DRAFT),
    },
    {
        timestamps: true,
    }
);

attachStatusNormalization(experienceSchema);

experienceSchema.index({ host: 1, status: 1 });
experienceSchema.index({ category: 1 });

const Experience = mongoose.models.Experience || mongoose.model("Experience", experienceSchema);

export default Experience;
