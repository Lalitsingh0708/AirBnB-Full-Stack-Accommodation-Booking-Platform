import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import paths from '../utils/pathUtil.js';
import connectDB from '../config/db.js';
import User from '../models/User.js';
import Property from '../models/Property.js';
import Experience from '../models/Experience.js';
import Service from '../models/Service.js';

dotenv.config();

async function waitForConnection(timeoutMs = 35000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for MongoDB connection.");
        await new Promise((r) => setTimeout(r, 250));
    }
}

async function transferOwnership() {
    console.log("Connecting to MongoDB Atlas...");
    await connectDB();
    await waitForConnection();
    console.log("Connected to MongoDB successfully.");

    const targetEmail = "lalitbaghel0708@gmail.com";
    let targetUser = await User.findOne({ email: targetEmail });

    if (!targetUser) {
        console.log(`User ${targetEmail} not found in DB! Searching case-insensitively...`);
        targetUser = await User.findOne({ email: { $regex: new RegExp(`^${targetEmail}$`, 'i') } });
    }

    if (!targetUser) {
        console.log(`Creating user for ${targetEmail}...`);
        targetUser = new User({
            name: "Lalit Baghel",
            email: targetEmail,
            role: "host",
            isEmailVerified: true,
            isPhoneVerified: true,
            status: "approved"
        });
        await targetUser.save();
        console.log("Created user with ID:", targetUser._id.toString());
    } else {
        console.log(`Found target user: ${targetUser.name} (${targetUser._id})`);
        await User.collection.updateOne(
            { _id: targetUser._id },
            {
                $set: {
                    role: "host",
                    userType: "host",
                    isApproved: true,
                    isEmailVerified: true,
                    isActive: true,
                    "hostProfile.isApproved": true,
                },
            }
        );
        targetUser = await User.findById(targetUser._id);
        await targetUser.save();
        console.log("Verified user role is host.");
    }

    const hostId = targetUser._id.toString();
    const hostName = targetUser.name || "Lalit Baghel";

    // 1. Update all properties in MongoDB Property collection
    const propertyUpdateResult = await Property.updateMany(
        {},
        {
            $set: {
                host: targetUser._id,
                status: "PUBLISHED",
                isAvailable: true
            }
        }
    );
    console.log(`Updated MongoDB Property collection: ${propertyUpdateResult.modifiedCount} documents matched & updated.`);

    const [expResult, svcResult] = await Promise.all([
        Experience.updateMany({}, { $set: { host: targetUser._id } }),
        Service.updateMany({}, { $set: { host: targetUser._id } }),
    ]);
    console.log(`Updated Experience owner: ${expResult.matchedCount}, Service owner: ${svcResult.matchedCount}`);

    // 2. Update all homes in data/homes.json
    const homesFilePath = path.join(paths, 'data', 'homes.json');
    if (fs.existsSync(homesFilePath)) {
        const raw = fs.readFileSync(homesFilePath, 'utf8');
        const homes = JSON.parse(raw || '[]');
        console.log(`Found ${homes.length} homes in data/homes.json.`);

        const updatedHomes = homes.map(home => {
            return {
                ...home,
                hostId: hostId,
                hostName: hostName
            };
        });

        fs.writeFileSync(homesFilePath, JSON.stringify(updatedHomes, null, 4));
        console.log(`Updated all ${updatedHomes.length} homes in data/homes.json with hostId: ${hostId} (${hostName}).`);
    } else {
        console.log("data/homes.json not found.");
    }

    console.log("\n==========================================");
    console.log(`SUCCESS! All stays are now owned by ${targetEmail} (ID: ${hostId}).`);
    console.log("==========================================");

    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(0);
}

transferOwnership().catch(async (err) => {
    console.error("Error transferring ownership:", err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
