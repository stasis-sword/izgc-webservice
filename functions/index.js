const functions = require('firebase-functions');
const admin = require('firebase-admin');
const express = require('express');
const cors = require('cors');
const axios = require('axios');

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

// set with `firebase functions:config:set` in CLI
// TODO: set up loading from local env for emulators
// Lazy-load config to avoid issues during deployment analysis
function getConfig() {
    try {
        return functions.config();
    } catch (error) {
        console.warn('Error accessing functions.config():', error);
        return {};
    }
}

function getImpToolsApi() {
    return getConfig().imp_tools?.api;
}

// Cloud Run ID token audiences must be the service root URL (scheme + host), not a path.
function getImpToolsAudience() {
    const impToolsApi = getImpToolsApi();
    if (!impToolsApi) return null;
    try {
        const parsed = new URL(impToolsApi);
        return parsed.origin;
    } catch (error) {
        console.warn(`Invalid IMP_TOOLS_API URL "${impToolsApi}", using raw value as audience`);
        return impToolsApi;
    }
}

// Helper function to format file size
function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    else if (bytes < 1048576) return (bytes / 1024).toFixed(2) + ' KB';
    else return (bytes / 1048576).toFixed(2) + ' MB';
}

// Helper function to verify admin status
async function verifyAdminToken(idToken) {
    try {
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        return {
            success: true,
            isAdmin: decodedToken.admin || false,
            user: decodedToken,
            message: decodedToken.admin ? "User is an admin" : "User is not an admin"
        };
    } catch (error) {
        console.error('Error verifying admin token:', error);
        return {
            success: false,
            isAdmin: false,
            user: null,
            message: "Invalid authentication token"
        };
    }
}

// Middleware to verify admin status
const verifyAdmin = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'No authentication token provided' });
        }

        const idToken = authHeader.split('Bearer ')[1];
        const result = await verifyAdminToken(idToken);
        
        if (!result.success) {
            return res.status(401).json({ error: result.message });
        }
        
        if (!result.isAdmin) {
            console.log(`User ${result.user.email} attempted admin action but is not an admin`);
            return res.status(403).json({ error: 'User is not an admin' });
        }

        req.user = result.user;
        next();
    } catch (error) {
        console.error('Error in verifyAdmin middleware:', error);
        res.status(401).json({ error: 'Invalid authentication token' });
    }
};

