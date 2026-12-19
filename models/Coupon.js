import mongoose from "mongoose";

const couponSchema = new mongoose.Schema(
    {
        code: {
            type: String,
            required: true,
            unique: true,
            uppercase: true,
            trim: true,
        },
        description: {
            type: String,
            default: "",
        },
        discountType: {
            type: String,
            enum: ["percent", "flat"],
            default: "percent",
        },
        value: {
            type: Number,
            required: true,
            min: 1,
        },
        maxDiscount: {
            type: Number,
            default: 0,
        },
        minOrderAmount: {
            type: Number,
            default: 0,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        expiresAt: {
            type: Date,
            default: null,
        },
        usedCount: {
            type: Number,
            default: 0,
        },
    },
    { timestamps: true }
);

const Coupon = mongoose.models.Coupon || mongoose.model("Coupon", couponSchema);

const DEFAULT_COUPONS = [
    {
        code: "STAY10",
        description: "10% instant savings (up to ₹2,000 off)",
        discountType: "percent",
        value: 10,
        maxDiscount: 2000,
        minOrderAmount: 1000,
        isActive: true,
    },
    {
        code: "WELCOME500",
        description: "Flat ₹500 off on bookings ₹2,000+",
        discountType: "flat",
        value: 500,
        maxDiscount: 500,
        minOrderAmount: 2000,
        isActive: true,
    },
    {
        code: "LUXURY15",
        description: "15% off luxury stays ₹8,000+ (up to ₹4,000 off)",
        discountType: "percent",
        value: 15,
        maxDiscount: 4000,
        minOrderAmount: 8000,
        isActive: true,
    },
];

let couponsSeeded = false;

export async function ensureDefaultCoupons() {
    if (couponsSeeded || mongoose.connection.readyState !== 1) return;
    try {
        const count = await Coupon.estimatedDocumentCount();
        if (count === 0) {
            await Coupon.insertMany(DEFAULT_COUPONS, { ordered: false }).catch(() => {});
        }
        couponsSeeded = true;
    } catch {}
}

/**
 * Validates a promo code against an order total and returns server-calculated discount details.
 */
export async function resolveAndComputeCoupon(rawCode, baseTotalAmount) {
    const baseTotal = Math.max(0, Math.round(Number(baseTotalAmount) || 0));
    const cleanCode = String(rawCode || "").trim().toUpperCase();
    if (!cleanCode) {
        return { valid: false, applied: false, code: "", discountAmount: 0, finalAmount: baseTotal, message: "" };
    }

    await ensureDefaultCoupons();

    let coupon = null;
    if (mongoose.connection.readyState === 1) {
        coupon = await Coupon.findOne({ code: cleanCode, isActive: true }).lean().catch(() => null);
    } else {
        coupon = DEFAULT_COUPONS.find((c) => c.code === cleanCode && c.isActive) || null;
    }

    if (!coupon) {
        return { valid: false, applied: false, code: cleanCode, discountAmount: 0, finalAmount: baseTotal, message: "Invalid or inactive promo code." };
    }

    if (coupon.expiresAt && new Date() > new Date(coupon.expiresAt)) {
        return { valid: false, applied: false, code: cleanCode, discountAmount: 0, finalAmount: baseTotal, message: "This promo code has expired." };
    }

    if (coupon.minOrderAmount && baseTotal < coupon.minOrderAmount) {
        return {
            valid: false,
            applied: false,
            code: cleanCode,
            discountAmount: 0,
            finalAmount: baseTotal,
            message: `Minimum booking total of ₹${coupon.minOrderAmount.toLocaleString("en-IN")} required for ${cleanCode}.`,
        };
    }

    let discountAmount = 0;
    if (coupon.discountType === "percent") {
        discountAmount = Math.round((baseTotal * Number(coupon.value || 0)) / 100);
        if (coupon.maxDiscount > 0) {
            discountAmount = Math.min(discountAmount, coupon.maxDiscount);
        }
    } else {
        discountAmount = Math.round(Number(coupon.value || 0));
    }
    discountAmount = Math.max(0, Math.min(discountAmount, Math.max(0, baseTotal - 100)));
    const finalAmount = Math.max(100, baseTotal - discountAmount);

    return {
        valid: true,
        applied: discountAmount > 0,
        code: coupon.code,
        description: coupon.description,
        discountAmount,
        finalAmount,
        message: `${coupon.code} applied! You saved ₹${discountAmount.toLocaleString("en-IN")}.`,
    };
}

export default Coupon;
