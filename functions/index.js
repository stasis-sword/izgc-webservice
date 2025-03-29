const functions = require('firebase-functions');
const admin = require('firebase-admin');
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Initialize Firebase Admin
admin.initializeApp();

// Set up Express app for API routes
const app = express();

// Enable CORS for all routes
app.use(cors({
    origin: true,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

// Parse JSON bodies
app.use(express.json());

// imp_tools API endpoint
const IMP_TOOLS_API = process.env.IMP_TOOLS_API || 'https://imp-tools-service-xxxxxxxxxxxx-uc.a.run.app';

// Middleware to verify admin status
const verifyAdmin = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'No authentication token provided' });
        }

        const idToken = authHeader.split('Bearer ')[1];
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        
        // Check if user has admin claim
        if (!decodedToken.admin) {
            console.log(`User ${decodedToken.email} attempted admin action but is not an admin`);
            return res.status(403).json({ error: 'User is not an admin' });
        }

        req.user = decodedToken;
        next();
    } catch (error) {
        console.error('Error verifying admin:', error);
        res.status(401).json({ error: 'Invalid authentication token' });
    }
};

// Setup initial admin user
app.post('/setupInitialAdmin', verifyAdmin, async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) {
            return res.status(400).json({ error: 'Email is required' });
        }

        const user = await admin.auth().getUserByEmail(email);
        await admin.auth().setCustomUserClaims(user.uid, { admin: true });

        res.json({ message: `Successfully set admin claim for ${email}` });
    } catch (error) {
        console.error('Error setting up admin:', error);
        res.status(500).json({ error: 'Failed to set up admin user' });
    }
});

// List all admin users
app.get('/listAdmins', verifyAdmin, async (req, res) => {
    try {
        const users = await admin.auth().listUsers();
        const adminUsers = users.users
            .filter(user => user.customClaims && user.customClaims.admin)
            .map(user => ({
                uid: user.uid,
                email: user.email,
                displayName: user.displayName
            }));

        res.json({ admins: adminUsers });
    } catch (error) {
        console.error('Error listing admins:', error);
        res.status(500).json({ error: 'Failed to list admin users' });
    }
});

// Export the Express app as a Firebase Function
exports.api = functions.https.onRequest(app);

// Admin check endpoint
exports.checkAdmin = functions.https.onRequest(async (req, res) => {
    try {
        // Allow OPTIONS requests for CORS
        if (req.method === 'OPTIONS') {
            res.set('Access-Control-Allow-Origin', '*');
            res.set('Access-Control-Allow-Methods', 'GET, POST');
            res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
            res.status(204).send('');
            return;
        }

        // Set CORS headers for the actual request
        res.set('Access-Control-Allow-Origin', '*');
        
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'No authentication token provided' });
        }

        const idToken = authHeader.split('Bearer ')[1];
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        
        if (decodedToken.admin) {
            return res.json({ isAdmin: true });
        } else {
            return res.json({ isAdmin: false });
        }
    } catch (error) {
        console.error('Error checking admin status:', error);
        res.status(500).json({ error: 'Failed to check admin status', details: error.message });
    }
});

// Generate bundles endpoint
exports.generateBundles = functions.https.onRequest(async (req, res) => {
    try {
        // Verify admin permissions first
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'No authentication token provided' });
        }

        const idToken = authHeader.split('Bearer ')[1];
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        
        if (!decodedToken.admin) {
            return res.status(403).json({ error: 'User is not an admin' });
        }

        // Call the imp_tools API to generate bundles
        const response = await axios.post(`${IMP_TOOLS_API}/generate-all-bundles`, {
            year: req.body?.year || new Date().getFullYear()
        });

        // Return the response from imp_tools
        res.json({
            success: true,
            message: 'Bundles generated successfully',
            data: response.data
        });
    } catch (error) {
        console.error('Error generating bundles:', error);
        res.status(500).json({ 
            error: 'Failed to generate bundles', 
            details: error.response?.data || error.message
        });
    }
});

// // Scheduled function to generate bundles daily
// exports.scheduledGenerateBundles = functions.pubsub.schedule('0 0 * * *')
//     .timeZone('America/New_York')
//     .onRun(async (context) => {
//         try {
//             console.log('Starting scheduled bundle generation');
            
//             // Call the imp_tools API to generate bundles
//             const response = await axios.post(`${IMP_TOOLS_API}/generate-all-bundles`, {
//                 year: new Date().getFullYear()
//             });
            
//             console.log('Bundles generated successfully:', response.data);
            
//             return null;
//         } catch (error) {
//             console.error('Error in scheduled bundle generation:', error);
//             throw error; // This will trigger retries based on the retry_count in firebase.json
//         }
//     }); 