import mongoose from "mongoose";
import dns from "dns";

// Preserve OS DNS first (works on campus/corporate networks where 8.8.8.8 is blocked),
// and keep public DNS as a fallback if SRV lookup fails on restrictive ISPs/hotspots.
const INITIAL_OS_DNS = dns.getServers();
try {
    dns.setDefaultResultOrder("ipv4first");
} catch {}

const mongooseOptions = {
    serverSelectionTimeoutMS: 30000, // 30s timeout prevents transient failure on Wi-Fi/mobile hotspots
    socketTimeoutMS: 45000,
    connectTimeoutMS: 30000,
    family: 4, // Enforce IPv4 to avoid IPv6 ISP routing failures
};

let isConnecting = false;

const connectDB = async (retryCount = 0) => {
    if (isConnecting || mongoose.connection.readyState === 1) return;
    isConnecting = true;

    try {
        const conn = await mongoose.connect(process.env.MONGODB_URI, mongooseOptions);
        console.log(`MongoDB connected: ${conn.connection.host}`);
        isConnecting = false;
    } catch (err) {
        isConnecting = false;
        console.error(`MongoDB connection failed (Attempt ${retryCount + 1}):`, err.message);

        if (err.message && err.message.includes("querySrv")) {
            try {
                const useFallback = retryCount % 2 === 0;
                dns.setServers(useFallback ? ["8.8.8.8", "8.8.4.4", "1.1.1.1"] : INITIAL_OS_DNS);
            } catch {}
        }

        // Auto-retry without crashing the whole application process
        const delay = Math.min(10000, 3000 * Math.pow(1.5, retryCount));
        console.log(`[MongoDB] Re-attempting connection in ${Math.round(delay / 1000)} seconds...`);
        setTimeout(() => connectDB(retryCount + 1), delay);
    }
};

mongoose.connection.on("disconnected", () => {
    console.warn("[MongoDB] Lost connection to Atlas cluster. Attempting to reconnect...");
    connectDB();
});

mongoose.connection.on("error", (err) => {
    console.error("[MongoDB] Connection error event:", err.message);
});

export default connectDB;
