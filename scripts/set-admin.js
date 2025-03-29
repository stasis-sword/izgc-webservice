const admin = require('firebase-admin');
const serviceAccount = require('../service-account.json');

// Initialize Firebase Admin
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});

async function setAdmin(email) {
    try {
        // Get user by email
        const user = await admin.auth().getUserByEmail(email);
        
        // Set admin claim
        await admin.auth().setCustomUserClaims(user.uid, { admin: true });
        
        console.log(`Successfully set admin claim for ${email}`);
        process.exit(0);
    } catch (error) {
        console.error('Error setting admin claim:', error);
        process.exit(1);
    }
}

// Get email from command line argument
const email = process.argv[2];
if (!email) {
    console.error('Please provide an email address');
    process.exit(1);
}

setAdmin(email); 