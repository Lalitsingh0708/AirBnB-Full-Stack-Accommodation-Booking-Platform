import mongoose from "mongoose";

const bookingSchema = new mongoose.Schema(
    {
        property: {
            type: String,
            required: true,
        },
        guest: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        host: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        checkIn: {
            type: Date,
            required: [true, "Check-in date is required"],
        },
        checkOut: {
            type: Date,
            required: [true, "Check-out date is required"],
        },
        checkInAt: {
            type: Date,
            default: null,
        },
        checkedInBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        checkOutAt: {
            type: Date,
            default: null,
        },
        checkedOutBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        guests: {
            type: Number,
            required: [true, "Number of guests is required"],
            min: [1, "At least 1 guest required"],
        },
        totalNights: {
            type: Number,
            required: true,
        },
        pricePerNight: {
            type: Number,
            required: true,
        },
        serviceFee: {
            type: Number,
            default: 450,
        },
        couponCode: {
            type: String,
            default: null,
        },
        discountAmount: {
            type: Number,
            default: 0,
        },
        totalAmount: {
            type: Number,
            required: true,
        },
        status: {
            type: String,
            enum: ["confirmed", "cancelled", "completed"],
            default: "confirmed",
        },
        paymentMethod: {
            type: String,
            enum: ["upi", "card", "netbanking", "pay_on_arrival", "razorpay"],
            default: "razorpay",
        },
        paymentStatus: {
            type: String,
            enum: ["pending", "paid", "refunded"],
            default: "paid",
        },
        razorpayOrderId: {
            type: String,
            default: null,
        },
        razorpayPaymentId: {
            type: String,
            default: null,
        },
        razorpaySignature: {
            type: String,
            default: null,
        },
        specialRequests: {
            type: String,
            default: "",
        },
        // Snapshot of property title at time of booking
        propertyTitle: {
            type: String,
            required: true,
        },
        propertyCity: {
            type: String,
            required: true,
        },
        propertyPhoto: {
            type: String,
            default: null,
        },
        cancellationReason: {
            type: String,
            trim: true,
            default: null,
        },
        cancelledBy: {
            type: String,
            enum: ["guest", "host", "admin", null],
            default: null,
        },
        cancelledAt: {
            type: Date,
            default: null,
        },
        checkedInAt: {
            type: Date,
            default: null,
        },
        checkedOutAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

// Validate checkout is after checkin
bookingSchema.pre("save", function () {
    if (this.checkOut <= this.checkIn) {
        throw new Error("Check-out date must be after check-in date");
    }
});

const Booking = mongoose.model("Booking", bookingSchema);
export default Booking;
