import mongoose from "mongoose";

const messageSubSchema = new mongoose.Schema(
    {
        sender: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        senderRole: {
            type: String,
            enum: ["guest", "host", "admin"],
            default: "guest",
        },
        text: {
            type: String,
            required: true,
            trim: true,
        },
        read: {
            type: Boolean,
            default: false,
        },
        readAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

const conversationSchema = new mongoose.Schema(
    {
        guest: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        host: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        // Canonical listing-centric identifiers
        listingId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            index: true,
        },
        listingType: {
            type: String,
            enum: ["property", "experience", "service"],
            default: "property",
            index: true,
        },
        legacyListingId: {
            type: String,
            default: null,
            index: true,
        },
        listingTitle: {
            type: String,
            default: "StayNest Listing",
        },
        listingThumbnail: {
            type: String,
            default: "",
        },

        // Legacy compatibility fields preserved for older queries/data
        property: {
            type: String,
            default: "",
        },
        propertyTitle: {
            type: String,
            default: "StayNest Accommodation",
        },
        propertyPhoto: {
            type: String,
            default: "",
        },

        booking: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Booking",
            default: null,
        },
        messages: [messageSubSchema],
        lastMessage: {
            type: String,
            default: "",
        },
        lastMessageAt: {
            type: Date,
            default: Date.now,
        },
        unreadByHost: {
            type: Number,
            default: 0,
        },
        unreadByGuest: {
            type: Number,
            default: 0,
        },
        hostLastReadAt: {
            type: Date,
            default: null,
        },
        guestLastReadAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

// Fast inbox lookup indexes
conversationSchema.index({ host: 1, listingType: 1, listingId: 1, lastMessageAt: -1 });
conversationSchema.index({ guest: 1, lastMessageAt: -1 });

// Enforce uniqueness per (host, guest, listingId, listingType) whenever listingId is present
conversationSchema.index(
    { host: 1, guest: 1, listingId: 1, listingType: 1 },
    {
        unique: true,
        partialFilterExpression: { listingId: { $type: "objectId" } },
    }
);

const Conversation = mongoose.models.Conversation || mongoose.model("Conversation", conversationSchema);
export default Conversation;