// Add admin user
app.post('/api/add-admin', verifyAdmin, async (req, res) => {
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
app.get('/api/list-admins', verifyAdmin, async (req, res) => {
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

// List bundles from Firebase Storage
app.get('/api/list-bundles', async (req, res) => {
    try {
        console.log('listBundles endpoint called - checking for bundle files in Storage');
        
        // Get a reference to the storage bucket
        const bucket = admin.storage().bucket();
        
        // List all files in the bundles directory
        const [files] = await bucket.getFiles({
            prefix: 'bundles/',
            delimiter: '/'
        });
        
        console.log(`Found ${files.length} files in Storage bundles directory`);
        
        // Process the files into bundle information
        const bundles = files
            .filter(file => file.name.endsWith('.json'))
            .map(file => {
                const filename = file.name.split('/').pop();
                const name = filename.replace('.json', '');
                
                // Parse the filename to extract information
                // Format is typically: imps_username_trophiesYYYY.json
                let collection_path = name.replace(/_/g, '/');
                let year = new Date().getFullYear();
                
                // Try to extract year from the filename
                const yearMatch = name.match(/trophies(\d{4})$/);
                if (yearMatch && yearMatch[1]) {
                    year = parseInt(yearMatch[1]);
                }
                
                return {
                    name: name,
                    path: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(file.name)}?alt=media`,
                    size: formatFileSize(file.metadata.size),
                    available: true,
                    last_updated: file.metadata.updated,
                    collection_path: collection_path,
                    year: year
                };
            });
        
        if (bundles.length > 0) {
            console.log(`Found ${bundles.length} bundles in Storage`);
            return res.json({
                success: true,
                source: 'storage',
                bundles: bundles
            });
        } else {
            console.log('No JSON bundle files found in Storage');
            return res.json({
                success: true,
                source: 'storage',
                bundles: []
            });
        }
    } catch (error) {
        console.error('Error listing bundles:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});


// Helper function to generate a JWT token for OAuth2
async function generateJWT() {
    const config = getConfig();
    const serviceAccountEmail = config.service_account?.email;
    let serviceAccountKey = config.service_account?.private_key;
    
    if (!serviceAccountEmail || !serviceAccountKey) {
        throw new Error('Service account credentials not configured');
    }
    
    // Fix private key format - Firebase config may store it with escaped newlines
    // Replace escaped newlines with actual newlines
    if (typeof serviceAccountKey === 'string') {
        serviceAccountKey = serviceAccountKey.replace(/\\n/g, '\n');
    }
    
    // If it's a JSON string, try to parse it
    if (serviceAccountKey.trim().startsWith('{')) {
        try {
            const parsed = JSON.parse(serviceAccountKey);
            serviceAccountKey = parsed.private_key || serviceAccountKey;
            // Replace newlines again if parsed from JSON
            if (typeof serviceAccountKey === 'string') {
                serviceAccountKey = serviceAccountKey.replace(/\\n/g, '\n');
            }
        } catch (e) {
            // Not valid JSON, continue with original
        }
    }
    
    // Check if PEM headers are missing and add them if needed
    if (!serviceAccountKey.includes('BEGIN PRIVATE KEY') && !serviceAccountKey.includes('BEGIN RSA PRIVATE KEY')) {
        // Remove any existing newlines and whitespace
        const keyContent = serviceAccountKey.replace(/\s+/g, '');
        
        // Add PEM headers if missing
        // Format: break into 64-character lines (PEM standard)
        const keyLines = [];
        for (let i = 0; i < keyContent.length; i += 64) {
            keyLines.push(keyContent.substring(i, i + 64));
        }
        
        serviceAccountKey = `-----BEGIN PRIVATE KEY-----\n${keyLines.join('\n')}\n-----END PRIVATE KEY-----\n`;
    }
    
    // Final validation - ensure we have proper PEM format
    if (!serviceAccountKey.includes('BEGIN') || !serviceAccountKey.includes('END')) {
        throw new Error('Invalid private key format: must be in PEM format with BEGIN/END markers');
    }
    
    // Generate a JWT token for OAuth2 token exchange
    const jwt = require('jsonwebtoken');
    const now = Math.floor(Date.now() / 1000);
    
    // For OAuth2 token exchange, the audience must be the OAuth2 token endpoint
    const token = jwt.sign(
        {
            iss: serviceAccountEmail,
            sub: serviceAccountEmail,
            aud: 'https://oauth2.googleapis.com/token',
            iat: now,
            exp: now + 3600 // Token expires in 1 hour
        },
        serviceAccountKey,
        { algorithm: 'RS256' }
    );
    return token;
}

// Helper function to get Identity Token for imp-tools API
// The idiomatic way for Firebase Functions to authenticate with Cloud Run is to use
// Google Identity Tokens with the Cloud Run service URL as the audience.
// This uses Application Default Credentials (ADC) which Firebase Functions provide automatically.
async function getAccessToken() {
    try {
        if (!getImpToolsApi()) {
            throw new Error('External API URL not configured');
        }
        const impToolsAudience = getImpToolsAudience();
        
        // Use Google Auth Library to get Identity Token
        // Firebase Functions automatically provide Application Default Credentials
        const { GoogleAuth } = require('google-auth-library');
        const auth = new GoogleAuth();
        
        // Get an Identity Token client with the Cloud Run service URL as audience
        const client = await auth.getIdTokenClient(impToolsAudience);
        
        // Get the Identity Token
        const idToken = await client.idTokenProvider.fetchIdToken(impToolsAudience);
        
        if (!idToken) {
            throw new Error('Failed to get Identity Token from Google Auth Library');
        }
        
        return idToken;
    } catch (error) {
        console.error('Error getting Identity Token:', error);
        
        // If google-auth-library is not available, fall back to manual token generation
        // This is a fallback for environments where ADC might not work
        if (error.message.includes('Cannot find module') || error.message.includes('google-auth-library')) {
            console.log('google-auth-library not available, falling back to manual token generation');
            return await getAccessTokenFallback();
        }
        
        throw new Error(`Failed to get Identity Token: ${error.message}`);
    }
}

// Fallback method using manual token generation (for cases where ADC doesn't work)
async function getAccessTokenFallback() {
    try {
        const config = getConfig();
        const serviceAccountEmail = config.service_account?.email;
        const impToolsAudience = getImpToolsAudience();
        
        if (!serviceAccountEmail || !impToolsAudience) {
            throw new Error('Service account email or API URL not configured');
        }
        
        // Generate JWT assertion
        const assertion = await generateJWT();
        
        // Exchange JWT for OAuth2 access token with IAM scope
        const oauthParams = new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: assertion,
            scope: 'https://www.googleapis.com/auth/cloud-platform'
        });
        
        const oauthResponse = await axios.post('https://oauth2.googleapis.com/token',
            oauthParams.toString(),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );
        
        if (!oauthResponse.data.access_token) {
            throw new Error('Failed to get OAuth2 access token: ' + JSON.stringify(oauthResponse.data));
        }
        
        const accessToken = oauthResponse.data.access_token;
        
        // Get Identity Token from IAM Credentials API with Cloud Run URL as audience
        const identityResponse = await axios.post(
            `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(serviceAccountEmail)}:generateIdToken`,
            {
                audience: impToolsAudience, // Cloud Run service URL as audience
                includeEmail: true
            },
            {
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                }
            }
        );
        
        if (!identityResponse.data.token) {
            throw new Error('Failed to get Identity Token: ' + JSON.stringify(identityResponse.data));
        }
        
        return identityResponse.data.token;
    } catch (error) {
        console.error('Error in fallback token generation:', error);
        throw error;
    }
}

// Helper function to fetch flags from Python API and store in Firestore
// Expected API response: array of flag objects with { name: string, by: string, image_url: string }
async function fetchAndStoreFlags(authHeader) {
    try {
        const impToolsApi = getImpToolsApi();
        console.log('Requesting flags from Cloud Run API...');
        const headers = {'Authorization': `Bearer ${authHeader}`};
        
        // Call the Cloud Run API - returns array of flags with name, by, and image_url
        const response = await axios.get(`${impToolsApi}/flags`, { headers });
        
        // API returns array directly
        let flags = [];
        if (Array.isArray(response.data)) {
            flags = response.data;
        } else {
            throw new Error('Invalid response from Cloud Run service: expected array of flags');
        }

        const flagCount = flags.length;
        console.log(`Received ${flagCount} flags from Cloud Run`);
        
        // Store flags in Firestore
        const db = admin.firestore();
        const flagsRef = db.collection('metadata').doc('flags');
        
        await flagsRef.set({
            flags: flags,
            last_updated: admin.firestore.FieldValue.serverTimestamp(),
            count: flagCount
        }, { merge: false }); // Replace existing data
        
        console.log(`Successfully stored ${flagCount} flags in Firestore`);
        
        return {
            success: true,
            flagsCount: flagCount,
            message: `Fetched and stored ${flagCount} flags`,
            flags: flags
        };
    } catch (error) {
        console.error('Error in fetchAndStoreFlags:', error);
        throw error;
    }
}

// Helper function to generate and save bundles
async function generateAndSaveBundles(year = null, authHeader) {
    try {
        const impToolsApi = getImpToolsApi();
        const currentYear = year || new Date().getFullYear();
        
        console.log(`Requesting bundles for year ${currentYear} from Cloud Run API...`);
        const headers = {'Authorization': `Bearer ${authHeader}`};
        
        // Call the Cloud Run API
        const response = await axios.post(`${impToolsApi}/generate-all-bundles`, {
            year: currentYear,
            include_bundle_data: true
        }, { headers });

        if (!response.data.success || !response.data.result || !response.data.result.bundles) {
            throw new Error('Invalid response from Cloud Run service: ' + JSON.stringify(response.data));
        }

        const bundleCount = response.data.result.bundles.length;
        console.log(`Received ${bundleCount} bundles from Cloud Run`);
        
        // Process bundles and prepare them for upload
        const bundles = response.data.result.bundles
            .filter(bundle => bundle.data) // Skip bundles without data
            .map(bundle => ({
                name: bundle.name,
                filename: `${bundle.name}.json`,
                content: JSON.stringify(bundle.data, null, 2),
                document_count: bundle.document_count
            }));
        
        console.log(`Prepared ${bundles.length} bundles for saving`);
        
        // Get a reference to the storage bucket
        const bucket = admin.storage().bucket();
        
        // Upload bundles to Firebase Storage
        let savedCount = 0;
        for (const bundle of bundles) {
            try {
                const filepath = `bundles/${bundle.filename}`;
                const file = bucket.file(filepath);
                
                // Upload the file
                await file.save(bundle.content, {
                    metadata: {
                        contentType: 'application/json',
                        cacheControl: 'public, max-age=86400' // Cache for 24 hours
                    }
                });
                
                savedCount++;
                
                // Log progress
                if (savedCount % 5 === 0 || savedCount === bundles.length) {
                    console.log(`Progress: Saved ${savedCount}/${bundles.length} bundles`);
                }
            } catch (error) {
                console.error(`Error saving bundle ${bundle.name}: ${error.message}`);
                throw error;
            }
        }
        
        console.log(`Successfully saved ${savedCount} bundles`);
        
        return {
            success: true,
            bundlesGenerated: savedCount,
            message: `Generated and saved ${savedCount} bundles`,
            bundles: bundles.map(bundle => ({
                name: bundle.name,
                path: `/bundles/${bundle.filename}`,
                size: formatFileSize(bundle.content.length),
                document_count: bundle.document_count,
                last_updated: new Date()
            }))
        };
    } catch (error) {
        console.error('Error in generateAndSaveBundles:', error);
        throw error;
    }
}

// Generate bundles endpoint
app.post('/api/generate-bundles', verifyAdmin, async (req, res) => {
    try {
        const { year } = req.body;
        const result = await generateAndSaveBundles(year, req.headers.authorization);
        res.json(result);
    } catch (error) {
        console.error('Error generating bundles:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Manual flag refresh endpoint - admin only
app.post('/api/refresh-flags', verifyAdmin, async (req, res) => {
    try {
        const authHeader = await getAccessToken();
        const result = await fetchAndStoreFlags(authHeader);
        res.json(result);
    } catch (error) {
        console.error('Error refreshing flags:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Get flags endpoint - public, cached server-side (24h) to avoid hammering the external API.
app.get('/api/flags', async (req, res) => {
    const FLAGS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
    const flagsDocRef = admin.firestore().collection('metadata').doc('flags');

    function firestoreTimestampToMs(ts) {
        if (!ts) return null;
        if (typeof ts === 'string') {
            const ms = Date.parse(ts);
            return Number.isNaN(ms) ? null : ms;
        }
        // Firestore Timestamp
        if (typeof ts.toDate === 'function') return ts.toDate().getTime();
        // Serialized Timestamp-like object
        if (typeof ts.seconds === 'number') {
            return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
        }
        return null;
    }

    try {
        const cachedSnapshot = await flagsDocRef.get();
        const cachedData = cachedSnapshot.exists ? cachedSnapshot.data() : null;

        const cachedFlags = cachedData?.flags;
        const cachedLastUpdatedMs = firestoreTimestampToMs(cachedData?.last_updated);

        const isFreshCache =
            Array.isArray(cachedFlags) &&
            cachedLastUpdatedMs &&
            (Date.now() - cachedLastUpdatedMs) < FLAGS_CACHE_TTL_MS;

        if (isFreshCache) {
            return res.json({
                success: true,
                flags: cachedFlags,
                last_updated: new Date(cachedLastUpdatedMs).toISOString(),
                count: cachedFlags.length,
                cached: true
            });
        }

        const impToolsApi = getImpToolsApi();
        if (!impToolsApi) {
            return res.status(500).json({
                success: false,
                error: 'External API URL not configured'
            });
        }

        console.log(`Flags cache missing/expired; refreshing from ${impToolsApi}/flags`);
        const authHeader = await getAccessToken();

        // fetchAndStoreFlags updates Firestore.
        await fetchAndStoreFlags(authHeader);

        const freshSnapshot = await flagsDocRef.get();
        const freshData = freshSnapshot.exists ? freshSnapshot.data() : null;

        const freshFlags = Array.isArray(freshData?.flags) ? freshData.flags : [];
        const freshLastUpdatedMs = firestoreTimestampToMs(freshData?.last_updated) || Date.now();

        return res.json({
            success: true,
            flags: freshFlags,
            last_updated: new Date(freshLastUpdatedMs).toISOString(),
            count: freshFlags.length,
            cached: false
        });
    } catch (error) {
        console.error('Error loading flags (cache or refresh):', error);

        // If refresh fails, fall back to stale cache if we have it.
        try {
            const cachedSnapshot = await flagsDocRef.get();
            const cachedData = cachedSnapshot.exists ? cachedSnapshot.data() : null;
            const cachedFlags = cachedData?.flags;
            if (Array.isArray(cachedFlags) && cachedFlags.length > 0) {
                const cachedLastUpdatedMs = firestoreTimestampToMs(cachedData?.last_updated) || Date.now();
                return res.json({
                    success: true,
                    flags: cachedFlags,
                    last_updated: new Date(cachedLastUpdatedMs).toISOString(),
                    count: cachedFlags.length,
                    cached: true,
                    stale: true
                });
            }
        } catch (fallbackError) {
            console.error('Error using stale flags cache:', fallbackError);
        }

        res.status(500).json({
            success: false,
            error: error.message || 'Failed to load flags'
        });
    }
});

// Helper function to proxy requests to external API
// Can be used to add more proxy routes as needed
const proxyToExternalAPI = async (req, res) => {
    try {
        const impToolsApi = getImpToolsApi();
        if (!impToolsApi) {
            return res.status(500).json({
                success: false,
                error: 'External API URL not configured'
            });
        }

        // Extract the path after /api
        const apiPath = req.path.replace(/^\/api/, '') || '/';
        const targetUrl = `${impToolsApi}${apiPath}`;
        
        console.log(`Proxying ${req.method} ${req.path} to ${targetUrl}`);
        
        // Get OAuth2 access token for authentication
        const accessToken = await getAccessToken();
        const headers = {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': req.headers['content-type'] || 'application/json'
        };
        
        // Forward query parameters
        const config = {
            method: req.method.toLowerCase(),
            url: targetUrl,
            headers: headers,
            params: req.query
        };
        
        // Include request body for POST/PUT/PATCH requests
        if (['post', 'put', 'patch'].includes(req.method.toLowerCase()) && req.body) {
            config.data = req.body;
        }
        
        const response = await axios(config);
        
        // Forward the response
        res.status(response.status).json(response.data);
    } catch (error) {
        console.error(`Error proxying ${req.method} ${req.path} to external API:`, error);
        
        const errorMessage = error.response 
            ? `External API error: ${error.response.status} ${error.response.statusText}`
            : error.message;
            
        res.status(error.response?.status || 500).json({
            success: false,
            error: errorMessage
        });
    }
};

// Export the Express app as a Firebase Function
exports.api = functions.https.onRequest(app);

// Function to check if user is admin
exports.checkAdmin = functions.https.onRequest(async (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ 
                success: false,
                isAdmin: false,
                message: "No authentication token provided"
            });
        }

        const idToken = authHeader.split('Bearer ')[1];
        const result = await verifyAdminToken(idToken);
        
        if (!result.success) {
            return res.status(401).json({
                success: false,
                isAdmin: false,
                message: result.message
            });
        }

        res.json({
            success: true,
            isAdmin: result.isAdmin,
            message: result.message
        });
    } catch (error) {
        console.error('Error in checkAdmin endpoint:', error);
        res.status(401).json({
            success: false,
            isAdmin: false,
            message: "Invalid authentication token"
        });
    }
});

// Scheduled function to generate bundles daily
exports.scheduledGenerateBundles = functions.pubsub.schedule('0 0 * * *')
    .timeZone('America/New_York')
    .onRun(async (context) => {
        try {
            const authHeader = await getAccessToken();
            console.log('Starting scheduled bundle generation');
            const year = new Date().getFullYear();
            
            // Generate bundles using the shared function
            const result = await generateAndSaveBundles(year, authHeader);
            
            console.log(`Scheduled bundle generation completed: ${result.message}`);
            return null;
        } catch (error) {
            console.error('Error in scheduled bundle generation:', error);
            throw error; // This will trigger retries based on the retry_count in firebase.json
        }
    });

// Scheduled function to fetch flags daily
exports.scheduledFetchFlags = functions.pubsub.schedule('0 1 * * *')
    .timeZone('America/New_York')
    .onRun(async (context) => {
        try {
            const authHeader = await getAccessToken();
            console.log('Starting scheduled flag fetch');
            
            // Fetch flags using the shared function
            const result = await fetchAndStoreFlags(authHeader);
            
            console.log(`Scheduled flag fetch completed: ${result.message}`);
            return null;
        } catch (error) {
            console.error('Error in scheduled flag fetch:', error);
            throw error; // This will trigger retries based on the retry_count in firebase.json
        }
    });
